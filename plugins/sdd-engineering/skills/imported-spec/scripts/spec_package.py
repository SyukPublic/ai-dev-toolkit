#!/usr/bin/env python3
"""Stage an external specification package and resolve its requirement IDs.

    python spec_package.py stage   SRC SOURCE_DIR [--exclude REL] [--allow REL] [--dry-run]
    python spec_package.py verify  SOURCE_DIR
    python spec_package.py index   SOURCE_DIR [--id-pattern REGEX]
    python spec_package.py outline SOURCE_DIR
    python spec_package.py list    SOURCE_DIR [--family AC-] [--parent SDR-001] [--level SHOULD]
    python spec_package.py show    SOURCE_DIR ID [ID ...] [--context]
    python spec_package.py coverage SOURCE_DIR [--root REPO_ROOT]
    python spec_package.py --self-test

`verify`, `outline`, `list` and `show` also read a set of documents where it already is, without
an import: `--in-place DOCS_DIR [--id-pattern REGEX]`. The index is built in memory on every call
and nothing is written; `verify` then answers NOT VERIFIED (exit 4), because there is no record
of what was approved to compare with.

SOURCE_DIR is <specs-dir>/sources/<source-id>. Its layout:

    package/        the external specification, byte for byte - never edited
    manifest.json   provenance: file list, SHA-256, checksum-manifest results
    index.json      requirement IDs -> file and line positions (no requirement text)
    slicing.json    how the criteria are divided into slices (written by the importing agent)
    .gitattributes  keeps Git from rewriting line endings inside package/

Only `stage` and `index` write, and only inside SOURCE_DIR. `stage` is create-only: it never
overwrites or deletes anything, and it copies nothing at all while one file is still refused.

Exit codes: 0 ok, 1 a check failed, 2 usage error or self-test failure, 3 staging refused,
4 not verifiable (a source read in place).
Standard library only, Python 3.10+, no network access.
"""

from __future__ import annotations

import argparse
import datetime
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath

FORMAT = 1
TEXT_SUFFIXES = {".md", ".markdown", ".mdx", ".txt", ".rst", ".adoc"}
LARGE_BYTES = 10 * 1024 * 1024
RANGE_LIMIT = 2000

# --- shared helpers --------------------------------------------------------------------


class Fail(Exception):
    """A problem to report to the caller, with the exit code it maps to."""

    def __init__(self, message: str, code: int = 1):
        super().__init__(message)
        self.code = code


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_text(path: Path) -> str:
    return path.read_bytes().decode("utf-8-sig", errors="replace")


def load_json(path: Path, hint: str) -> dict:
    if not path.is_file():
        raise Fail(f"{path.name} not found in {path.parent} - {hint}", 2)
    try:
        return json.loads(read_text(path))
    except json.JSONDecodeError as e:
        raise Fail(f"{path}: not valid JSON ({e})", 2) from e


def write_index(path: Path, data: dict) -> None:
    """One ID, table or heading per line: small, and a re-index gives a readable diff."""
    def one(v: object) -> str:
        return json.dumps(v, ensure_ascii=False, separators=(",", ":"))

    out = ["{"]
    for key in ("format", "package_digest", "id_pattern", "unindexed"):
        out.append(f"{one(key)}:{one(data[key])},")
    out += ['"tables":[', ",\n".join(map(one, data["tables"])), "],", '"outline":{']
    out.append(",\n".join(
        f"{one(f)}:[\n" + ",\n".join(map(one, heads)) + "\n]" for f, heads in data["outline"].items()))
    out += ["},", '"ids":{', ",\n".join(f"{one(k)}:{one(v)}" for k, v in data["ids"].items()), "}", "}"]
    path.write_bytes(("\n".join(out) + "\n").encode("utf-8"))


def write_json(path: Path, data: dict) -> None:
    text = json.dumps(data, ensure_ascii=False, indent=1) + "\n"
    path.write_bytes(text.encode("utf-8"))


def load_manifest(source: Path) -> dict:
    manifest = load_json(source / "manifest.json", "run `stage` first")
    for f in manifest["files"]:
        p = PurePosixPath(f["path"])
        if p.is_absolute() or ".." in p.parts or ":" in f["path"]:
            raise Fail(f"manifest.json names a file outside the package: {f['path']}", 2)
    return manifest


def rel_files(root: Path) -> list[str]:
    out = []
    for base, dirs, files in os.walk(root, followlinks=False):
        dirs.sort()
        for name in files:
            out.append((Path(base) / name).relative_to(root).as_posix())
    return sorted(out)


def linked_dirs(root: Path) -> list[str]:
    """Symbolic links and junctions to directories: walking does not enter them, so name them."""
    out = []
    for base, dirs, _ in os.walk(root, followlinks=False):
        for name in dirs:
            p = Path(base) / name
            if p.is_symlink() or getattr(p, "is_junction", lambda: False)():
                out.append(p.relative_to(root).as_posix())
    return sorted(out)


# --- stage -----------------------------------------------------------------------------

SECRET_NAMES = [
    ".env", ".env.*", "*.env", "*.pem", "*.key", "*.pfx", "*.p12", "*.kdbx", "*.keystore", "*.jks",
    "id_rsa*", "id_dsa*", "id_ecdsa*", "id_ed25519*", "credentials", "credentials.*", ".netrc",
    ".npmrc", ".pypirc", ".git-credentials",
]
EXECUTABLE = {
    ".exe", ".dll", ".so", ".dylib", ".msi", ".com", ".scr", ".jar", ".bat", ".cmd", ".ps1",
    ".sh", ".bash", ".py", ".js", ".mjs", ".vbs", ".rb", ".pl",
}
ARCHIVE = {".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".zst", ".iso"}
PRIVATE_KEY = re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY")
CHECKSUM_LINE = re.compile(r"^([0-9a-fA-F]{64}|[0-9a-fA-F]{128}) [ *](.+)$")


def refusal(path: Path, rel: str) -> tuple[str, str] | None:
    """(class, reason) for a file that must not be copied silently. 'never' cannot be allowed."""
    if path.is_symlink():
        return "never", "symbolic link"
    if any(p.lower() in {".git", ".hg", ".svn"} for p in PurePosixPath(rel).parts):
        return "never", "version-control internals"
    name = path.name.lower()
    if any(fnmatch.fnmatch(name, pat) for pat in SECRET_NAMES):
        return "never", "secret-shaped file name"
    size = path.stat().st_size
    if size <= LARGE_BYTES and PRIVATE_KEY.search(path.read_bytes()):
        return "ask", "contains a private key"
    if path.suffix.lower() in EXECUTABLE:
        return "ask", "executable or script"
    if path.suffix.lower() in ARCHIVE:
        return "ask", "archive - its contents were not inspected"
    if size > LARGE_BYTES:
        return "ask", f"large file ({size / 1048576:.1f} MB)"
    return None


def is_checksum_manifest(rel: str) -> bool:
    name = PurePosixPath(rel).name.lower()
    return name in {"sha256sums", "sha256sums.txt", "sha512sums", "checksums.txt"} or name.endswith(
        (".sha256", ".sha512")
    )


def check_checksums(root: Path, rel: str) -> dict:
    """Verify one sha256sum/sha512sum style manifest against the files next to it."""
    base = (root / rel).parent
    entries, bad = 0, []
    for line in read_text(root / rel).splitlines():
        m = CHECKSUM_LINE.match(line.strip())
        if not m:
            continue
        entries += 1
        target = base / m[2].strip()
        if not target.is_file():
            bad.append(f"{m[2]}: missing")
            continue
        algo = hashlib.sha256 if len(m[1]) == 64 else hashlib.sha512
        if algo(target.read_bytes()).hexdigest() != m[1].lower():
            bad.append(f"{m[2]}: digest differs")
    status = "unreadable" if not entries else "failed" if bad else "ok"
    return {"path": rel, "entries": entries, "status": status, "problems": bad}


def ignored_by_git(cwd: Path, paths: list[str]) -> list[str]:
    try:
        r = subprocess.run(["git", "check-ignore", "--stdin"], cwd=cwd, input="\n".join(paths),
                           capture_output=True, text=True, encoding="utf-8", timeout=30)
    except (OSError, subprocess.SubprocessError):
        return []
    return r.stdout.splitlines() if r.returncode == 0 else []


def cmd_stage(src: Path, dest: Path, exclude: list[str], allow: list[str], dry: bool) -> int:
    if not src.exists():
        raise Fail(f"source not found: {src}", 2)
    if (dest / "package").exists() or (dest / "manifest.json").exists():
        raise Fail(
            f"{dest} already holds an imported package. Staging is create-only: a new version of "
            "the source gets its own source id next to the old one.", 3)
    single = src.is_file()
    root = src.parent if single else src
    files = [src.name] if single else rel_files(src)
    links = [] if single else linked_dirs(src)
    if not files:
        raise Fail(f"nothing to import: {src} is empty", 2)
    if not single and dest.resolve().is_relative_to(src.resolve()):
        raise Fail("the destination lies inside the source package", 2)

    def given(rel: str, patterns: list[str]) -> bool:
        return any(rel == p or rel.startswith(p.rstrip("/") + "/") for p in patterns)

    exclude = [p.replace("\\", "/") for p in exclude]
    allow = [p.replace("\\", "/") for p in allow]
    unused = [p for p in exclude + allow if not any(given(f, [p]) for f in files + links)]
    if unused:
        raise Fail(f"--exclude/--allow names no file of the package: {', '.join(unused)}", 2)

    copied, excluded, allowed, refused = [], [], [], []
    for rel in links:
        if given(rel, exclude):
            excluded.append({"path": rel, "reason": "link to a directory"})
        else:
            refused.append(("never", rel, "link to a directory - import the real files instead"))
    for rel in files:
        why = refusal(root / rel, rel)
        if given(rel, exclude):
            excluded.append({"path": rel, "reason": why[1] if why else "excluded by the caller"})
            continue
        if why and not (why[0] == "ask" and given(rel, allow)):
            refused.append((why[0], rel, why[1]))
            continue
        if why:
            allowed.append({"path": rel, "reason": why[1]})
        copied.append(rel)
    sums = [check_checksums(root, rel) for rel in copied if is_checksum_manifest(rel)]
    for s in sums:
        if s["status"] == "failed" and not given(s["path"], allow):
            refused.append(("ask", s["path"], "checksum manifest fails: " + "; ".join(s["problems"])))

    total = sum((root / r).stat().st_size for r in copied)
    print(f"package: {src.name} - {len(files)} file(s), {len(copied)} to copy, {total} bytes")
    for s in sums:
        print(f"checksums: {s['path']} - {s['status']} ({s['entries']} entries)")
    for e in excluded:
        print(f"excluded: {e['path']} - {e['reason']}")
    if refused:
        print("\nREFUSED - nothing was copied:")
        for cls, rel, why in refused:
            fix = "must be excluded" if cls == "never" else "ask the user, then --exclude or --allow"
            print(f"  {rel} - {why} ({fix})")
        return 3
    if dry:
        print("dry run - nothing was copied")
        return 0

    dest.mkdir(parents=True, exist_ok=True)
    # Build next to the final place and rename, so an interrupted copy never looks complete.
    work = Path(tempfile.mkdtemp(prefix=".staging-", dir=dest))
    records = []
    for rel in copied:
        target = work / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / rel, target)
        digest = sha256(target)
        if digest != sha256(root / rel):
            raise Fail(f"copy differs from the original: {rel} (left in {work})")
        records.append({"path": rel, "bytes": target.stat().st_size, "sha256": digest})
    os.rename(work, dest / "package")
    attrs = dest / ".gitattributes"
    if not attrs.exists():
        attrs.write_bytes(
            b"# The package is kept byte for byte; line-ending conversion would break its checksums.\n"
            b"package/** -text\n")
    write_json(dest / "manifest.json", {
        "format": FORMAT,
        "source_id": dest.name,
        # The directory name only: a full local path says nothing to other readers of the repository.
        "provided_as": src.name,
        "imported": datetime.date.today().isoformat(),
        "files": records,
        "excluded": excluded,
        "allowed": allowed,
        "checksum_manifests": sums,
    })
    print(f"staged: {dest.as_posix()}/package ({len(records)} files, copies verified by SHA-256)")
    for line in ignored_by_git(dest, [f"package/{r['path']}" for r in records]):
        print(f"WARNING: ignored by Git, it would not be committed: {line}")
    return 0


# --- verify ----------------------------------------------------------------------------


def package_digest(manifest: dict) -> str:
    joined = "\n".join(f"{f['sha256']}  {f['path']}" for f in manifest["files"])
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def drift(source: Path, manifest: dict) -> list[str]:
    pkg = source / "package"
    known = {f["path"]: f["sha256"] for f in manifest["files"]}
    present = set(rel_files(pkg)) if pkg.is_dir() else set()
    out = [f"missing: {p}" for p in sorted(known.keys() - present)]
    out += [f"not part of the import: {p}" for p in sorted(present - known.keys())]
    out += [f"modified: {p}" for p in sorted(known.keys() & present) if sha256(pkg / p) != known[p]]
    return out


def verify_in_place(docs: Path) -> int:
    """No manifest, so no verdict: say so, and give what Git knows about the directory."""
    if not docs.is_dir():
        raise Fail(f"{docs} is not a directory", 2)
    print(f"NOT VERIFIED: {docs.as_posix()} is read in place. There is no record of an import to compare "
          "with; compare it with the project's record of the approved version (a tag or a commit).")

    def git(*args: str) -> tuple[int, str]:
        try:
            r = subprocess.run(["git", "-C", str(docs), *args], capture_output=True, text=True,
                               encoding="utf-8", errors="replace", timeout=30)
        except (OSError, subprocess.SubprocessError):
            return 127, ""
        return r.returncode, r.stdout.strip()

    code, last = git("log", "-1", "--format=%h %cs %s", "--", ".")
    if code != 0:
        print("git: not available here, or the directory is not in a repository")
        return 4
    print(f"git: last commit that changed it: {last or 'none (never committed)'}")
    _, dirty = git("status", "--porcelain", "--untracked-files=all", "--", ".")
    print(f"git: uncommitted changes in it: {len(dirty.splitlines()) if dirty else 'none'}")
    for line in dirty.splitlines()[:20]:
        print(f"  {line}")
    return 4


def cmd_verify(source: Path) -> int:
    manifest = load_manifest(source)
    problems = drift(source, manifest)
    index_file = source / "index.json"
    if index_file.is_file():
        if load_json(index_file, "")["package_digest"] != package_digest(manifest):
            problems.append("index.json was built from a different package - run `index` again")
    for s in manifest["checksum_manifests"]:
        print(f"checksums: {s['path']} - {s['status']} at import")
    if problems:
        print(f"FAILED: {source.as_posix()} is not the imported package any more")
        for p in problems:
            print(f"  {p}")
        return 1
    print(f"ok: {len(manifest['files'])} file(s) match the import of {manifest['imported']}")
    return 0


# --- requirement IDs -------------------------------------------------------------------

DEFAULT_ID = r"[A-Z][A-Z0-9]{0,11}(?:-[A-Z][A-Z0-9]{0,11}){0,3}-\d{1,5}(?:\.\d{1,4})*"
LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
URL = re.compile(r"https?://\S+")
EMPH = re.compile(r"(\*\*|__|`|~~)")
LIST_GOES_ON = re.compile(r"\s*(?:$|[,;:.|)\]/\n–—]|(?:and|or|та|і|й|або)\b)")


def plain(text: str) -> str:
    """Markdown inline markup removed; link targets dropped so an anchor is not read as an ID."""
    return EMPH.sub("", URL.sub(" ", LINK.sub(r"\1", text))).strip()


class Ids:
    def __init__(self, pattern: str = DEFAULT_ID):
        self.pattern = pattern
        self.find = re.compile(rf"(?<![A-Za-z0-9_.#-])({pattern})(?![A-Za-z0-9_]|-[A-Za-z0-9]|\.\d)")
        # An ID in a defining position, followed by the end of the text or by a separator. A dash
        # needs a space after it: a line opening with "AC-001–080" talks about a range.
        self.lead = re.compile(rf"^({pattern})(?=\s*$|\s*[:.)\]|]|\s*[—–]\s|\s+-\s|\s+[\[(])")
        # "**AC-101** A search returns": the markup itself sets the ID apart from the text.
        self.marked = re.compile(rf"^(\*\*|__|`)({pattern})[.:]?\1")
        self.bare = re.compile(rf"^({pattern})\s+(\w)")

    def defines(self, raw: str, is_item: bool) -> str | None:
        """The ID a line of running text defines, if it opens with a definition."""
        text = plain(raw)
        if m := self.lead.match(text):
            return m[1]
        if m := self.marked.match(raw.strip()):
            return m[2]
        # A list item that opens with an ID and goes on with a new sentence.
        if is_item and (m := self.bare.match(text)) and m[2].isupper():
            return m[1]
        return None

    @staticmethod
    def split(rid: str) -> tuple[str, str]:
        m = re.match(r"^(.*?)(\d+(?:\.\d+)*)$", rid)
        return (m[1], m[2]) if m else (rid, "")

    def mentions(self, text: str) -> list[str]:
        """Every ID in the text, with compact lists and ranges written out."""
        text = plain(text)
        out: list[str] = []
        pos = 0
        while m := self.find.search(text, pos):
            rid, pos = m[1], m.end()
            out.append(rid)
            prefix, num = self.split(rid)
            width, last = len(num), num
            while num.isdigit():
                # SDR-001–006, SDR-001..SDR-006, CR-011/014/015, SDR-007, 010, 014
                c = re.match(
                    rf"\s*(–|—|\.\.\.?|/|,)\s*((?:{re.escape(prefix)})?)(\d+)(?![\w%]|\.\d|-\w)",
                    text[pos:])
                if not c:
                    break
                sep, full, nxt = c[1], bool(c[2]), c[3]
                is_range = sep not in "/,"
                # A bare number counts only at the same width, and never after a one-digit ID:
                # "AC-5, 10 items" is prose, "SDR-007, 010" is a list.
                if not full and (len(nxt) != width or width < (2 if sep != "," else 3)):
                    break
                # "CR-026, 100 repeated runs": a number that starts the next phrase is not an ID.
                if not full and sep == "," and not LIST_GOES_ON.match(text, pos + c.end()):
                    break
                if is_range:
                    lo, hi = int(last), int(nxt)
                    if not lo < hi <= lo + RANGE_LIMIT:
                        break
                    out += [f"{prefix}{n:0{width}d}" for n in range(lo + 1, hi + 1)]
                else:
                    out.append(prefix + nxt)
                last, pos = nxt, pos + c.end()
        return list(dict.fromkeys(out))

    def expand(self, text: str) -> list[str]:
        got = self.mentions(text)
        if not got:
            raise Fail(f"not a requirement ID or range: {text!r}")
        return got


# --- index -----------------------------------------------------------------------------

HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
ITEM = re.compile(r"^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?")
LEVEL_CELL = re.compile(
    r"^(must|shall|required|should|recommended|may|optional|could|won'?t|out)( not)?$", re.I)
LEVEL_WORD = re.compile(r"\b(MUST|SHALL|REQUIRED|SHOULD|RECOMMENDED|MAY|OPTIONAL)\b")
ROADMAP = re.compile(
    r"road ?map|milestone|\bphas(?:es?|ing)\b|\bgates?\b|(?:implementation|delivery|release|project) (?:plan|stages?)"
    r"|iterations?\b|roll-?out|\bincrements?\b|work breakdown|delivery schedule"
    r"|дорожн|етап|віх[аи]|фаз[аи]|ітерац|план (?:реалізац|впровадж|робіт)", re.I)
INACTIVE = {"OUT", "WON'T", "WONT"}


def cells_of(line: str) -> list[str]:
    body = line.strip().removeprefix("|")
    if body.endswith("|") and not body.endswith("\\|"):
        body = body[:-1]
    return [c.replace("\\|", "|").strip() for c in re.split(r"(?<!\\)\|", body)]


def is_separator(line: str) -> bool:
    return bool(re.match(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$", line)) and "-" in line


def parse_file(rel: str, text: str, ids: Ids) -> tuple[list[dict], list[dict]]:
    """Definitions and headings of one text file. A definition is an ID in a defining position."""
    lines = text.splitlines()
    fenced, code = [False] * len(lines), False
    for i, line in enumerate(lines):
        mark = line.lstrip().startswith(("```", "~~~"))
        fenced[i] = code or mark
        if mark:
            code = not code
    heads = []
    for i, line in enumerate(lines):
        if not fenced[i] and (m := HEADING.match(line)):
            heads.append({"line": i + 1, "level": len(m[1]), "text": plain(m[2])})
    for n, h in enumerate(heads):
        later = (x["line"] - 1 for x in heads[n + 1:] if x["level"] <= h["level"])
        h["end"] = next(later, len(lines))

    defs: list[dict] = []
    owner: list[tuple[int, str]] = []  # enclosing headings that define an ID: (level, id)
    by_line = {h["line"]: h for h in heads}
    header: list[str] | None = None
    items: list[tuple[int, str]] = []  # enclosing list items that define an ID: (indent, id)
    lead_para: str | None = None  # the last paragraph that defined an ID in this section

    def add(kind: str, rid: str, start: int, end: int, title: str, parent: str | None, level: str | None,
            from_text: bool, body: str) -> None:
        d = {"id": rid, "file": rel, "kind": kind, "line": start, "end": end}
        if title:
            d["title"] = title[:120]
        if parent and parent != rid:
            d["parent"] = parent
        if level:
            d["level"] = level
            if from_text:
                d["level_from"] = "text"
        refs = [r for r in ids.mentions(body) if r != rid]
        if refs:
            d["refs"] = refs
        defs.append(d)

    i = 0
    while i < len(lines):
        line = lines[i]
        if fenced[i]:
            i += 1
            continue
        if h := by_line.get(i + 1):
            header, lead_para = None, None
            items.clear()
            owner = [o for o in owner if o[0] < h["level"]]
            if m := ids.lead.match(h["text"]):
                title = h["text"][m.end():].strip(" —–-:.")
                # The heading's own text stops where a nested heading starts.
                inner = next((x["line"] - 1 for x in heads if h["line"] < x["line"] <= h["end"]), h["end"])
                body = "\n".join(
                    x for x in lines[i:inner] if not (x.lstrip().startswith("|") and
                                                     ids.lead.match(plain(cells_of(x)[0]))))
                add("heading", m[1], i + 1, h["end"], title, owner[-1][1] if owner else None, None, False, body)
                owner.append((h["level"], m[1]))
            i += 1
            continue
        parent = owner[-1][1] if owner else None
        if line.lstrip().startswith("|"):
            if i + 1 < len(lines) and is_separator(lines[i + 1]):
                header = [plain(c) for c in cells_of(line)]
                i += 2
                continue
            cells = cells_of(line)
            first = plain(cells[0]) if cells else ""
            if m := ids.lead.match(first):
                level = next((c.upper() for c in map(plain, cells[1:]) if LEVEL_CELL.match(c)), None)
                found = None if level else LEVEL_WORD.search(line)
                rest = first[m.end():].strip(" —–-:.")
                add("row", m[1], i + 1, i + 1, rest, parent, level or (found[1] if found else None),
                    bool(found), line)
                if header:
                    defs[-1]["columns"] = header
            i += 1
            continue
        header = None if line.strip() else header
        item = ITEM.match(line)
        depth = len(item[1]) if item else -1
        if line.strip() and not item and not line[0].isspace():
            items.clear()  # back to running text: the list is over
        items = [x for x in items if x[0] < depth] if item else items
        if rid := ids.defines(line[item.end():] if item else line, bool(item)):
            end = i + 1
            while end < len(lines) and lines[end].strip() and not fenced[end] and end + 1 not in by_line:
                nxt = ITEM.match(lines[end])
                if nxt and (not item or len(nxt[1]) <= depth):
                    break
                # A nested or following definition is an entry of its own, not part of this one.
                if ids.defines(lines[end][nxt.end():] if nxt else lines[end], bool(nxt)):
                    break
                end += 1
            body = "\n".join(lines[i:end])
            # A bold lead carries a title: **SDR-001 - Title.** Text...
            bold = re.match(r"^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)(.+?)(?:\*\*|__)", line)
            title = plain(bold[1])[len(rid):].strip(" —–-:.") if bold else ""
            found = LEVEL_WORD.search(body)
            # Nested item -> the item above it; a list under a requirement paragraph -> that one.
            if items:
                parent = items[-1][1]
            elif item and lead_para and Ids.split(lead_para)[0] != Ids.split(rid)[0]:
                parent = lead_para
            add("text", rid, i + 1, end, title, parent, found[1] if found else None, bool(found), body)
            if item:
                items.append((depth, rid))
            else:
                lead_para = rid
            i = end
            continue
        i += 1
    return defs, heads


def build_index(source: Path, manifest: dict, ids: Ids, root: Path | None = None) -> dict:
    """The index of a staged package, or of `root` when the documents are read in place."""
    entries: dict[str, list[dict]] = {}
    tables: list[list[str]] = []
    outline, unindexed = {}, []
    for f in manifest["files"]:
        path = (root or source / "package") / f["path"]
        if path.suffix.lower() not in TEXT_SUFFIXES:
            if not is_checksum_manifest(f["path"]):
                unindexed.append(f["path"])
            continue
        defs, heads = parse_file(f["path"], read_text(path), ids)
        outline[f["path"]] = heads
        for d in defs:
            if names := d.pop("columns", None):
                if names not in tables:
                    tables.append(names)
                d["table"] = tables.index(names)
            entries.setdefault(d.pop("id"), []).append(d)
    return {
        "format": FORMAT,
        "package_digest": package_digest(manifest),
        "id_pattern": ids.pattern,
        "unindexed": unindexed,
        "tables": tables,
        "outline": outline,
        "ids": dict(sorted(entries.items(), key=lambda kv: sort_key(kv[0]))),
    }


def sort_key(rid: str) -> tuple:
    prefix, num = Ids.split(rid)
    return prefix, [int(n) for n in num.split(".") if n]


class Index:
    """index.json with the derived facts the commands need."""

    def __init__(self, source: Path):
        self.source = source
        self.root, self.label, self.in_place = source / "package", "package", False
        self.manifest = load_manifest(source)
        self.data = load_json(source / "index.json", "run `index` first")
        if self.data["package_digest"] != package_digest(self.manifest):
            raise Fail("index.json was built from a different package - run `index` again", 2)
        self.ids: dict[str, list[dict]] = self.data["ids"]
        self.parser = Ids(self.data["id_pattern"])

    @classmethod
    def read_in_place(cls, docs: Path, pattern: str | None) -> "Index":
        """An index of documents where they are, built in memory: nothing is copied or written."""
        if not docs.is_dir():
            raise Fail(f"{docs} is not a directory", 2)
        try:
            ids = Ids(pattern or DEFAULT_ID)
        except re.error as e:
            raise Fail(f"--id-pattern is not a valid regular expression: {e}", 2) from e
        files = [rel for rel in rel_files(docs)
                 if not (docs / rel).is_symlink()
                 and not any(part.lower() in {".git", ".hg", ".svn"} for part in PurePosixPath(rel).parts)]
        manifest = {"files": [{"path": rel, "sha256": ""} for rel in files]}
        ix = cls.__new__(cls)
        ix.source, ix.root, ix.label, ix.in_place = docs, docs, docs.as_posix(), True
        ix.manifest, ix.data = manifest, build_index(docs, manifest, ids, root=docs)
        ix.ids, ix.parser = ix.data["ids"], ids
        return ix

    def ambiguous(self, rid: str) -> list[dict]:
        """Definitions of one ID that compete: two texts, or two rows of the same table.

        A row in another table (a traceability matrix next to the register) and a heading with no
        title of its own (one that only groups criteria) are views of the definition, not rivals.
        """
        locs = self.ids.get(rid, [])
        heads = [d for d in locs if d["kind"] == "heading"]

        def nested(d: dict) -> bool:
            return any(h["file"] == d["file"] and h["line"] <= d["line"] <= h["end"] for h in heads)

        texts = [d for d in locs if d["kind"] == "heading" and d.get("title")
                 or d["kind"] == "text" and not nested(d)]
        rows: dict[object, list[dict]] = {}
        for d in locs:
            if d["kind"] == "row":
                rows.setdefault(d.get("table"), []).append(d)
        return (texts if len(texts) > 1 else []) + [d for same in rows.values() if len(same) > 1 for d in same]

    def attr(self, rid: str, key: str) -> str | None:
        # A value stated in its own table cell beats a keyword found in running text.
        locs = self.ids.get(rid, [])
        if key == "level":
            locs = sorted(locs, key=lambda d: "level_from" in d)
        return next((d[key] for d in locs if d.get(key)), None)

    def stated_level(self, rid: str) -> str | None:
        """The level from a cell of its own, or from the criterion's one-line text."""
        locs = [d for d in self.ids[rid] if d.get("level")]
        own = [d for d in locs if "level_from" not in d]
        return next((d["level"] for d in own or locs if d in own or
                     d["kind"] == "text" and d["end"] == d["line"]), None)

    def parents(self, rid: str) -> list[str]:
        return list(dict.fromkeys(d["parent"] for d in self.ids.get(rid, []) if d.get("parent")))

    def children(self, rid: str) -> list[str]:
        return [k for k in self.ids if rid in self.parents(k)]

    def refs(self, rid: str) -> list[str]:
        out = dict.fromkeys(r for d in self.ids.get(rid, []) for r in d.get("refs", []))
        return [r for r in out if r in self.ids]

    def families(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        for rid in self.ids:
            out.setdefault(Ids.split(rid)[0], []).append(rid)
        return out

    def dangling(self) -> list[str]:
        known = self.families()
        used = {r for locs in self.ids.values() for d in locs for r in d.get("refs", [])}
        return sorted((r for r in used if r not in self.ids and Ids.split(r)[0] in known), key=sort_key)

    def roadmap(self) -> list[str]:
        hits = [f"{f}:{h['line']}  {h['text']}" for f, heads in self.data["outline"].items()
                for h in heads if ROADMAP.search(h["text"])]
        for rid, locs in self.ids.items():
            hits += [f"{d['file']}:{d['line']}  {rid} - {d['title']}" for d in locs
                     if d["kind"] == "text" and ROADMAP.search(d.get("title", ""))]
        return hits


def cmd_index(source: Path, pattern: str | None) -> int:
    manifest = load_manifest(source)
    if problems := drift(source, manifest):
        raise Fail("the package differs from its import, not indexing it: " + "; ".join(problems))
    try:
        ids = Ids(pattern or DEFAULT_ID)
    except re.error as e:
        raise Fail(f"--id-pattern is not a valid regular expression: {e}", 2) from e
    write_index(source / "index.json", build_index(source, manifest, ids))
    ix = Index(source)
    if not ix.ids:
        print("no requirement IDs found in a defining position. Either pass --id-pattern for this "
              "source's ID style, or treat it as a source without IDs and cite sections.")
    else:
        print(f"indexed {len(ix.ids)} IDs")
        print(f"{'family':<12}{'count':>6}  {'range':<26}stated levels")
        for fam, members in ix.families().items():
            levels: dict[str, int] = {}
            for rid in members:
                if lv := ix.stated_level(rid):
                    levels[lv] = levels.get(lv, 0) + 1
            span = f"{members[0]} .. {members[-1]}" if len(members) > 1 else members[0]
            stated = ", ".join(f"{k} {v}" for k, v in sorted(levels.items(), key=lambda x: -x[1]))
            print(f"{fam:<12}{len(members):>6}  {span:<26}{stated or '-'}")
    for rid in ix.dangling():
        print(f"WARNING: {rid} is referenced but defined nowhere in the package")
    for rid in ix.ids:
        if clash := ix.ambiguous(rid):
            print(f"WARNING: {rid} is defined in {len(clash)} places: {where(clash)}")
    for f in ix.data["unindexed"]:
        print(f"WARNING: not indexed, read it separately: {f}")
    roadmap = ix.roadmap()
    print("roadmap candidates:" if roadmap else
          "roadmap candidates: none found by keyword - check the outline before concluding there is none")
    for r in roadmap:
        print(f"  {r}")
    return 0


def cmd_outline(source: Path, ix: Index | None = None) -> int:
    ix = ix or Index(source)
    for f, heads in ix.data["outline"].items():
        print(f"\n{f}")
        for h in heads:
            mark = "  <- roadmap?" if ROADMAP.search(h["text"]) else ""
            print(f"{h['line']:>6}  {'  ' * (h['level'] - 1)}{h['text']}{mark}")
    return 0


def cmd_list(source: Path, family: str | None, parent: str | None, level: str | None,
             ix: Index | None = None) -> int:
    ix = ix or Index(source)
    n = 0
    for rid in ix.ids:
        if family and not rid.startswith(family):
            continue
        if parent and parent not in ix.parents(rid):
            continue
        lv = ix.attr(rid, "level") or "-"
        if level and lv != level.upper():
            continue
        n += 1
        print(f"{rid:<14}{lv:<10}{','.join(ix.parents(rid)) or '-':<12}{ix.attr(rid, 'title') or ''}".rstrip())
    print(f"({n} of {len(ix.ids)})")
    return 0 if n else 1


# --- show ------------------------------------------------------------------------------


def print_entry(ix: Index, rid: str, cache: dict[str, list[str]]) -> None:
    kids = set(ix.children(rid))
    facts = [f"level {lv}" for lv in [ix.attr(rid, "level")] if lv]
    facts += [f"parent {p}" for p in ix.parents(rid)]
    print(f"\n=== {rid}" + (f"  ({', '.join(facts)})" if facts else ""))
    for d in ix.ids[rid]:
        if d["file"] not in cache:
            cache[d["file"]] = read_text(ix.root / d["file"]).splitlines()
        lines = cache[d["file"]][d["line"] - 1:d["end"]]
        print(f"--- {ix.label}/{d['file']}:{d['line']}")
        if d["kind"] == "row":
            names = ix.data["tables"][d["table"]] if "table" in d else []
            for n, cell in enumerate(cells_of(lines[0])):
                print(f"{names[n] if n < len(names) and names[n] else f'column {n + 1}'}: {cell}")
            continue
        hidden = 0
        for line in lines:
            lead = ix.parser.lead.match(plain(cells_of(line)[0])) if line.lstrip().startswith("|") else None
            if lead and lead[1] in kids:
                hidden += 1
            else:
                print(line)
        if hidden:
            print(f"[{hidden} child row(s) not shown - list them with: list ... --parent {rid}]")
    if clash := ix.ambiguous(rid):
        print(f"AMBIGUOUS: {rid} is defined in {len(clash)} places ({where(clash)}). If they differ, "
              "the source contradicts itself: ask its owner which one holds, do not choose.")


def where(locs: list[dict]) -> str:
    return ", ".join(f"{d['file']}:{d['line']}" for d in locs)


def cmd_show(source: Path, wanted: list[str], context: bool, ix: Index | None = None) -> int:
    ix = ix or Index(source)
    if ix.in_place:
        print(f"read in place from {ix.label}: NOT VERIFIED against an approved import")
    elif problems := drift(source, ix.manifest):
        raise Fail("the package differs from its import, its text is not authoritative: "
                   + "; ".join(problems))
    order: dict[str, None] = {}
    unknown = []
    for w in wanted:
        got = ix.parser.expand(w)
        unknown += [r for r in got if r not in ix.ids]
        order.update(dict.fromkeys(r for r in got if r in ix.ids))
    cache: dict[str, list[str]] = {}
    for rid in order:
        print_entry(ix, rid, cache)
    if context and order:
        # What has to be read together with them: the parent, and what either one refers to.
        extra: dict[str, None] = {}
        for rid in order:
            group = [rid, *ix.parents(rid)]
            for g in group:
                extra.setdefault(g)
                siblings = set(ix.children(g))
                extra.update(dict.fromkeys(r for r in ix.refs(g) if r not in siblings))
        rest = [r for r in extra if r not in order]
        if rest:
            print(f"\n##### context: {', '.join(rest)}")
        for rid in rest:
            print_entry(ix, rid, cache)
    for rid in unknown:
        print(f"\nUNKNOWN: {rid} is not defined in this package")
    return 1 if unknown else 0


# --- coverage --------------------------------------------------------------------------

BASES = ("roadmap", "derived", "proposed")
STATES = ("planned", "done", "conditional")


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", plain(text)).strip().casefold()


class Slicing:
    def __init__(self, ix: Index, data: dict):
        self.ix, self.data = ix, data
        self.problems: list[str] = []
        self.criteria = [k for k in ix.ids if any(k.startswith(p) for p in data.get("criteria", []))]
        self.inactive = {k for k in self.criteria if (ix.attr(k, "level") or "") in INACTIVE}

    def resolve(self, refs: list[str], where: str) -> list[str]:
        """IDs and ranges -> criteria. A parent requirement stands for the criteria under it."""
        out: dict[str, None] = {}
        pool = set(self.criteria)
        for ref in refs:
            for rid in self.ix.parser.expand(ref):
                if rid in pool:
                    out.setdefault(rid)
                elif rid not in self.ix.ids:
                    self.problems.append(f"{where}: {rid} is not defined in the package")
                elif under := [c for c in self.criteria if rid in self.ix.parents(c)]:
                    # A parent entry does not sweep in what the source itself put out of scope.
                    out.update(dict.fromkeys(c for c in under if c not in self.excluded))
                else:
                    self.problems.append(f"{where}: {rid} has no criteria under it - list the criteria")
        return list(out)

    @property
    def excluded(self) -> set[str]:
        return self.inactive | set(self.data.get("excluded", {}))


def check_spec(s: Slicing, path: Path, closes: list[str], label: str) -> None:
    ix = s.ix
    text = read_text(path)
    mentioned = set(ix.parser.mentions(text))
    if missing := [c for c in closes if c not in mentioned]:
        s.problems.append(f"{label}: {path.name} does not list {len(missing)} criteria it closes: "
                          + ", ".join(missing[:12]) + (" ..." if len(missing) > 12 else ""))
    prefixes = tuple(s.data.get("criteria", []))
    if strange := sorted((m for m in mentioned if m.startswith(prefixes) and m not in ix.ids), key=sort_key):
        s.problems.append(f"{label}: {path.name} cites criteria the source does not define: "
                          + ", ".join(strange[:12]))
    haystack, cache, copies = squash(text), {}, []
    for rid in s.criteria:
        for d in ix.ids[rid]:
            if d["kind"] == "heading":
                continue
            if d["file"] not in cache:
                cache[d["file"]] = read_text(ix.root / d["file"]).splitlines()
            block = cache[d["file"]][d["line"] - 1:d["end"]]
            parts = cells_of(block[0]) if d["kind"] == "row" else [" ".join(block)]
            if any(len(p) >= 40 and p in haystack for p in map(squash, parts)):
                copies.append(rid)
                break
    if copies:
        s.problems.append(f"{label}: {path.name} repeats the source wording of {len(copies)} criteria "
                          f"instead of citing them: " + ", ".join(copies[:12]))


def cmd_coverage(source: Path, root: Path) -> int:
    ix = Index(source)
    data = load_json(source / "slicing.json", "write the slicing proposal first")
    s = Slicing(ix, data)
    slices = data.get("slices") or []
    if not slices:
        raise Fail("slicing.json has no slices", 2)
    names = [x.get("id") for x in slices]
    for dup in {n for n in names if names.count(n) > 1}:
        s.problems.append(f"slice id used twice: {dup}")
    if not data.get("criteria"):
        return section_coverage(ix, data, slices)
    if not s.criteria:
        raise Fail(f"no ID of the package starts with {data['criteria']}", 2)

    closed: dict[str, str] = {}
    basis_of: dict[str, str] = {}
    rows = []
    earlier: list[str] = []
    helped: list[tuple[str, str]] = []
    for x in slices:
        sid = x.get("id", "?")
        state = x.get("state", "planned")
        if state not in STATES:
            s.problems.append(f"{sid}: state must be one of {', '.join(STATES)}")
        for dep in x.get("depends_on", []):
            if dep not in names:
                s.problems.append(f"{sid}: depends on an unknown slice {dep}")
            elif dep not in earlier:
                s.problems.append(f"{sid}: depends on {dep}, which is not an earlier slice")
        mine, count = [], dict.fromkeys(BASES, 0)
        for group in x.get("closes", []):
            basis = group.get("basis")
            if basis not in BASES:
                s.problems.append(f"{sid}: basis must be one of {', '.join(BASES)}, got {basis!r}")
                continue
            for c in s.resolve(group.get("ids", []), sid):
                if c in closed:
                    s.problems.append(f"{c}: closed twice, in {closed[c]} and {sid}")
                    continue
                if c in s.excluded:
                    s.problems.append(f"{sid}: closes {c}, which is excluded")
                    continue
                closed[c], basis_of[c] = sid, basis
                count[basis] += 1
                mine.append(c)
        adds = s.resolve(x.get("contributes", []), sid)
        helped += [(c, sid) for c in adds]
        if x.get("spec"):
            path = root / x["spec"]
            if path.is_file():
                check_spec(s, path, mine, sid)
            else:
                s.problems.append(f"{sid}: spec not found: {x['spec']}")
        rows.append((sid, x.get("milestone") or "-", state, len(mine), *count.values(), len(adds),
                     x.get("spec") or "-"))
        earlier.append(sid)
    for c, sid in helped:
        if c in closed and names.index(closed[c]) <= names.index(sid):
            s.problems.append(f"{c}: {sid} contributes to it, but {closed[c]} has already closed it")
    for rid in data.get("excluded", {}):
        if rid not in s.criteria:
            s.problems.append(f"excluded: {rid} is not a criterion of this package")
    s.resolve(data.get("cross_cutting", []), "cross_cutting")
    active = [c for c in s.criteria if c not in s.excluded]
    if missing := [c for c in active if c not in closed]:
        by_parent: dict[str, int] = {}
        for c in missing:
            for p in ix.parents(c) or ["(no parent)"]:
                by_parent[p] = by_parent.get(p, 0) + 1
        s.problems.append(f"{len(missing)} active criteria are closed by no slice: " + ", ".join(
            f"{p} ({n})" for p, n in sorted(by_parent.items())))

    head = ("slice", "milestone", "state", "closes", *BASES, "contributes", "spec")
    widths = [max(len(str(r[i])) for r in [head, *rows]) for i in range(len(head))]
    for r in [head, *rows]:
        print("  ".join(str(v).ljust(w) for v, w in zip(r, widths)).rstrip())
    print(f"\ncriteria: {len(s.criteria)} in the source, {len(s.excluded & set(s.criteria))} excluded, "
          f"{len(active)} active, {len(closed)} closed by a slice")
    print(f"slicing status: {data.get('status', 'not stated')}")
    return verdict(s.problems)


def section_coverage(ix: Index, data: dict, slices: list[dict]) -> int:
    """A source without IDs is divided by section; what nobody took is listed for a decision."""
    heads = {f"{f}#{h['text']}": (f, h) for f, hs in ix.data["outline"].items() for h in hs}
    problems, taken = [], []
    for x in slices:
        for ref in x.get("sections", []):
            if ref in heads:
                taken.append(heads[ref])
            else:
                problems.append(f"{x.get('id')}: no such section: {ref}")
        print(f"{x.get('id')}: {len(x.get('sections', []))} section(s)")
    free = [k for k, (f, h) in heads.items() if not any(
        f == tf and (th["line"] <= h["line"] <= th["end"] or h["line"] <= th["line"] <= h["end"])
        for tf, th in taken)]
    for k in free:
        print(f"UNASSIGNED: {k}")
    print("the source has no requirement IDs: coverage is by section and needs a human look")
    return verdict(problems)


def verdict(problems: list[str]) -> int:
    if problems:
        print(f"\nFAILED: {len(problems)} problem(s)")
        for p in problems:
            print(f"  {p}")
        return 1
    print("\nok")
    return 0


# --- self-test -------------------------------------------------------------------------

SAMPLE_SPEC = """# Gateway baseline

## 2. Requirements

| ID | Requirement | Contract |
|---|---|---|
| FR-001 | Accept readings | DR-001, 002; CR-01 |
| NFR-001 | Stay bounded | DR-002 |

## 3. Detail records

**DR-001 — Reading format.** Values 0–100 are accepted. [CR-01/02] See also FR-001.

**DR-002 — Delivery.** Retries are bounded, see DR-001–003.

**DR-003 — Delivery roadmap and milestones.** M1 then M2.

```text
DR-099 — not a definition, this is a code block
```

### CR-01 — Boundary values

Read together with DR-001.

### CR-02 — Units

AC-IN-001–002 stay in force, and a line that opens with a range SHOULD NOT define its first ID.

Use SI units. UTF-8 and RFC-2119 are not requirements.

## 8. Implementation gates and status

| Milestone | Gate |
|---|---|
| M1 | DR-001 |
"""
SAMPLE_REGISTER = """# Критерії

### DR-001

| AC | Рівень | Критерій |
|---|---|---|
| AC-IN-001 | MUST | Показник від 0 до 100 приймається й записується без зміни значення. |
| AC-IN-002 | SHOULD | Показник поза межами відхиляється з указанням причини в журналі. |

### DR-002

| AC | Рівень | Критерій |
|---|---|---|
| AC-OUT-001 | MUST | Кількість повторів \\| спроб обмежена налаштуванням і видима у звіті. |
| AC-OUT-002 | OUT | Експорт у CSV. |
"""


def ids_of(text: str) -> list[tuple[str, str | None]]:
    return [(d["id"], d.get("parent")) for d in parse_file("x.md", text, Ids())[0]]


def self_test() -> int:
    failures: list[str] = []

    def check(name: str, ok: bool) -> None:
        print(f"{'ok  ' if ok else 'FAIL'} {name}")
        if not ok:
            failures.append(name)

    def quiet(fn, *a) -> tuple[int, str]:
        import contextlib
        import io
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            try:
                code = fn(*a)
            except Fail as e:
                print(e)
                code = e.code
        return code, buf.getvalue()

    ids = Ids()
    for text, want in {
        "SDR-001–003": ["SDR-001", "SDR-002", "SDR-003"],
        "AC-L2-001..AC-L2-003": ["AC-L2-001", "AC-L2-002", "AC-L2-003"],
        "CR-011/014/015": ["CR-011", "CR-014", "CR-015"],
        "SDR-001–002, 007, 024; CR-001": ["SDR-001", "SDR-002", "SDR-007", "SDR-024", "CR-001"],
        "SDR-010/019/026–028": ["SDR-010", "SDR-019", "SDR-026", "SDR-027", "SDR-028"],
        "AC-5, 10 items": ["AC-5"],
        "per CR-026, 100 repeated runs": ["CR-026"],
        "SDR-007, 010 and SDR-014": ["SDR-007", "SDR-010", "SDR-014"],
        "FR-1.2 and FR-1.": ["FR-1.2", "FR-1"],
        "[AC-1](x.md#ac-2) https://h/FR-9": ["AC-1"],
        "SPEC-2026-07-10-orders": [],
    }.items():
        check(f"mentions {text!r}", ids.mentions(text) == want)

    with tempfile.TemporaryDirectory() as tmp:
        src, dest = Path(tmp) / "baseline v1", Path(tmp) / "docs" / "specs" / "sources" / "gateway"
        src.mkdir()
        (src / "Spec.md").write_bytes(SAMPLE_SPEC.encode())
        (src / "register.md").write_bytes(SAMPLE_REGISTER.encode())
        sums = "".join(f"{sha256(src / n)}  {n}\n" for n in ("Spec.md", "register.md"))
        (src / "SHA256SUMS").write_bytes(sums.encode())

        (src / ".env.production").write_text("TOKEN=x")
        code, out = quiet(cmd_stage, src, dest, [], [], False)
        check("a secret-shaped file stops the whole import", code == 3 and not dest.exists())
        code, _ = quiet(cmd_stage, src, dest, [], [".env.production"], False)
        check("--allow does not unlock a secret", code == 3 and not dest.exists())
        (src / ".env.production").unlink()
        (src / "sample.txt").write_text("-----BEGIN RSA PRIVATE KEY-----")
        check("a key inside a document needs a decision",
              quiet(cmd_stage, src, dest, [], [], False)[0] == 3
              and quiet(cmd_stage, src, dest, [], ["sample.txt"], True)[0] == 0)
        (src / "sample.txt").unlink()
        try:
            (src / "linked").symlink_to(Path(tmp), target_is_directory=True)
        except OSError:
            print("skip a linked directory is refused (no permission to create links here)")
        else:
            check("a linked directory is refused, not silently left out",
                  quiet(cmd_stage, src, dest, [], [], False)[0] == 3)
            (src / "linked").unlink()
        (src / "probe.sh").write_text("echo")
        check("a script needs a decision", quiet(cmd_stage, src, dest, [], [], False)[0] == 3)
        good = (src / "SHA256SUMS").read_bytes()
        (src / "SHA256SUMS").write_bytes(good.replace(good[:1], b"0" if good[:1] != b"0" else b"1", 1))
        code, out = quiet(cmd_stage, src, dest, ["probe.sh"], [], False)
        check("a failing checksum manifest needs a decision", code == 3 and "digest differs" in out)
        (src / "SHA256SUMS").write_bytes(good)
        check("a dry run copies nothing",
              quiet(cmd_stage, src, dest, ["probe.sh"], [], True)[0] == 0 and not dest.exists())
        check("stage", quiet(cmd_stage, src, dest, ["probe.sh"], [], False)[0] == 0)
        check("names and bytes are kept", (dest / "package" / "Spec.md").read_bytes() == SAMPLE_SPEC.encode())
        check("no local path in the manifest", str(tmp) not in (dest / "manifest.json").read_text())
        check("stage is create-only", quiet(cmd_stage, src, dest, ["probe.sh"], [], False)[0] == 3)

        code, out = quiet(cmd_index, dest, None)
        ix = Index(dest)
        check("index", code == 0 and {"FR-001", "NFR-001", "DR-001", "CR-02", "AC-OUT-002"} <= set(ix.ids))
        check("code blocks and non-requirements are not indexed",
              not {"DR-099", "UTF-8", "RFC-2119"} & set(ix.ids))
        check("a level is read from its cell", ix.stated_level("AC-IN-002") == "SHOULD")
        check("a line opening with a range defines nothing", len(ix.ids["AC-IN-001"]) == 1)
        check("the enclosing requirement is the parent", ix.parents("AC-IN-001") == ["DR-001"])
        check("references are expanded", ix.refs("DR-001") == ["CR-01", "CR-02", "FR-001"])
        check("roadmap found in a heading and in a record",
              "Implementation gates and status" in out and "DR-003 - Delivery roadmap" in out)
        code, out = quiet(cmd_show, dest, ["AC-IN-001"], True)
        check("show resolves text, parent and linked records",
              code == 0 and "без зміни значення" in out and "Values 0–100" in out and "Read together" in out)
        check("show hides sibling criteria", "AC-IN-002" not in out)
        check("an import shows package paths", "--- package/register.md:" in out)
        check("an escaped pipe stays in its cell",
              "повторів | спроб" in quiet(cmd_show, dest, ["AC-OUT-001"], False)[1])
        check("an unknown ID is reported", quiet(cmd_show, dest, ["AC-IN-009"], False)[0] == 1)

        plan = {"format": 1, "criteria": ["AC-"], "status": "proposed", "slices": [
            {"id": "S1", "closes": [{"ids": ["DR-001"], "basis": "roadmap"}], "contributes": ["AC-OUT-001"]},
            {"id": "S2", "depends_on": ["S1"], "closes": [{"ids": ["DR-002"], "basis": "derived"}]}]}

        def coverage(change=None) -> tuple[int, str]:
            p = json.loads(json.dumps(plan))
            if change:
                change(p)
            write_json(dest / "slicing.json", p)
            return quiet(cmd_coverage, dest, Path(tmp))

        code, out = coverage()
        check("coverage passes and leaves the excluded criterion out", code == 0 and "3 active, 3 closed" in out)
        check("a criterion nobody closes fails", coverage(lambda p: p["slices"].pop())[0] == 1)
        check("a criterion closed twice fails",
              "closed twice" in coverage(lambda p: p["slices"][1]["closes"][0]["ids"].append("AC-IN-001"))[1])
        check("a contribution after the closing slice fails", "already closed" in coverage(
            lambda p: p["slices"][1].update(contributes=["AC-IN-001"]))[1])
        check("a dependency on a later slice fails", "not an earlier slice" in coverage(
            lambda p: p["slices"][0].update(depends_on=["S2"]))[1])
        spec = Path(tmp) / "SPEC-x.md"
        link = lambda p: p["slices"][0].update(spec="SPEC-x.md")  # noqa: E731
        spec.write_text("| AC-IN-001 | closes |\n| AC-IN-002 | closes |\n", encoding="utf-8")
        check("a spec that cites its criteria passes", coverage(link)[0] == 0)
        spec.write_text("AC-IN-001 Показник від 0 до 100 приймається й записується без зміни значення. AC-IN-077",
                        encoding="utf-8")
        out = coverage(link)[1]
        check("a spec that copies, omits or invents criteria fails",
              "repeats the source wording" in out and "does not list" in out and "AC-IN-077" in out)

        check("verify", quiet(cmd_verify, dest)[0] == 0)
        with (dest / "package" / "Spec.md").open("ab") as f:
            f.write(b"\nedited")
        check("an edited package is detected", "modified: Spec.md" in quiet(cmd_verify, dest)[1])
        check("show refuses an edited package", quiet(cmd_show, dest, ["AC-IN-001"], False)[0] == 1)

        styles = ids_of("- **RQ-1 — Search.** Find it.\n  - **AC-1** Titles match.\n  - AC-2 Nothing found is said.\n"
                        "\n**PR-1 — Permit.** Apply.\n\n- AC-3: Inside.\n- AC-4: Outside.\n- AC-3 and AC-4 differ.\n")
        check("list styles and their parents", styles == [
            ("RQ-1", None), ("AC-1", "RQ-1"), ("AC-2", "RQ-1"), ("PR-1", None), ("AC-3", "PR-1"), ("AC-4", "PR-1")])
        check("a stage table called gates is a roadmap candidate", bool(ROADMAP.search("5. Delivery gates and status"))
              and not ROADMAP.search("Telemetry Gateway"))

        bare, home = Path(tmp) / "notes.md", Path(tmp) / "sources" / "notes"
        bare.write_text("# Notes\n\n## Intake\n\nAccept files.\n\n## Export\n\nExport them.\n", encoding="utf-8")
        quiet(cmd_stage, bare, home, [], [], False)
        code, out = quiet(cmd_index, home, None)
        check("a source without IDs is reported as such", code == 0 and "no requirement IDs" in out)
        write_json(home / "slicing.json", {"slices": [{"id": "S1", "sections": ["notes.md#Intake"]}]})
        check("unassigned sections are listed",
              "UNASSIGNED: notes.md#Export" in quiet(cmd_coverage, home, Path(tmp))[1])

        # Documents read where they are: nothing is copied, nothing is written.
        docs = Path(tmp) / "project" / "docs" / "specification" / "v1.0"
        docs.mkdir(parents=True)
        (docs / "Spec.md").write_bytes(SAMPLE_SPEC.encode())
        (docs / "register.md").write_bytes(SAMPLE_REGISTER.encode())
        (docs / "matrix.md").write_text("| AC | Test |\n|---|---|\n| AC-IN-001 | T-1 |\n", encoding="utf-8")
        (docs / "diagram.png").write_bytes(b"\x89PNG")
        before = sorted(rel_files(docs.parent.parent))

        def cli(*args: str) -> tuple[int, str]:
            import contextlib
            import io
            with contextlib.redirect_stderr(io.StringIO()):
                try:
                    return quiet(main, list(args))
                except SystemExit as e:  # argparse refuses an option the command does not take
                    return int(e.code or 0), ""

        code, out = cli("show", "--in-place", str(docs), "AC-IN-001", "--context")
        check("show --in-place resolves text, parent and linked records",
              code == 0 and "без зміни значення" in out and "Values 0–100" in out and "Read together" in out)
        check("show --in-place says the text is not verified", "NOT VERIFIED" in out)
        check("a matrix row and a grouping heading are not rivals", "AMBIGUOUS" not in out)
        check("list and outline --in-place",
              cli("list", "--in-place", str(docs), "--family", "AC-IN")[0] == 0
              and "Implementation gates" in cli("outline", "--in-place", str(docs))[1])
        code, out = cli("verify", "--in-place", str(docs))
        check("verify --in-place is NOT VERIFIED, exit 4", code == 4 and "NOT VERIFIED" in out)
        check("index and coverage refuse --in-place: no persistent index",
              cli("index", "--in-place", str(docs))[0] == 2 and cli("coverage", "--in-place", str(docs))[0] == 2)
        check("--id-pattern without --in-place is a usage error",
              cli("show", str(dest), "AC-IN-001", "--id-pattern", "AC-[0-9]+")[0] == 2)
        check("reading in place writes nothing", sorted(rel_files(docs.parent.parent)) == before)

        (docs / "extra.md").write_text("**DR-002 — Delivery.** Retries are unbounded.\n", encoding="utf-8")
        code, out = cli("show", "--in-place", str(docs), "DR-002")
        check("two definitions of one ID are reported as ambiguous",
              "AMBIGUOUS: DR-002 is defined in 2 places" in out and "extra.md:1" in out)

    print("self-test PASS" if not failures else f"self-test FAIL ({len(failures)})")
    return 2 if failures else 0


# --- command line ----------------------------------------------------------------------


def main(argv: list[str]) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Stage an external specification and resolve its IDs.")
    parser.add_argument("--self-test", action="store_true", help="run built-in checks and exit")
    sub = parser.add_subparsers(dest="cmd")
    p = sub.add_parser("stage", help="copy a package byte for byte (create-only)")
    p.add_argument("src", type=Path)
    p.add_argument("source", type=Path, metavar="SOURCE_DIR")
    p.add_argument("--exclude", action="append", default=[], metavar="REL", help="leave this file out")
    p.add_argument("--allow", action="append", default=[], metavar="REL",
                   help="copy a file that needs a decision (script, archive, large, failing checksums)")
    p.add_argument("--dry-run", action="store_true")
    for name, text in (("verify", "is the package still what was imported"), ("index", "build index.json"),
                       ("outline", "headings with line numbers"), ("list", "list IDs"),
                       ("show", "print the source text of IDs"), ("coverage", "check slicing.json")):
        p = sub.add_parser(name, help=text)
        p.add_argument("source", type=Path, metavar="SOURCE_DIR")
        if name in ("verify", "outline", "list", "show"):
            p.add_argument("--in-place", action="store_true",
                           help="SOURCE_DIR is the documents themselves, read without an import; "
                                "nothing is written")
        if name in ("index", "outline", "list", "show"):
            p.add_argument("--id-pattern", help="regular expression for an unusual ID style")
        if name == "list":
            p.add_argument("--family", help="ID prefix, e.g. AC- or AC-L2-")
            p.add_argument("--parent", help="only criteria under this requirement")
            p.add_argument("--level", help="MUST, SHOULD, ...")
        if name == "show":
            p.add_argument("ids", nargs="+", metavar="ID", help="IDs or ranges: AC-L2-001..AC-L2-005")
            p.add_argument("--context", action="store_true",
                           help="also print the parent requirement and the records they refer to")
        if name == "coverage":
            p.add_argument("--root", type=Path, default=Path.cwd(),
                           help="directory the `spec` paths are relative to (default: current)")
    a = parser.parse_args(argv)
    if a.self_test:
        return self_test()
    try:
        in_place = getattr(a, "in_place", False)
        if not in_place and getattr(a, "id_pattern", None) and a.cmd != "index":
            raise Fail("--id-pattern goes with --in-place; an import keeps its pattern in index.json", 2)
        ix = Index.read_in_place(a.source, a.id_pattern) if in_place and a.cmd != "verify" else None
        match a.cmd:
            case "stage":
                return cmd_stage(a.src, a.source, a.exclude, a.allow, a.dry_run)
            case "verify":
                return verify_in_place(a.source) if in_place else cmd_verify(a.source)
            case "index":
                return cmd_index(a.source, a.id_pattern)
            case "outline":
                return cmd_outline(a.source, ix)
            case "list":
                return cmd_list(a.source, a.family, a.parent, a.level, ix)
            case "show":
                return cmd_show(a.source, a.ids, a.context, ix)
            case "coverage":
                return cmd_coverage(a.source, a.root)
    except Fail as e:
        print(f"error: {e}", file=sys.stderr)
        return e.code
    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
