"""Python scenarios of references/python-environments.md and reports-and-parsers.md.

    python3 python_cases.py BLOCKS_DIR WORK_DIR

Runs with the interpreter under test, standard library only, in WORK_DIR (a throwaway directory).
Creates venvs there with `-m venv` and never touches anything outside. Prints PASS/FAIL/NOT RUN lines;
exit 0 all passed, 1 a failure, 2 a case did not run (2 wins over 1).
"""

import json
import os
import shutil
import subprocess
import sys
import venv
from collections.abc import Callable
from pathlib import Path

TAG = f"python-{sys.version.split()[0]}"
results: list[str] = []


def record(state: str, name: str, detail: str = "") -> None:
    results.append(state)
    print(f"{state} {TAG} {name}" + (f": {detail}" if detail and state != "PASS" else ""))


def check(name: str, condition: bool, detail: str = "") -> None:
    record("PASS" if condition else "FAIL", name, detail)


def unprivileged(name: str) -> bool:
    if os.geteuid() == 0:
        record("NOT RUN", name, "running as root, which reads through permission bits")
        return False
    return True


def make_venv(path: Path, with_pip: bool = False) -> Path:
    venv.EnvBuilder(with_pip=with_pip, symlinks=True).create(path)
    return path


def run(argv: list[str], env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(argv, capture_output=True, text=True, timeout=300, check=False, env=env)


def remove_interpreters(path: Path) -> None:
    for name in os.listdir(path / "bin"):
        if name.startswith("python"):
            (path / "bin" / name).unlink()


def main(blocks: Path, work: Path) -> int:
    sys.path.insert(0, str(blocks))
    import env_report  # extracted from the references at test time
    import venv_guard as vg

    work.mkdir(parents=True, exist_ok=True)
    os.chdir(work)
    current = sys.version_info[:2]
    policy = vg.ReusePolicy(python=(current[0], current[1]))
    env = dict(os.environ)
    env.pop("PYTHON", None)

    # --- pathlib and os on a path the user may not look at ------------------------------------
    if unprivileged("pathlib table"):
        locked = work / "locked"
        (locked / "env").mkdir(parents=True)
        (locked / "env" / "pyvenv.cfg").write_text("home = /usr/bin\n")
        locked.chmod(0)
        target = locked / "env" / "pyvenv.cfg"

        def outcome(call: Callable[[], object]) -> str:
            try:
                return repr(call())
            except OSError as exc:
                return type(exc).__name__

        try:
            said = {outcome(target.is_file), outcome(target.exists), outcome(target.is_symlink)}
            expected = "False" if current >= (3, 14) else "PermissionError"
            check(f"pathlib predicates give {expected} for an unsearchable parent",
                  said == {expected}, str(said))
            check("os.lstat raises PermissionError there",
                  outcome(lambda: os.lstat(target)) == "PermissionError")
            check("os.path.isfile returns False there",
                  outcome(lambda: os.path.isfile(target)) == "False")
        finally:
            locked.chmod(0o755)

    # --- strict reading of pyvenv.cfg ----------------------------------------------------------
    def parse_error(data: bytes) -> bool:
        try:
            vg.parse_pyvenv_cfg(data)
        except (UnicodeDecodeError, ValueError):
            return True
        return False

    check("a key twice with the same value is refused", parse_error(b"home = /a\nhome = /a\n"))
    check("a key twice in another case is refused",
          parse_error(b"include-system-site-packages = false\nInclude-System-Site-Packages = TRUE\n"))
    check("a file that is not UTF-8 is refused", parse_error(b"home = /\xff\n"))
    check("a line without '=' is refused", parse_error(b"home /usr\n"))
    check("CRLF lines and keys in another case are read",
          vg.parse_pyvenv_cfg(b"Home = /usr/bin\r\nversion = 3.12\r\n")
          == {"home": "/usr/bin", "version": "3.12"})

    # --- what CPython itself does with a repeated key --------------------------------------------
    probe = make_venv(work / "probe")
    original = (probe / "pyvenv.cfg").read_text()
    kept = "".join(line + "\n" for line in original.splitlines()
                   if not line.lower().startswith("include-system-site-packages"))
    uses_system = ("import sys; print(any('site-packages' in p and not p.startswith(sys.prefix) "
                   "for p in sys.path))")
    for first, last, answer_wanted in (("false", "TRUE", "True"), ("true", "false", "False")):
        (probe / "pyvenv.cfg").write_text(
            kept + f"include-system-site-packages = {first}\nInclude-System-Site-Packages = {last}\n")
        answer = run([str(probe / "bin" / "python"), "-I", "-c", uses_system]).stdout.strip()
        check(f"site takes the last include-system-site-packages ({first} then {last})",
              answer == answer_wanted, answer)
    (probe / "pyvenv.cfg").write_text(original)

    # --- classify ----------------------------------------------------------------------------------
    def kind(path: Path) -> str:
        return vg.classify(path).kind.name

    check("a missing directory is ABSENT", kind(work / "missing") == "ABSENT")
    (work / "empty").mkdir()
    check("an empty directory is EMPTY", kind(work / "empty") == "EMPTY")
    good = make_venv(work / "good")
    check("a fresh venv is RECOGNISED", kind(good) == "RECOGNISED", vg.classify(good).reason)
    (work / "foreign").mkdir()
    (work / "foreign" / "notes.txt").write_text("keep me\n")
    check("a directory without pyvenv.cfg is FOREIGN", kind(work / "foreign") == "FOREIGN")
    (work / "file").write_text("x")
    check("a file is FOREIGN", kind(work / "file") == "FOREIGN")
    (work / "link").symlink_to(good)
    check("a link to a venv is FOREIGN", kind(work / "link") == "FOREIGN")

    def variant(name: str, change: Callable[[Path], object]) -> Path:
        path = make_venv(work / name)
        change(path)
        return path

    def append_home(path: Path) -> None:
        cfg = path / "pyvenv.cfg"
        cfg.write_text(cfg.read_text() + "home = /usr/bin\n")

    def link_cfg(path: Path) -> None:
        (path / "real.cfg").write_text((path / "pyvenv.cfg").read_text())
        (path / "pyvenv.cfg").unlink()
        (path / "pyvenv.cfg").symlink_to(path / "real.cfg")

    dup = variant("dup", append_home)
    check("a venv whose pyvenv.cfg repeats a key is FOREIGN", kind(dup) == "FOREIGN",
          vg.classify(dup).reason)
    second = variant("second", lambda p: (p / "bin" / "pyvenv.cfg").write_text("home = /usr/bin\n"))
    check("a second pyvenv.cfg in bin/ is FOREIGN", kind(second) == "FOREIGN")
    dangling = variant("dangling", lambda p: (p / "bin" / "pyvenv.cfg").symlink_to(p / "nowhere"))
    check("a broken link bin/pyvenv.cfg is FOREIGN", kind(dangling) == "FOREIGN")
    check("a pyvenv.cfg that is a link is FOREIGN", kind(variant("cfglink", link_cfg)) == "FOREIGN")
    relative = variant("relative", lambda p: (p / "pyvenv.cfg").write_text(
        "home = usr/bin\ninclude-system-site-packages = false\n"))
    check("a relative home is FOREIGN", kind(relative) == "FOREIGN")
    if unprivileged("a bin/ the user cannot search is UNCHECKABLE"):
        closed = make_venv(work / "closed")
        (closed / "bin").chmod(0)
        try:
            check("a bin/ the user cannot search is UNCHECKABLE", kind(closed) == "UNCHECKABLE",
                  vg.classify(closed).reason)
        finally:
            (closed / "bin").chmod(0o755)

    # --- fitness and the decision --------------------------------------------------------------------
    def config_of(path: Path) -> dict[str, str]:
        found = vg.classify(path)
        if found.config is None:
            check(f"{path.name} is recognised before its fitness is checked", False, found.reason)
            return {}
        return found.config

    def problems_under(path: Path, rule: "vg.ReusePolicy") -> list[str]:
        config = config_of(path)
        return vg.reuse_problems(path, config, rule) if config else ["not recognised"]

    check("a fresh venv is fit under the current version", problems_under(good, policy) == [])
    other_version = vg.ReusePolicy(python=(current[0], current[1] + 1))
    check("another X.Y is a reason not to reuse",
          any("needs" in p for p in problems_under(good, other_version)))
    with_system = vg.ReusePolicy(python=policy.python, system_site_packages=True)
    check("system site packages against the policy is a reason",
          any("policy" in p for p in problems_under(good, with_system)))
    needs_pip = vg.ReusePolicy(python=policy.python, needs_pip=True)
    check("a venv without pip fails a policy that needs pip",
          any("pip" in p for p in problems_under(good, needs_pip)))
    with_pip = make_venv(work / "withpip", with_pip=True)
    check("a venv with pip passes a policy that needs pip", problems_under(with_pip, needs_pip) == [])

    broken = make_venv(work / "broken")
    remove_interpreters(broken)
    cases = {
        "absent": (vg.classify(work / "missing"), []),
        "empty": (vg.classify(work / "empty"), []),
        "fit": (vg.classify(good), []),
        "broken": (vg.classify(broken), problems_under(broken, policy)),
        "foreign": (vg.classify(work / "foreign"), []),
        "ambiguous": (vg.classify(dup), []),
    }
    actions = {
        "absent": ("CREATE", "CREATE"), "empty": ("CREATE", "CREATE"), "fit": ("REUSE", "RECREATE"),
        "broken": ("REFUSE", "RECREATE"), "foreign": ("REFUSE", "REFUSE"),
        "ambiguous": ("REFUSE", "REFUSE"),
    }
    for label, (found, problems) in cases.items():
        got = (vg.decide(found, problems, recreate=False)[0].name,
               vg.decide(found, problems, recreate=True)[0].name)
        normal, explicit = actions[label]
        check(f"decision for a {label} target: normal {normal}, explicit {explicit}",
              got == actions[label], str(got))

    def provision(target: Path, recreate: bool) -> str:
        """A provisioning flow that acts on the decision, as a script would."""
        found = vg.classify(target)
        problems = vg.reuse_problems(target, found.config, policy) if found.config else []
        action, _ = vg.decide(found, problems, recreate)
        if action is vg.Action.RECREATE:
            shutil.rmtree(target)
        if action in (vg.Action.CREATE, vg.Action.RECREATE):
            make_venv(target)
        return action.name

    before = (dup / "pyvenv.cfg").read_bytes()
    for recreate in (False, True):
        provision(work / "foreign", recreate)
        provision(dup, recreate)
    check("both modes leave a foreign directory's file and an ambiguous configuration unchanged",
          (work / "foreign" / "notes.txt").read_text() == "keep me\n"
          and (dup / "pyvenv.cfg").read_bytes() == before)
    check("an explicit recreation repairs a recognised broken venv",
          provision(broken, True) == "RECREATE" and problems_under(broken, policy) == [])

    inside_code = (f"import sys; sys.path.insert(0, {str(blocks)!r}); import venv_guard; "
                   f"from pathlib import Path; print(venv_guard.running_inside(Path({str(good)!r})))")
    inside = run([str(good / "bin" / "python"), "-I", "-c", inside_code]).stdout.strip()
    check("running_inside() is True in the target's own interpreter and False here",
          inside == "True" and not vg.running_inside(good), inside)

    # --- choose_python.sh ------------------------------------------------------------------------------
    chooser = str(blocks / "choose_python.sh")
    log = work / "wrapper.log"
    wrapped = make_venv(work / "wrapped")
    wrapper = wrapped / "bin" / "python"
    wrapper.unlink()
    wrapper.write_text(f"#!/bin/sh\necho called >> {log}\nexec {sys.executable} \"$@\"\n")
    wrapper.chmod(0o755)

    def choose(**extra: str) -> subprocess.CompletedProcess[str]:
        return run(["bash", chooser, str(wrapped)], env={**env, **extra})

    via_python = choose(PYTHON=str(wrapper))
    via_path = choose(PATH=f"{wrapped / 'bin'}:{env['PATH']}", PYTHON="python")
    outside = choose(PYTHON=sys.executable)
    check("the target's interpreter given through PYTHON is refused (exit 1)",
          via_python.returncode == 1, via_python.stderr)
    check("the target's interpreter found on PATH is refused (exit 1)",
          via_path.returncode == 1, via_path.stderr)
    check("an outside interpreter is accepted and printed",
          outside.returncode == 0 and outside.stdout.strip() != "", outside.stderr)
    check("the chooser never ran the candidate (the wrapper's log is empty)", not log.exists())
    if unprivileged("a target bin/ that cannot be resolved gives exit 2"):
        (wrapped / "bin").chmod(0)
        try:
            closed_run = choose(PYTHON=sys.executable)
            check("a target bin/ that cannot be resolved gives exit 2", closed_run.returncode == 2,
                  closed_run.stderr)
        finally:
            (wrapped / "bin").chmod(0o755)

    # --- -I and -B --------------------------------------------------------------------------------------
    mods = work / "mods"
    mods.mkdir()
    (mods / "probe_module.py").write_text("X = 1\n")
    (work / "probe_module.py").write_text("X = 2\n")
    with_path = {**env, "PYTHONPATH": str(mods)}
    isolated = run([sys.executable, "-I", "-c", "import probe_module"], env=with_path)
    check("-I ignores PYTHONPATH and the current directory",
          isolated.returncode != 0 and "ModuleNotFoundError" in isolated.stderr)
    (work / "probe_module.py").unlink()
    run([sys.executable, "-c", "import probe_module"], env=with_path)
    cache = mods / "__pycache__"
    written = len(list(cache.glob("*.pyc"))) if cache.exists() else 0
    shutil.rmtree(cache, ignore_errors=True)
    run([sys.executable, "-B", "-c", "import probe_module"], env=with_path)
    check("an import writes a .pyc without -B and none with it", written == 1 and not cache.exists())

    # --- the report ----------------------------------------------------------------------------------------
    def state(path: Path) -> str:
        return str(env_report.report(path, policy)["state"])

    check("report: a missing directory is ABSENT", state(work / "missing") == "ABSENT")
    valid = env_report.report(good, policy)
    check("report: a fresh venv is VALID with an inventory (the success path)",
          valid["state"] == "VALID" and isinstance(valid.get("packages"), list), json.dumps(valid))
    check("report: a directory without pyvenv.cfg is INVALID", state(work / "foreign") == "INVALID")
    gone = make_venv(work / "gone")
    remove_interpreters(gone)
    check("report: a venv whose interpreter was removed is INVALID", state(gone) == "INVALID")
    if unprivileged("report: a venv behind an unsearchable directory is UNKNOWN"):
        shelter = work / "shelter"
        make_venv(shelter / "env")
        shelter.chmod(0)
        try:
            check("report: a venv behind an unsearchable directory is UNKNOWN",
                  state(shelter / "env") == "UNKNOWN")
        finally:
            shelter.chmod(0o755)

    def child_error(code: str, exit_code: int = 0) -> bool:
        script = f"import sys; sys.stdout.buffer.write({code}); sys.exit({exit_code})"
        try:
            env_report.read_child_json([sys.executable, "-I", "-c", script], {"packages": list})
        except ValueError:
            return True
        return False

    check("a child that exits 0 with text that is not JSON is an error", child_error("b'not json'"))
    check("a child that exits 0 with a JSON list is an error", child_error("b'[1, 2]'"))
    check("a child that exits 0 without the field is an error", child_error("b'{\"other\": 1}'"))
    check("a child whose output is not UTF-8 is an error", child_error("b'\\xff'"))
    check("a child that exits 3 is an error", child_error("b'{\"packages\": []}'", 3))
    check("a child with a valid object is read", not child_error("b'{\"packages\": []}'"))

    if "NOT RUN" in results:
        return 2
    return 1 if "FAIL" in results else 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    sys.exit(main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()))
