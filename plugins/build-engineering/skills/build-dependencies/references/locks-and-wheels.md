# Python lock files and wheels

What a lock file says and what it does not, how to check that its wheels exist for another
interpreter or platform, and how to show that an environment holds exactly the lock. Principles first;
the commands are pip 26.3.1 and uv 0.14.0, measured offline on synthetic wheels (`--no-index` and
`--find-links` for pip, `--offline` for uv). The project's tool (uv, pip-tools, Poetry, PDM) and its
lock format come first; the principles hold for each.

## Contents

- [Seven properties, seven checks](#seven-properties-seven-checks)
- [Generating a lock](#generating-a-lock)
- [The format does not say what was resolved](#the-format-does-not-say-what-was-resolved)
- [Wheels for another interpreter](#wheels-for-another-interpreter)
- [Hashes, a clean install, consistency](#hashes-a-clean-install-consistency)
- [Updating a lock](#updating-a-lock)

## Seven properties, seven checks

| Property | What shows it | What does not |
| --- | --- | --- |
| The lock's format, and what its generator could do | The syntax (a requirements file with hashes, `pylock.toml` of PEP 751, a tool's own lock); the generator, its version and the options it ran with | The name; the format alone: two `pylock.toml` files can come from a universal and a platform-specific resolution |
| Universal or platform-specific resolution | The generation command (`uv pip compile --universal`; `pip lock` resolves for the current interpreter and platform only) | Markers in the file, which a platform-specific lock may also contain |
| Wheels for the target interpreter, with their hashes in the lock | A download for the target's tags of exactly the records that apply to it, with `--require-hashes` | A universal resolution, which requires neither a wheel nor its hash for every interpreter |
| The bytes are the locked ones | `--require-hashes` on install or download | A version pin |
| A clean install: the environment holds exactly the lock | An install into a new, empty environment, or a sync that removes extras | Reusing an environment, which keeps what was installed by hand |
| The installed packages are consistent | `pip check`: every installed package's requirements are met | Anything about extras: it passed with a package the lock does not list |
| The set works on the target | Running it there: tests, an import, the program | Everything above |

## Generating a lock

```bash
# fragment: measured with uv 0.14.0, offline, synthetic wheels in ./wheels
uv pip compile --offline --no-index --find-links wheels --universal --generate-hashes \
    -p 3.12 requirements.in -o requirements.lock
```

Record, next to the lock: the generator and its version (`uv 0.14.0`), the command line, the input
file, and the lowest Python (`-p 3.12` here). Without them nobody can regenerate the same file or say
what it promises. The version given with `-p` is the lowest the universal resolution covers: the same
command with `-p 3.13` left out the package needed only below 3.13.

How many hashes a record carries is the generator's choice. From a local `--find-links` directory,
this requirements-format lock held one hash per record: for the compiled package, only the hash of its
CPython 3.12 wheel, the interpreter given with `-p`, although a 3.13 wheel sat beside it. The
`pylock.toml` written by the same version from the same input listed both wheels. Against a package
index this was not measured.

`pip lock` (pip 26.3.1) writes `pylock.toml`, prints "pip lock is currently an experimental command"
and resolves for the interpreter and platform it runs on: measured on CPython 3.12 for Linux, its
file held the package needed only on Python below 3.13 and left out the one needed only on Windows,
with no marker for either. It also warned that `pip.pylock.toml` is not a valid lock file name: PEP 751
names are `pylock.toml` or `pylock.<name>.toml`, and uv 0.14.0 refused to write any other name.

## The format does not say what was resolved

From the same input, with a package needed below Python 3.13 and one needed only on Windows:

| Command (uv 0.14.0) | Records | Markers |
| --- | --- | --- |
| `uv pip compile --universal ... -o pylock.universal.toml` | five, the Windows-only package included | both |
| `uv pip compile -p 3.12 ... -o pylock.linux312.toml` | four, the Windows-only package left out | one (`python_full_version < '3.13'`) |

Both files start with the same header (`lock-version = "1.0"`, `created-by = "uv"`,
`requires-python = ">=3.12"`). Nothing in the format, the name or the presence of markers tells them
apart; the generation command does.

## Wheels for another interpreter

A universal lock does not promise that each record has a wheel for each interpreter it allows. The
universal lock above lists a compiled package without a marker, although its wheels exist only for
CPython 3.12 and 3.13: resolving the same input for 3.14 failed ("we only found wheels for `fastext`
... with the following Python ABI tags: `cp312`, `cp313`").

To check a target without its machine:

1. **Evaluate the markers for the target**, not for the interpreter you run. Fed the universal lock
   as is, `pip download --python-version 3.14 ...` on CPython 3.12 downloaded the package marked
   `python_full_version < '3.13'`: pip evaluated that marker for the running interpreter. Select the
   records yourself.
2. **Keep the hash of each selected record**, and download with `--require-hashes`.
3. **Download for the target's tags only**: `--only-binary=:all:` (no source build stands in for a
   missing wheel), `--python-version`, `--implementation`, `--abi`, `--platform`, `--no-deps` (the
   lock already lists every record).

```python
# file: lock_for_target.py
"""Select the records of a hash-checking requirements lock that apply to a target environment.

    python lock_for_target.py LOCK TARGET_ENV_JSON OUT

TARGET_ENV_JSON holds the marker variables of the target (see target_environment.py). The output
keeps each selected record with its hashes. Needs the `packaging` library, which pip also uses.
"""

import json
import sys
from pathlib import Path

from packaging.markers import Marker


def records(text: str) -> list[str]:
    """Join continuation lines; drop comments and blank lines."""
    joined, current = [], ""
    for raw in text.splitlines():
        hashed = raw.lstrip().startswith("--hash")
        line = raw.rstrip() if hashed else raw.split("#", 1)[0].rstrip()
        if not line.strip():
            continue
        if line.endswith("\\"):
            current += line[:-1] + " "
            continue
        joined.append((current + line).strip())
        current = ""
    if current.strip():
        raise ValueError("the lock ends inside a continued line")
    return joined


def select(lock_text: str, environment: dict[str, str]) -> list[str]:
    selected = []
    for record in records(lock_text):
        requirement, _, rest = record.partition(" --hash")
        hashes = ("--hash" + rest) if rest else ""
        if not hashes:
            raise ValueError(f"no hash for {requirement!r}")
        spec, _, marker = requirement.partition(";")
        if marker.strip() and not Marker(marker.strip()).evaluate(environment):
            continue
        selected.append(f"{spec.strip()} {hashes}")
    return selected


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    environment = json.loads(Path(argv[2]).read_text(encoding="utf-8"))
    if not isinstance(environment, dict) or not all(
        isinstance(value, str) for value in environment.values()
    ):
        print("the target environment must be a JSON object of strings", file=sys.stderr)
        return 2
    lines = select(Path(argv[1]).read_text(encoding="utf-8"), environment)
    Path(argv[3]).write_text("".join(line + "\n" for line in lines), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
```

When the target interpreter is at hand, ask it for its marker variables instead of writing them by
hand; the script uses the standard library only:

```python
# file: target_environment.py
"""Print the PEP 508 marker variables of the interpreter that runs this script, as JSON."""

import json
import os
import platform
import sys


def environment() -> dict[str, str]:
    version = sys.implementation.version
    implementation_version = f"{version.major}.{version.minor}.{version.micro}"
    if version.releaselevel != "final":
        implementation_version += version.releaselevel[0] + str(version.serial)
    return {
        "implementation_name": sys.implementation.name,
        "implementation_version": implementation_version,
        "os_name": os.name,
        "platform_machine": platform.machine(),
        "platform_release": platform.release(),
        "platform_system": platform.system(),
        "platform_version": platform.version(),
        "python_full_version": platform.python_version(),
        "platform_python_implementation": platform.python_implementation(),
        "python_version": ".".join(platform.python_version_tuple()[:2]),
        "sys_platform": sys.platform,
    }


if __name__ == "__main__":
    print(json.dumps(environment(), indent=1))
```

Run it with the target's interpreter (`python3.14 -I target_environment.py > env-3.14.json`), select,
then download:

```bash
# fragment
python lock_for_target.py requirements.lock env-3.14.json selected-3.14.txt
python -m pip download --no-index --find-links wheels --only-binary=:all: --no-deps \
    --python-version 3.14 --implementation cp --abi cp314 --platform manylinux_2_17_x86_64 \
    --require-hashes -r selected-3.14.txt -d wheels-3.14
```

The tests run this for three targets, each with the package needed below 3.13 selected or left out
by its marker:

| Target | Result |
| --- | --- |
| CPython 3.12 | every selected wheel found, every hash matched |
| CPython 3.13 | the compiled package's `cp313` wheel exists, but the lock holds only the hash of the `cp312` one: the download refused it ("THESE PACKAGES DO NOT MATCH THE HASHES") |
| CPython 3.14 | no `cp314` wheel: the download failed and named the package |

The 3.13 row is the reason for the check: a wheel that exists is not enough, the lock must also hold
its hash. A download proves that the files exist and match their hashes; installing and running them
on the target proves that they work there.

## Hashes, a clean install, consistency

- **Hashes.** `pip install --require-hashes -r requirements.lock` refused a wheel whose content had
  changed ("THESE PACKAGES DO NOT MATCH THE HASHES FROM THE REQUIREMENTS FILE"). Every record needs a
  hash once one has; pip then also refuses an unpinned or unhashed dependency.
- **A clean install.** Install the lock into a new, empty venv, or let a tool remove what the lock
  does not list (`uv pip sync --offline ... requirements.lock` left exactly the locked packages).
  Reusing an environment keeps what was installed there by hand.
- **`pip check` is about consistency.** It passed with an extra package installed beside the lock
  ("No broken requirements found."): it shows that the installed packages' requirements are met, not
  that the environment holds the lock and nothing else. Compare the installed set with the lock's
  selected records to show that.

## Updating a lock

Change the input (`requirements.in` or `pyproject.toml`), regenerate with the recorded generator and
options, and review the difference record by record: a changed version, a new transitive dependency, a
new marker. When one dependency is raised, look at the exact constraints that held it back, which may
now be stale. A lock regenerated by another tool or another version of the same tool can differ in
form and content for the same input.

Sources: PEP 508 (dependency specifiers, environment markers), PEP 751 (`pylock.toml`), PEP 425
(compatibility tags); the documentation of `pip install` (hash-checking mode), `pip download`, `pip
lock` and `uv pip compile`; the measurements above.
