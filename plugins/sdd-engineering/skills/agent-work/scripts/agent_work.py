#!/usr/bin/env python3
"""Create and check the shared work context of a project, .agent-work/.

    python agent_work.py init                [--root PROJECT] [--complete]
    python agent_work.py task  TASK_ID       [--root PROJECT]
    python agent_work.py check [TASK_ID ...] [--root PROJECT] [--specs docs/specs] [--accept]
    python agent_work.py --self-test

`init` and `task` copy templates. They are create-only: an existing file is never changed.
`check` reads, and never writes. It looks for what is easy to get wrong and hard to see:

- a status that claims more than was done: PASSED without a commit or evidence, WAIVED without a
  recorded decision, a criterion of the plan that has no row at all;
- evidence that is not about this code: an unknown commit, or code that changed after it;
- requirement text copied out of the specification;
- files that do not belong in Git: logs, captures, archives, secrets, paths of one machine.

With --accept every applicable MUST has to be PASSED at a commit, with no code change since.

All three commands work only on this layout: `project-context.md` and `project-status.md` at the
top of .agent-work/ (a new project may have no task yet). A directory that holds other files keeps
the project's own layout, and one with only one of the two files is undetermined: then nothing is
created or checked (exit 3), so that no second set of state files appears next to the project's.
`init --complete` adds the missing files once the user has confirmed that the layout is this one.

Exit codes: 0 ok, 1 a check failed, 2 usage error or self-test failure, 3 another or an
undetermined layout: nothing was done.
Standard library only, Python 3.10+, no network access. Calls `git` to read history and status.
"""

from __future__ import annotations

import argparse
import datetime
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATES = HERE.parent / "templates"
WORK = ".agent-work"

# The parser of requirement IDs belongs to the imported-spec skill of the same plugin.
sys.dont_write_bytecode = True  # `check` promises to write nothing, not even a cache in the plugin
sys.path.insert(0, str(HERE.parents[1] / "imported-spec" / "scripts"))
try:
    import spec_package as sp
except ImportError:  # the skill was copied without its neighbour
    sp = None

STATUSES = ("PASSED", "FAILED", "BLOCKED", "NOT RUN", "WAIVED", "N/A")
STATES = ("planned", "in progress", "blocked", "implemented", "accepted", "cancelled")
TASK_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
SHA = re.compile(r"[0-9a-f]{7,40}")
WORKTREE = re.compile(r"worktree@([0-9a-f]{7,40})")
DECISION = re.compile(r"\bD-\d+\b")
EMPTY = {"", "-", "—", "–", "...", "…"}
SOFT_LEVELS = {"SHOULD", "RECOMMENDED", "MAY", "OPTIONAL"}

TEXT = {".md", ".txt", ".json", ".yml", ".yaml", ".csv"}
MAX_BYTES = 256 * 1024
SECRET = re.compile(
    r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY|\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}|\bAKIA[0-9A-Z]{16}\b"
    r"|(?i:\b(?:api[_-]?key|token|secret|password|passwd)\b\s*[:=]\s*['\"]?[A-Za-z0-9/+_\-]{16,})")
LOCAL_PATH = re.compile(r"(?i:\b[a-z]:[\\/]users[\\/])|/home/[^/\s]+/|/Users/[^/\s]+/|/c/Users/")


class Fail(Exception):
    """A usage problem."""


class OtherLayout(Exception):
    """.agent-work/ does not follow this layout, or cannot be told apart: nothing is done."""


MARKERS = ("project-context.md", "project-status.md")


def layout(root: Path) -> tuple[str, str]:
    """("none" | "toolkit" | "other" | "undetermined", why) for the project's .agent-work/."""
    work = root / WORK
    if not work.is_dir():
        return "none", f"{WORK}/ does not exist"
    have = [m for m in MARKERS if (work / m).is_file()]
    if len(have) == len(MARKERS):
        return "toolkit", "it has " + " and ".join(MARKERS)
    files = sorted(p.relative_to(work).as_posix() for p in work.rglob("*") if p.is_file())
    if have:
        missing = [m for m in MARKERS if m not in have]
        return "undetermined", f"it has {have[0]} but not {missing[0]}: a damaged layout of this kind, or another one"
    if not files:
        return "undetermined", "it is empty"
    shown = ", ".join(files[:4]) + (" ..." if len(files) > 4 else "")
    return "other", f"it has neither {' nor '.join(MARKERS)}, but holds {shown}"


def require_layout(root: Path, complete: bool = False) -> None:
    kind, why = layout(root)
    if kind == "other":
        raise OtherLayout(f"{WORK}/ follows the project's own layout ({why}). Nothing was done: follow the "
                          "project's instructions for where its state is kept, and write only there.")
    if kind == "undetermined" and not complete:
        raise OtherLayout(f"the layout of {WORK}/ is undetermined ({why}). Nothing was done: read it, say what "
                          "is missing, and create files only after the user confirms the layout "
                          "(then `init --complete`).")


class Report:
    def __init__(self) -> None:
        self.problems: list[str] = []
        self.warnings: list[str] = []

    def bad(self, text: str) -> None:
        self.problems.append(text)

    def warn(self, text: str) -> None:
        self.warnings.append(text)


# --- git -------------------------------------------------------------------------------


def git(root: Path, *args: str, stdin: str | None = None) -> tuple[int, str]:
    try:
        r = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, input=stdin,
                           encoding="utf-8", errors="replace")
    except OSError:
        return 127, ""
    return r.returncode, r.stdout.strip()


def outside_work(root: Path, *args: str) -> list[str]:
    """Paths a git command names, without those under .agent-work/."""
    code, out = git(root, *args, "--", ".", f":(exclude){WORK}")
    return out.splitlines() if code == 0 else []


def ignored(root: Path) -> list[str]:
    """Files of .agent-work/ that an ignore rule covers, also when older ones are already tracked."""
    files = [p.relative_to(root).as_posix() for p in (root / WORK).rglob("*") if p.is_file()]
    code, out = git(root, "check-ignore", "--no-index", "--stdin", stdin="\n".join(files) + "\n")
    return out.splitlines() if code == 0 else []


# --- init, task ------------------------------------------------------------------------


def place(src: Path, dest: Path, values: dict[str, str]) -> str:
    if dest.exists():
        return f"kept     {dest.as_posix()}"
    text = src.read_text(encoding="utf-8")
    for key, value in values.items():
        text = text.replace("{{" + key + "}}", value)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("x", encoding="utf-8", newline="\n") as f:
        f.write(text)
    return f"created  {dest.as_posix()}"


def cmd_init(root: Path, complete: bool = False) -> int:
    require_layout(root, complete)
    today = datetime.date.today().isoformat()
    base = TEMPLATES / "project"
    for src in sorted(base.rglob("*.md")):
        print(place(src, root / WORK / src.relative_to(base), {"date": today}))
    if ignored(root):
        print(f"\nWARNING: Git ignores files of {WORK}/ here, so nobody else would receive them.")
    return 0


def cmd_task(root: Path, task: str) -> int:
    if not TASK_ID.fullmatch(task):
        raise Fail(f"not a usable task ID: {task!r} (letters, digits, '.', '_', '-')")
    if not (root / WORK).is_dir():
        raise Fail(f"{root / WORK} does not exist - run `init` first")
    require_layout(root)
    today = datetime.date.today().isoformat()
    for src in sorted((TEMPLATES / "task").glob("*.md")):
        print(place(src, root / WORK / "tasks" / task / src.name, {"task": task, "date": today}))
    return 0


# --- reading the files -----------------------------------------------------------------


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""


def split_row(line: str) -> list[str]:
    body = line.strip().strip("|")
    return [c.replace("\\|", "|").strip() for c in re.split(r"(?<!\\)\|", body)]


def tables(text: str) -> list[list[dict[str, str]]]:
    """Every Markdown table as a list of rows keyed by lower-case column title."""
    out, lines, i = [], text.splitlines(), 0
    while i + 1 < len(lines):
        rule = split_row(lines[i + 1]) if lines[i].lstrip().startswith("|") else []
        if rule and all(re.fullmatch(r":?-{2,}:?", c) for c in rule):
            head = [c.lower() for c in split_row(lines[i])]
            rows, i = [], i + 2
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                cells = split_row(lines[i]) + [""] * len(head)
                rows.append(dict(zip(head, cells)))
                i += 1
            out.append(rows)
        else:
            i += 1
    return out


def rows_with(text: str, *columns: str) -> list[dict[str, str]]:
    return [r for t in tables(text) for r in t if all(c in r for c in columns)]


def field(text: str, name: str) -> str:
    m = re.search(rf"^\s*[-*]?\s*\*\*{re.escape(name)}:\*\*\s*(.*)$", text, re.M | re.I)
    return m.group(1).strip() if m else ""


def bare(cell: str) -> str:
    return re.sub(r"`|\*\*", "", cell).strip()


def filled(cell: str) -> bool:
    return bare(cell) not in EMPTY and not re.fullmatch(r"<.*>", cell.strip())


# --- specifications --------------------------------------------------------------------


class Specs:
    """The IDs and the wording of every specification below the specs directory."""

    def __init__(self, root: Path, specs: str):
        self.ids: dict[str, set[str]] = {}
        self.texts: list[tuple[str, str, bool]] = []  # (owner/ID, normalized sentence, imported)
        base = root / specs
        if sp is None or not base.is_dir():
            return
        for index in sorted(base.glob("sources/*/index.json")):
            try:
                ix = sp.Index(index.parent)
            except sp.Fail:
                continue
            self.ids[index.parent.name] = set(ix.ids)
            cache: dict[str, list[str]] = {}
            for rid, places in ix.ids.items():
                for p in places:
                    if p["kind"] == "heading":
                        continue
                    if p["file"] not in cache:
                        cache[p["file"]] = read(index.parent / "package" / p["file"]).splitlines()
                    self.add(index.parent.name, rid, p, cache[p["file"]], True)
        for path in sorted(base.glob("SPEC-*.md")):
            text = read(path)
            if re.search(r"^Kind:\s*reference", text, re.M):
                continue
            places, _ = sp.parse_file(path.name, text, sp.Ids())
            self.ids[path.stem] = {p["id"] for p in places}
            for p in places:
                if p["kind"] != "heading":
                    self.add(path.stem, p["id"], p, text.splitlines(), False)

    def add(self, owner: str, rid: str, p: dict, lines: list[str], imported: bool) -> None:
        block = lines[p["line"] - 1:p["end"]]
        parts = split_row(block[0]) if p["kind"] == "row" and block else [" ".join(block)]
        for part in parts:
            for sentence in re.split(r"(?<=[.;!?])\s+", re.sub(re.escape(rid), " ", part)):
                clean = sp.squash(re.sub(r"^[\W\d_]+", "", sentence)).rstrip(" .;:")
                if len(clean) >= 40:
                    self.texts.append((f"{owner}/{rid}", clean, imported))

    def copied(self, text: str) -> tuple[list[str], list[str]]:
        """IDs whose wording appears in `text`: (from an imported source, from a project spec)."""
        hay, found = sp.squash(text) if sp else "", ({}, {})
        for owner, sentence, imported in self.texts:
            if sentence in hay:
                found[0 if imported else 1].setdefault(owner)
        return list(found[0]), list(found[1])


# --- check -----------------------------------------------------------------------------


def check_files(root: Path, files: list[Path], specs: Specs, r: Report) -> None:
    for path in files:
        rel = path.relative_to(root).as_posix()
        if path.suffix.lower() not in TEXT:
            r.bad(f"{rel}: only reviewed text belongs here - keep logs, captures and builds outside Git "
                  "and link to them")
            continue
        if path.stat().st_size > MAX_BYTES:
            r.bad(f"{rel}: {path.stat().st_size // 1024} KB - summarize it and link to the full output")
            continue
        text = read(path)
        if SECRET.search(text):
            r.bad(f"{rel}: looks like it contains a secret")
        if m := LOCAL_PATH.search(text):
            r.warn(f"{rel}: a path of one machine ({m.group(0)}...) means nothing to the next reader")
        imported, own = specs.copied(text)
        if imported:
            r.bad(f"{rel}: repeats the source wording of {', '.join(imported[:8])} - cite the ID")
        if own:
            (r.warn if path.name == "plan.md" else r.bad)(
                f"{rel}: repeats the wording of {', '.join(own[:8])} - cite the ID")


def check_evidence(root: Path, where: str, commit: str, changed: dict[str, list[str]], r: Report) -> str:
    """'ok', 'provisional', 'stale' or 'bad' for the commit cell of a PASSED or FAILED row."""
    if m := WORKTREE.fullmatch(commit):
        if git(root, "cat-file", "-e", m.group(1) + "^{commit}")[0] != 0:
            r.bad(f"{where}: base commit {m.group(1)} does not exist in this repository")
            return "bad"
        return "provisional"
    if not SHA.fullmatch(commit):
        r.bad(f"{where}: needs the commit it ran on, or worktree@<base commit> for uncommitted code")
        return "bad"
    if git(root, "cat-file", "-e", commit + "^{commit}")[0] != 0:
        r.bad(f"{where}: commit {commit} does not exist in this repository")
        return "bad"
    if commit not in changed:
        changed[commit] = outside_work(root, "diff", "--name-only", commit, "HEAD")
    if git(root, "merge-base", "--is-ancestor", commit, "HEAD")[0] != 0:
        # A squash merge or a rebase replaces the commit. The same code is still the same code.
        if changed[commit]:
            r.bad(f"{where}: commit {commit} is not part of the current history, and the code differs")
            return "bad"
        r.warn(f"{where}: commit {commit} is no longer in the history (squashed or rebased?), but the code is "
               "the same - write the current commit")
    return "stale" if changed[commit] else "ok"


def check_task(root: Path, task: Path, specs: Specs, accept: bool, r: Report) -> dict[str, int]:
    name = task.name
    status, decisions = read(task / "status.md"), read(task / "decisions.md")
    verification, handoff = read(task / "verification.md"), read(task / "handoff.md")
    for file, text in (("status.md", status), ("verification.md", verification)):
        if not text:
            r.bad(f"{name}: {file} is missing")

    state = bare(field(status, "State")).lower()
    if status and state not in STATES:
        r.bad(f"{name}/status.md: State is {state or 'empty'!r}, expected one of: {', '.join(STATES)}")
    accept = accept or state == "accepted"
    if state in ("in progress", "blocked", "implemented"):
        body = re.split(r"^##\s+Next step\s*$", handoff, flags=re.M)
        first = next((x.strip() for x in body[1].splitlines() if x.strip()), "") if len(body) > 1 else ""
        if not filled(first):
            r.bad(f"{name}/handoff.md: no next step, so nobody else can take the work over")

    decided = {m.group(0): row for row in rows_with(decisions, "#", "decision")
               if (m := DECISION.search(row["#"]))}
    by = next((c for row in decided.values() for c in row if c.startswith("decided by")), "decided by, date")

    counts = dict.fromkeys(STATUSES, 0)
    counts.update(provisional=0, stale=0)
    changed: dict[str, list[str]] = {}
    seen: set[str] = set()
    for row in rows_with(verification, "requirement", "status"):
        req = bare(row["requirement"])
        if not filled(row["requirement"]):
            continue
        rid = req.rsplit("/", 1)[-1]
        seen.add(rid)
        where = f"{name}: {req}" + (f" [{bare(row['check'])}]" if filled(row.get("check", "")) else "")
        owner = req.rsplit("/", 1)[0] if "/" in req else ""
        if owner in specs.ids and rid not in specs.ids[owner]:
            r.bad(f"{where}: {owner} does not define {rid}")
        elif not owner:
            r.warn(f"{where}: write <spec or source>/{rid}, the number alone is not unique")

        value, commit = bare(row["status"]).upper(), bare(row.get("commit", ""))
        evidence, level = row.get("evidence", ""), bare(row.get("level", "")).upper()
        if value not in STATUSES:
            r.bad(f"{where}: status {value or 'empty'!r}, expected one of: {', '.join(STATUSES)}")
            continue
        counts[value] += 1
        soft, kind = level in SOFT_LEVELS, ""
        if value in ("PASSED", "FAILED"):
            if not filled(evidence):
                r.bad(f"{where}: {value} without evidence - name the command, the environment and the result")
            kind = check_evidence(root, where, commit, changed, r)
            if kind in counts:
                counts[kind] += 1
        elif value == "WAIVED":
            refs = [d for d in DECISION.findall(evidence) if d in decided]
            if not any(filled(decided[d].get(by, "")) for d in refs):
                r.bad(f"{where}: WAIVED needs a decision in decisions.md (D-n) that says who approved it and when")
        elif not filled(evidence):
            r.bad(f"{where}: {value} without a reason")

        if not accept or value in ("WAIVED", "N/A"):
            continue
        if value != "PASSED":
            (r.warn if soft else r.bad)(f"{where}: {value}, so it is not accepted")
        elif kind == "provisional":
            r.bad(f"{where}: the result is for uncommitted code - run the check again at the commit")
        elif kind == "stale":
            files = changed[commit]
            r.bad(f"{where}: {len(files)} file(s) changed after {commit} ({', '.join(files[:3])}) - run it again")

    plan = task / "plan.md"
    if m := re.search(r"\(([^)\s]+\.md)\)|`([^`\s]+\.md)`", field(status, "Plan")):
        link = m.group(1) or m.group(2)
        plan = next((p for p in (task / link, root / link) if p.is_file()), plan)
    planned = {x for row in rows_with(read(plan), "ac", "task") for x in
               (sp.Ids().mentions(row["ac"]) if sp else re.findall(r"[A-Z][A-Z0-9-]*-\d+", row["ac"]))}
    if planned and state in ("implemented", "accepted") and (missing := sorted(planned - seen)):
        r.bad(f"{name}/verification.md: no row for {', '.join(missing[:12])} of the plan")
    if accept and not seen:
        r.bad(f"{name}/verification.md: nothing is recorded, so nothing can be accepted")
    return counts


def cmd_check(root: Path, wanted: list[str], specs_dir: str, accept: bool) -> int:
    work = root / WORK
    if not work.is_dir():
        raise Fail(f"{work} does not exist")
    require_layout(root)
    r, specs = Report(), Specs(root, specs_dir)
    tasks = sorted(p for p in (work / "tasks").glob("*") if p.is_dir())
    if wanted:
        if unknown := [t for t in wanted if t not in {p.name for p in tasks}]:
            raise Fail(f"no such task: {', '.join(unknown)}")
        tasks = [p for p in tasks if p.name in wanted]
    if git(root, "rev-parse", "--verify", "-q", "HEAD")[0] != 0:
        r.bad("no Git history here: evidence cannot be bound to a commit")
    if git(root, "rev-parse", "--is-shallow-repository")[1] == "true":
        raise Fail("this clone has no full history, so evidence cannot be checked - run `git fetch --unshallow` "
                   "(in CI: check out with the full history)")
    if lost := ignored(root):
        r.bad(f"Git ignores {len(lost)} file(s) of {WORK}/ ({lost[0]}), so nobody else receives them")
    if sp is None:
        r.warn("the imported-spec skill is missing: IDs and copied wording were not checked")
    if accept and (dirty := outside_work(root, "status", "--porcelain")):
        r.bad(f"{len(dirty)} uncommitted change(s) outside {WORK}/: what is accepted has to be a commit")

    files = [p for p in sorted(work.rglob("*")) if p.is_file()]
    if wanted:
        files = [p for p in files if any(t in p.parents for t in tasks)]
    check_files(root, files, specs, r)
    for task in tasks:
        counts = check_task(root, task, specs, accept, r)
        total = sum(counts[s] for s in STATUSES)
        shown = ", ".join(f"{s} {counts[s]}" for s in STATUSES if counts[s]) or "nothing recorded"
        notes = [f"{counts[k]} {text}" for k, text in (
            ("provisional", "on uncommitted code"), ("stale", "older than the code")) if counts[k]]
        print(f"{task.name}: {total} check(s): {shown}" + (f"  ({'; '.join(notes)})" if notes else ""))

    for text in r.warnings:
        print(f"warning: {text}")
    for text in r.problems:
        print(f"PROBLEM: {text}")
    print("ok" if not r.problems else f"{len(r.problems)} problem(s)")
    return 1 if r.problems else 0


# --- self-test -------------------------------------------------------------------------


def self_test() -> int:
    import contextlib
    import io
    failures: list[str] = []

    def check(name: str, ok: bool) -> None:
        print(f"{'ok  ' if ok else 'FAIL'} {name}")
        if not ok:
            failures.append(name)

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "p"
        root.mkdir()

        def run(*args: str) -> tuple[int, str]:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
                code = main([*args, "--root", str(root)])
            return code, buf.getvalue()

        def write(rel: str, text: str) -> None:
            (root / rel).parent.mkdir(parents=True, exist_ok=True)
            (root / rel).write_text(text, encoding="utf-8", newline="\n")

        def commit(message: str) -> str:
            git(root, "add", "-A")
            git(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
                "commit", "-qm", message)
            return git(root, "rev-parse", "--short=10", "HEAD")[1]

        code, out = run("check")
        check("check without .agent-work is a usage error", code == 2)
        git(root, "init", "-q")
        write("src/a.c", "int a;\n")
        write("docs/specs/SPEC-2026-01-05-valve.md", "# Spec: Valve\n\n## Acceptance criteria\n"
              "- AC-1: WHEN the pressure exceeds 4 bar, the controller SHALL close the valve within 200 ms.\n"
              "- AC-2: The controller SHALL log every closing with the pressure that caused it.\n")
        first = commit("base")

        other = Path(tmp) / "q"
        for rel, text in {"project/context.md": "# Context\n", "project/status.md": "# Status\n",
                          "tasks/T-7/task.md": "# T-7\nNext: AC-3 on the lab host.\n"}.items():
            (other / WORK / rel).parent.mkdir(parents=True, exist_ok=True)
            (other / WORK / rel).write_text(text, encoding="utf-8")
        before = sorted(x.relative_to(other).as_posix() for x in other.rglob("*"))
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as err:
            codes = [main([*cmd, "--root", str(other)]) for cmd in (["check"], ["init"], ["task", "T-8"])]
        check("another layout: check, init and task do nothing (exit 3)",
              codes == [3, 3, 3] and "own layout" in err.getvalue())
        check("another layout: no file is created next to the project's",
              sorted(x.relative_to(other).as_posix() for x in other.rglob("*")) == before)
        run("init")
        code, out = run("check")
        check("a new project without tasks is this layout", code == 0)
        (root / WORK / "project-status.md").unlink()
        code, out = run("check")
        check("one of the two files missing: undetermined, nothing checked", code == 3 and "undetermined" in out)
        check("init does not repair an undetermined layout on its own", run("init")[0] == 3
              and not (root / WORK / "project-status.md").exists())
        check("init --complete adds what is missing once confirmed", run("init", "--complete")[0] == 0
              and (root / WORK / "project-status.md").is_file())
        code, out = run("init")
        check("init creates the project files", code == 0 and all(
            (root / WORK / f).is_file() for f in ("README.md", "project-context.md", "project-status.md",
                                                  "policies/execution.md", "policies/publishing.md")))
        write(f"{WORK}/project-context.md", "# Mine\n")
        run("init")
        check("init never overwrites", read(root / WORK / "project-context.md") == "# Mine\n")
        check("a task ID cannot leave the directory", run("task", "../x")[0] == 2)
        check("task creates its files", run("task", "valve")[0] == 0 and
              {p.name for p in (root / WORK / "tasks/valve").iterdir()} ==
              {"status.md", "decisions.md", "verification.md", "handoff.md"})
        code, out = run("check")
        check("a fresh task passes", code == 0)
        check("a fresh task is not acceptable", run("check", "valve", "--accept")[0] == 1)

        t = f"{WORK}/tasks/valve"
        head = "| Requirement | Level | Check | Status | Commit | Evidence |\n|---|---|---|---|---|---|\n"
        spec = "SPEC-2026-01-05-valve"

        def state(value: str, step: str = "Run the checks at the commit.") -> None:
            write(f"{t}/status.md", f"# Status\n\n- **State:** {value}\n- **Plan:** [plan.md](plan.md)\n")
            write(f"{t}/handoff.md", f"# Handoff\n\n## Next step\n{step}\n\n## Open points\nnone\n")

        def row(*cells: str) -> str:
            return "| " + " | ".join(cells) + " |\n"

        def verify(*rows: str, accept: bool = False) -> tuple[int, str]:
            write(f"{t}/verification.md", head + "".join(rows))
            return run("check", *(["--accept"] if accept else []))

        state("in progress")
        good = row(f"{spec}/AC-1", "MUST", "t1", "PASSED", first, "ctest, Ubuntu, 1/1")
        check("a complete row passes", verify(good)[0] == 0)
        for name, bad in {
            "PASSED without a commit": row(f"{spec}/AC-1", "MUST", "t1", "PASSED", "—", "ctest 1/1"),
            "PASSED without evidence": row(f"{spec}/AC-1", "MUST", "t1", "PASSED", first, "—"),
            "an invented commit": row(f"{spec}/AC-1", "MUST", "t1", "PASSED", "deadbeef00", "ctest 1/1"),
            "an invented status": row(f"{spec}/AC-1", "MUST", "t1", "PASSED (expected)", first, "ctest 1/1"),
            "NOT RUN without a reason": row(f"{spec}/AC-1", "MUST", "t1", "NOT RUN", "—", "—"),
            "WAIVED without a decision": row(f"{spec}/AC-1", "MUST", "t1", "WAIVED", "—", "agreed"),
            "an ID the spec does not define": row(f"{spec}/AC-9", "MUST", "t1", "NOT RUN", "—", "no rig"),
        }.items():
            check(f"refused: {name}", verify(bad)[0] == 1)
        write(f"{t}/decisions.md", "| # | Concerns | Decision | Why | Decided by, date |\n|---|---|---|---|---|\n"
              "| D-1 | AC-2 | Ship without the log | no storage yet | product owner, 2026-01-06 |\n"
              "| D-2 | AC-2 | Maybe later | — | — |\n")
        waived = row(f"{spec}/AC-2", "MUST", "t2", "WAIVED", "—", "D-1")
        check("WAIVED with an approved decision passes", verify(good, waived, accept=True)[0] == 0)
        check("WAIVED with a decision nobody approved is refused",
              verify(row(f"{spec}/AC-2", "MUST", "t2", "WAIVED", "—", "D-2"))[0] == 1)
        code, out = verify(good, waived)
        check("WAIVED is never counted as passed", "PASSED 1, WAIVED 1" in out)
        check("NOT RUN blocks acceptance",
              verify(good, row(f"{spec}/AC-2", "MUST", "t2", "NOT RUN", "—", "no rig"), accept=True)[0] == 1)
        check("a SHOULD that was not run does not block it",
              verify(good, row(f"{spec}/AC-2", "SHOULD", "t2", "NOT RUN", "—", "no rig"), accept=True)[0] == 0)

        loose = row(f"{spec}/AC-1", "MUST", "t1", "PASSED", f"worktree@{first}", "ctest 1/1")
        code, out = verify(loose)
        check("a result on uncommitted code is recorded as such", code == 0 and "1 on uncommitted code" in out)
        check("a result on uncommitted code is not acceptable", verify(loose, accept=True)[0] == 1)
        verify(good)
        commit("work context")
        check("a commit that only touches .agent-work keeps evidence valid", verify(good, accept=True)[0] == 0)
        write("src/a.c", "int b;\n")
        check("uncommitted code blocks acceptance", verify(good, accept=True)[0] == 1)
        commit("change")
        code, out = verify(good)
        check("later code makes evidence stale", code == 0 and "1 older than the code" in out)
        check("stale evidence is not acceptable", verify(good, accept=True)[0] == 1)
        state("accepted")
        check("State: accepted is held to the same rules", verify(good)[0] == 1)

        state("in progress")
        main_branch = git(root, "rev-parse", "--abbrev-ref", "HEAD")[1]
        git(root, "checkout", "-q", "-b", "side")
        write("src/b.c", "int c;\n")
        side = commit("side")
        at_side = row(f"{spec}/AC-1", "MUST", "Valve.*", "PASSED", side, "ctest 1/1")
        git(root, "checkout", "-q", main_branch)
        code, out = verify(at_side)
        check("evidence of another branch is refused", code == 1 and "not part of the current history" in out)
        check("a test pattern is shown as written", "[Valve.*]" in out)
        git(root, "checkout", "-q", "--", WORK)
        git(root, "merge", "-q", "--squash", "side")
        commit("squashed")
        code, out = verify(at_side)
        check("after a squash merge the same code keeps its evidence", code == 0 and "squashed" in out)
        commit("evidence")
        clone = Path(tmp) / "shallow"
        git(root.parent, "clone", "-q", "--depth", "1", root.as_uri(), str(clone))
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as err:
            code = main(["check", "--root", str(clone)])
        check("a shallow clone is named as the reason", code == 2 and "full history" in err.getvalue())

        state("blocked", "<one concrete action>")
        check("an open task needs a next step", verify(good)[0] == 1)
        state("implemented")
        write(f"{t}/plan.md", "| AC | Task | Test | Commit |\n|---|---|---|---|\n| AC-1 | T1 | t1 | — |\n| AC-2 | T2 | t2 | — |\n")
        code, out = verify(good)
        check("a criterion of the plan cannot vanish", code == 1 and "no row for AC-2" in out)
        (root / t / "plan.md").unlink()
        verify(good)

        write(f"{t}/agents/implementer/phase-1.md", "AC-1: when the pressure exceeds 4 bar, the controller shall "
              "close the valve\nwithin 200 ms. Done.\n")
        code, out = run("check")
        check("copied requirement wording is found", code == 1 and f"{spec}/AC-1" in out)
        write(f"{t}/agents/implementer/phase-1.md", "AC-1 is built in src/a.c.\n")
        check("citing the ID is fine", run("check")[0] == 0)
        for rel, text in {"agents/implementer/run.log": "x", "agents/implementer/key.md": "token: abcdefghij0123456789",
                          "agents/implementer/big.md": "x" * (MAX_BYTES + 1)}.items():
            write(f"{t}/{rel}", text)
            check(f"refused in the task: {rel.rsplit('/', 1)[1]}", run("check")[0] == 1)
            (root / t / rel).unlink()
        write(f"{t}/agents/implementer/phase-1.md", "Built in C:\\Users\\someone\\p.\n")
        code, out = run("check")
        check("a path of one machine is a warning", code == 0 and "path of one machine" in out)
        write(".gitignore", f"{WORK}/\n")
        check("an ignored .agent-work is a problem", run("check")[0] == 1)
        check("an unknown task is a usage error", run("check", "nope")[0] == 2)

    print("self-test PASS" if not failures else f"self-test FAIL: {len(failures)}")
    return 0 if not failures else 2


# --- main ------------------------------------------------------------------------------


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--self-test", action="store_true", help="run the built-in checks and exit")
    sub = parser.add_subparsers(dest="command")
    for name, text in (("init", "create .agent-work/ from the templates"), ("task", "create one task"),
                       ("check", "check the recorded state; changes nothing")):
        p = sub.add_parser(name, help=text)
        p.add_argument("--root", type=Path, default=Path("."), help="project root (default: here)")
        if name == "init":
            p.add_argument("--complete", action="store_true",
                           help="the user has confirmed this layout: add the files that are missing")
        if name == "task":
            p.add_argument("task")
        if name == "check":
            p.add_argument("tasks", nargs="*")
            p.add_argument("--specs", default="docs/specs", help="specs directory (default: docs/specs)")
            p.add_argument("--accept", action="store_true", help="every applicable MUST passed at a commit?")
    args = parser.parse_args(argv)
    if args.self_test:
        return self_test()
    if not args.command:
        parser.error("give a command, or --self-test")
    try:
        if args.command == "init":
            return cmd_init(args.root, args.complete)
        if args.command == "task":
            return cmd_task(args.root, args.task)
        return cmd_check(args.root, args.tasks, args.specs, args.accept)
    except Fail as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    except OtherLayout as e:
        print(f"not done: {e}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    if shutil.which("git") is None:
        print("warning: git is not available, commits cannot be checked", file=sys.stderr)
    raise SystemExit(main(sys.argv[1:]))
