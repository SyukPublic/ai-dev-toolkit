# Python virtual environments in scripts

How a provisioning script creates, reuses or recreates a venv without deleting what it did not
create. Measured with CPython 3.12.16, 3.13.18, 3.14.11 and 3.15.3 on Linux, as an unprivileged
user. Blocks that start with `# file:` are run by `tests/run.sh` on each of these versions.

## Contents

- [Choose the interpreter before running any Python](#choose-the-interpreter-before-running-any-python)
- [Three decisions](#three-decisions)
- [Recognising a venv](#recognising-a-venv)
- [Fit for reuse: the project's criteria](#fit-for-reuse-the-projects-criteria)
- [What to do](#what-to-do)
- [Metadata checks and Python versions](#metadata-checks-and-python-versions)
- [-I and -B](#-i-and--b)
- [Agents and sandboxes](#agents-and-sandboxes)

## Choose the interpreter before running any Python

A developer may start the script with the target `.venv` activated. Then even asking that Python for
its version runs the interpreter the script is about to judge, and perhaps remove. A broken
environment cannot run the check that would repair it. So the shell wrapper chooses the interpreter
first and refuses the target's own:

```bash
# file: choose_python.sh
# choose_python.sh <target-venv-dir>: print the interpreter to run the provisioning script with.
# Exit 1: the candidate is the target venv's own interpreter. Exit 2: it cannot be decided.
set -euo pipefail
target=$1
candidate=${PYTHON:-}
if [[ -z $candidate ]]; then
    candidate=$(command -v python3) || { echo "no python3 on PATH and no PYTHON given" >&2; exit 2; }
elif [[ $candidate != */* ]]; then
    candidate=$(command -v -- "$candidate") || { echo "$PYTHON is not on PATH" >&2; exit 2; }
fi
# Resolve the directory physically and keep the file name: resolving the file itself follows the
# venv's link to the base interpreter and hides where it was started from.
dir=$(cd -P -- "$(dirname -- "$candidate")" && pwd) || { echo "cannot resolve $candidate" >&2; exit 2; }
if [[ -e $target/bin ]]; then
    target_bin=$(cd -P -- "$target/bin" && pwd) || { echo "cannot resolve $target/bin" >&2; exit 2; }
    if [[ $dir == "$target_bin" ]]; then
        echo "refusing $candidate: it is the interpreter of $target itself" >&2
        exit 1
    fi
fi
printf '%s/%s\n' "$dir" "$(basename -- "$candidate")"
```

- In a venv, `bin/python` is a link to the base interpreter: `os.path.realpath(sys.executable)` gave
  the base installation's path, outside the venv. That is why the directory is resolved, not the file.
- An interpreter outside the venv that is itself a link to the venv's interpreter is not detected.
  Accept that limit, or add `sys.prefix` to the checks the script makes once it runs
  (`running_inside()` below).
- On Linux the interpreter of a venv survived `python -m venv --clear` of its own venv (exit 0, and
  it ran afterwards). The rule is not about a crash: it is about judging an environment with the
  environment under judgement.

## Three decisions

1. **Is the directory a venv this script recognises?** A rule about the directory's form, checked
   without running anything in it.
2. **Is it fit for reuse?** The project's criteria, checked by running its interpreter.
3. **May the script clear or recreate it?** Only what step 1 recognised, and only in the mode the
   user chose.

A recognised venv that is broken may be recreated when the user asked for that. Anything the script
does not recognise, cannot check or finds ambiguous is left alone in every mode: a foreign directory,
a link where a directory or file is expected, a configuration that two readers could read
differently, or a check that failed.

## Recognising a venv

PEP 405 defines the venv by a `pyvenv.cfg` next to it holding `home`. Which further keys a project
requires is its own decision; the rules below are an example of strict recognition, not a definition
of every valid venv. `pyvenv.cfg` files written by tools also hold `version`, `executable`, `command`,
`prompt` or a tool's own keys, and these rules leave them alone.

- The target is a real directory, not a link.
- The root `pyvenv.cfg` is a regular file, not a link, valid UTF-8, `key = value` lines.
- Keys are compared without case and outer whitespace, and none appears twice, even with the same
  value. CPython's `site` module reads `include-system-site-packages` without case and takes the last
  occurrence (3.12 to 3.15: `false` then `TRUE` gave system site packages; `true` then `false` did
  not). A reader that took the first would disagree with the interpreter.
- `home` is an absolute path; `include-system-site-packages` is `true` or `false`.
- No second `pyvenv.cfg` in `bin/`. The interpreter looks next to itself too, so a second file makes
  the directory ambiguous. It is checked with `os.lstat()`: any entry there, a broken link included,
  blocks clearing, and only `FileNotFoundError` proves there is none.

```python
# file: venv_guard.py
"""Decide what a provisioning script may do with the directory meant for a venv.

The recognition rules are an example of strict rules; a project states its own. Nothing here deletes
or creates anything.
"""

import enum
import json
import os
import stat
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path


class Kind(enum.Enum):
    ABSENT = "absent"
    EMPTY = "empty"
    RECOGNISED = "recognised"
    FOREIGN = "foreign"
    UNCHECKABLE = "uncheckable"


class Action(enum.Enum):
    CREATE = "create"
    REUSE = "reuse"
    RECREATE = "recreate"
    REFUSE = "refuse"


@dataclass(frozen=True)
class Finding:
    kind: Kind
    reason: str
    config: dict[str, str] | None = None


@dataclass(frozen=True)
class ReusePolicy:
    """The project's criteria for reusing a venv: which ones apply is the project's decision."""

    python: tuple[int, int]
    system_site_packages: bool = False
    needs_pip: bool = False


def parse_pyvenv_cfg(data: bytes) -> dict[str, str]:
    """Read pyvenv.cfg strictly: UTF-8, key = value, keys without case, no key twice."""
    values: dict[str, str] = {}
    for number, line in enumerate(data.decode("utf-8").split("\n"), start=1):
        if not line.strip():
            continue
        key, separator, value = line.partition("=")
        if not separator:
            raise ValueError(f"line {number} has no '='")
        key = key.strip().lower()
        if key in values:
            raise ValueError(f"line {number}: {key!r} appears twice")
        values[key] = value.strip()
    return values


def _entry_mode(path: Path) -> int | None:
    """The st_mode of path itself (links not followed), None if it does not exist.

    Only FileNotFoundError proves absence; any other error propagates.
    """
    try:
        return os.lstat(path).st_mode
    except FileNotFoundError:
        return None


def classify(target: Path) -> Finding:
    try:
        mode = _entry_mode(target)
        if mode is None:
            return Finding(Kind.ABSENT, "does not exist")
        if stat.S_ISLNK(mode):
            return Finding(Kind.FOREIGN, "is a symbolic link")
        if not stat.S_ISDIR(mode):
            return Finding(Kind.FOREIGN, "is not a directory")
        if not os.listdir(target):
            return Finding(Kind.EMPTY, "is an empty directory")
        config_mode = _entry_mode(target / "pyvenv.cfg")
        if config_mode is None:
            return Finding(Kind.FOREIGN, "has no pyvenv.cfg")
        if not stat.S_ISREG(config_mode):
            return Finding(Kind.FOREIGN, "pyvenv.cfg is not a regular file")
        if _entry_mode(target / "bin" / "pyvenv.cfg") is not None:
            return Finding(Kind.FOREIGN, "bin/pyvenv.cfg exists as well: two configurations")
        data = (target / "pyvenv.cfg").read_bytes()
    except OSError as exc:
        return Finding(Kind.UNCHECKABLE, f"cannot be checked: {exc}")
    try:
        config = parse_pyvenv_cfg(data)
    except (UnicodeDecodeError, ValueError) as exc:
        return Finding(Kind.FOREIGN, f"pyvenv.cfg: {exc}")
    home = config.get("home", "")
    if not os.path.isabs(home):
        return Finding(Kind.FOREIGN, "pyvenv.cfg has no absolute home")
    if config.get("include-system-site-packages", "").lower() not in ("true", "false"):
        return Finding(Kind.FOREIGN, "include-system-site-packages is not true or false")
    return Finding(Kind.RECOGNISED, "a venv by these rules", config)


_PROBE = (
    "import json, sys; print(json.dumps({'prefix': sys.prefix, 'base_prefix': sys.base_prefix, "
    "'version': list(sys.version_info[:2])}))"
)


def reuse_problems(target: Path, config: dict[str, str], policy: ReusePolicy) -> list[str]:
    """Why a recognised venv is not fit for reuse under the project's policy; empty if it is."""
    problems = []
    if (config["include-system-site-packages"].lower() == "true") != policy.system_site_packages:
        problems.append("include-system-site-packages differs from the project's policy")
    interpreter = target / "bin" / "python"
    try:
        done = subprocess.run(
            [str(interpreter), "-I", "-B", "-c", _PROBE],
            capture_output=True, text=True, timeout=60, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return [*problems, f"its interpreter does not run: {exc}"]
    if done.returncode != 0:
        return [*problems, f"its interpreter failed: {done.stderr.strip()[-200:]}"]
    try:
        facts = json.loads(done.stdout)
        prefix, base, version = facts["prefix"], facts["base_prefix"], tuple(facts["version"])
    except (ValueError, KeyError, TypeError) as exc:
        return [*problems, f"its interpreter answered something else: {exc}"]
    if os.path.realpath(prefix) != os.path.realpath(target):
        problems.append(f"sys.prefix is {prefix}, not this directory")
    if prefix == base:
        problems.append("sys.prefix equals sys.base_prefix: not running as a venv")
    if version != policy.python:
        need = f"{policy.python[0]}.{policy.python[1]}"
        problems.append(f"Python {version[0]}.{version[1]}, the project needs {need}")
    if policy.needs_pip:
        pip = subprocess.run(
            [str(interpreter), "-I", "-B", "-m", "pip", "--version"],
            capture_output=True, text=True, timeout=120, check=False,
        )
        if pip.returncode != 0:
            problems.append("pip does not run in it")
    return problems


def decide(finding: Finding, problems: list[str], recreate: bool) -> tuple[Action, str]:
    """The action for a normal run (recreate=False) or an explicit recreation (recreate=True)."""
    if finding.kind in (Kind.ABSENT, Kind.EMPTY):
        return Action.CREATE, f"the target {finding.reason}: nothing to clear"
    if finding.kind in (Kind.FOREIGN, Kind.UNCHECKABLE):
        return Action.REFUSE, f"the target {finding.reason}: left alone in every mode"
    if recreate:
        return Action.RECREATE, "recognised venv, recreation requested"
    if problems:
        return Action.REFUSE, "recognised venv that is not fit for reuse: " + "; ".join(problems)
    return Action.REUSE, "recognised venv, fit for reuse"


def running_inside(target: Path) -> bool:
    """True if this interpreter belongs to the target venv: a last check once the script runs."""
    return os.path.realpath(sys.prefix) == os.path.realpath(target)
```

## Fit for reuse: the project's criteria

`reuse_problems()` checks what a project typically needs, and `ReusePolicy` says which of it applies:
the interpreter runs and reports this directory as `sys.prefix`, `sys.prefix` differs from
`sys.base_prefix`, the `X.Y` version is the project's, system site packages are as the project wants
them, and pip runs if the project installs with it. Whether a venv must exclude system site packages
or contain pip is the project's policy (a `uv venv` has no pip unless `--seed` is given), not a
property of every valid venv. When the old interpreter is gone, the recognised venv is not fit for
reuse, and an explicit recreation does not need it to run.

## What to do

| What the target is | Normal run | Explicit recreation |
| --- | --- | --- |
| Absent, or an empty directory | Create; nothing to clear | Create; nothing to clear |
| Recognised and fit for reuse | Reuse | Recreate |
| Recognised but not fit (wrong version, broken interpreter, policy mismatch) | Refuse, with the reasons | Recreate |
| Foreign, a link, two configurations, a configuration that does not parse, or a check that failed | Refuse | Refuse |

- A recreated venv is a clean one. Reuse can keep extra packages installed by hand: to check that an
  environment holds exactly a lock, install it into a new venv (locks-and-wheels.md).
- The script clears only the directory it recognised, after recognising it in the same run. A
  `pyvenv.cfg` proves that a venv was made there, not that every file in the directory belongs to it.

## Metadata checks and Python versions

`pathlib` changed how it reports a path it may not look at. With a directory on the way that the
user cannot search:

| Call | 3.12, 3.13 | 3.14, 3.15 |
| --- | --- | --- |
| `Path.is_file()`, `Path.exists()`, `Path.is_symlink()` | raise `PermissionError` | return `False` |
| `os.lstat()` | raises `PermissionError` | raises `PermissionError` |
| `os.path.isfile()` | returns `False` | returns `False` |

A `False` from a predicate does not say whether the path is absent or could not be checked, and on
3.14 that also holds for `pathlib`. When the reason matters (and before anything is removed, it does),
call `os.lstat()` and handle the exceptions: `FileNotFoundError` means absent, any other `OSError`
means the check could not be made.

## -I and -B

- `-I` (isolated mode) ignores `PYTHON*` environment variables and the user's site-packages, and
  puts neither the current directory nor the script's directory on `sys.path`. Measured: with
  `PYTHONPATH` set and a module of that name in the current directory, `-I` found neither. It does not
  limit what the code may read or write.
- `-B` stops writing `.pyc` files when modules are imported. Measured: an import without it left one
  file in the module's `__pycache__`, with it none. It stops nothing else: pip, a build backend or the
  code itself still write files.
- Together they make a check that runs the venv's interpreter depend less on the caller's environment
  and leave fewer files behind. They are not a sandbox.

## Agents and sandboxes

An AI agent, a CI step or an editor that runs commands with the working directory inside a venv or a
cache can leave files there: a `__pycache__` next to an imported module, a tool's cache, or, reported
from a sandboxed agent, empty directories in `site-packages`. Run commands from the project root or
a temporary directory, and point caches outside the environments (`UV_CACHE_DIR`, `PIP_CACHE_DIR`).

Sources: PEP 405 (Python virtual environments); the documentation of `venv`, `site`, `pathlib`
(3.12 and 3.14) and the command line options `-I` and `-B`; the measurements above.
