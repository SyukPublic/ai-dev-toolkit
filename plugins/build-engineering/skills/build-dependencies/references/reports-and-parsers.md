# Environment reports and tools that read the same input

A report on the build environment is evidence only if it says what it could not establish, and two
tools that read one input are safe only if they read it the same way. Measured on Ubuntu 24.04 with
bash 5.2, CPython 3.12 to 3.15, pkg-config 1.8.1 and CMake 3.28.3 and 4.5.1. Blocks that start with
`# file:` are run by `tests/run.sh`.

## Contents

- [Four states](#four-states)
- [A child's answer is checked even when it exits 0](#a-childs-answer-is-checked-even-when-it-exits-0)
- [A report of a venv](#a-report-of-a-venv)
- [What a manifest keeps apart](#what-a-manifest-keeps-apart)
- [Versions asked fresh](#versions-asked-fresh)
- [Two readers of one list](#two-readers-of-one-list)

## Four states

| State | Means | The report holds |
| --- | --- | --- |
| ABSENT | Absence is confirmed | No inventory |
| VALID | It exists and is fit for use | The inventory and the results of the checks that ran |
| INVALID | It exists, but it is incorrect, unusable, or its own report could not be read | The reason; no inventory |
| UNKNOWN | Whether it exists could not be established | The reason; no inventory |

INVALID and UNKNOWN stay apart: "it is there and broken" and "it could not be looked at" call for
different actions. A failure in one optional component is that component's state, not a failure of the
whole report; the other sections are still written. How the states appear in JSON (`state`, or
`present` and `valid`, or anything else) is the project's schema.

## A child's answer is checked even when it exits 0

A report often asks another program, perhaps the environment's own interpreter, for facts. Its exit
code 0 says it did not fail, not that it answered. Check, in order: the output decodes as the expected
encoding, it parses, it is the expected kind of value (an object, not a list or a number), and the
fields the report uses are present with their types. Any failure is INVALID, with the reason.

Keep one test that takes the successful path all the way. Tests written for diagnostics tend to
exercise only the failures, and a broken success path then goes unseen: a run with a valid environment
is the case that shows the report works at all.

## A report of a venv

```python
# file: env_report.py
"""Report a venv as ABSENT, VALID, INVALID or UNKNOWN. The JSON layout is an example."""

import json
import subprocess
import sys
from pathlib import Path

from venv_guard import Kind, ReusePolicy, classify, reuse_problems

_INVENTORY = (
    "import importlib.metadata as m, json; "
    "packages = sorted([d.metadata['Name'], d.version] for d in m.distributions()); "
    "print(json.dumps({'packages': packages}))"
)


def read_child_json(argv: list[str], required: dict[str, type]) -> dict[str, object]:
    """Run argv and return its JSON object; raise ValueError, with the reason, for anything else."""
    try:
        done = subprocess.run(argv, capture_output=True, timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError(f"cannot run {argv[0]}: {exc}") from exc
    if done.returncode != 0:
        raise ValueError(f"{argv[0]} exited {done.returncode}")
    try:
        value = json.loads(done.stdout.decode("utf-8"))
    except UnicodeDecodeError as exc:
        raise ValueError(f"output is not UTF-8: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise ValueError(f"output is not JSON: {exc}") from exc
    if not isinstance(value, dict):
        raise ValueError(f"output is a {type(value).__name__}, not an object")
    for key, kind in required.items():
        if not isinstance(value.get(key), kind):
            raise ValueError(f"field {key!r} is missing or not a {kind.__name__}")
    return value


def report(target: Path, policy: ReusePolicy) -> dict[str, object]:
    finding = classify(target)
    if finding.kind is Kind.ABSENT:
        return {"state": "ABSENT"}
    if finding.kind is Kind.UNCHECKABLE:
        return {"state": "UNKNOWN", "reason": finding.reason}
    if finding.kind is not Kind.RECOGNISED or finding.config is None:
        return {"state": "INVALID", "reason": f"exists but {finding.reason}"}
    problems = reuse_problems(target, finding.config, policy)
    if problems:
        return {"state": "INVALID", "reason": "; ".join(problems)}
    interpreter = str(target / "bin" / "python")
    try:
        inventory = read_child_json([interpreter, "-I", "-B", "-c", _INVENTORY], {"packages": list})
    except ValueError as exc:
        return {"state": "INVALID", "reason": f"inventory: {exc}"}
    return {"state": "VALID", "packages": inventory["packages"]}


if __name__ == "__main__":
    print(json.dumps(report(Path(sys.argv[1]), ReusePolicy(python=sys.version_info[:2])), indent=1))
```

What the tests check on 3.12 to 3.15: a missing directory is ABSENT; a fresh venv is VALID with its
inventory; a directory without `pyvenv.cfg` and a venv whose interpreter was removed are INVALID; a
venv behind a directory the user cannot search is UNKNOWN (as an unprivileged user: root reads
through permissions); and `read_child_json()` turns a child that exits 0 with text that is not JSON,
with a JSON list, or with an object that lacks a field into an error, not a VALID report.

## What a manifest keeps apart

A manifest of the build's dependencies records separately:

- **what is declared**: the catalog's entries;
- **what the cache holds**: files present and verified, which is not the list of libraries in use;
- **what the configuration chose**: which entries are active, which mechanism supplied each (the
  pinned archive, a system package, a provider, a local directory), with which options;
- **what is linked**: the targets each executable links.

A cached archive of an inactive dependency is not a dependency of the build.

## Versions asked fresh

`pkg_check_modules()` caches its result in the build directory. After the installed `.pc` file
changed from version 1.0 to 1.1, a second configuration of the same build directory still reported
`FOO_VERSION=1.0`, while `pkg-config --modversion` asked again gave 1.1 (CMake 3.28.3 and 4.5.1). For
a version that goes into a report, ask fresh at each configuration, with the arguments the project
gives pkg-config:

```cmake
# file: pkgconfig_version.cmake
include_guard(GLOBAL)

# dependency_pkg_config_version(<module> <out-var>): the version pkg-config reports now. On failure
# the variable is unset, so a stale version cannot reach a report.
function(dependency_pkg_config_version module out)
  find_package(PkgConfig REQUIRED)
  execute_process(
    COMMAND "${PKG_CONFIG_EXECUTABLE}" ${PKG_CONFIG_ARGN} --modversion "${module}"
    RESULT_VARIABLE rc
    OUTPUT_VARIABLE version
    ERROR_VARIABLE error
    OUTPUT_STRIP_TRAILING_WHITESPACE)
  if(NOT rc EQUAL 0)
    unset(${out} PARENT_SCOPE)
    message(WARNING "pkg-config --modversion ${module} failed: ${error}")
    return()
  endif()
  set(${out} "${version}" PARENT_SCOPE)
endfunction()
```

`PKG_CONFIG_ARGN` is a list: an element with a space in it (`--with-path=/opt/pc dir`) reached
pkg-config as one argument. Keep it unquoted in `COMMAND` so that each element stays one argument.

## Two readers of one list

A list read by a shell script and by a Python tool (packages to install, files to process) is safe
only if both accept and reject the same bytes. Agree on:

- the line end: LF only; a carriage return anywhere in a line is an error in both, so a file saved with
  CRLF fails in both rather than passing in one with a stray `\r` in each name;
- the last line: accepted without a final LF in both;
- empty lines and comments: what both do with them;
- other bytes: a NUL byte is an error in both (bash's `read` drops it without a word; the check below
  finds it first);
- the grammar of an entry: a project's own, or a documented one. The readers below use Debian's rule
  for package names (lower-case letters, digits, `+`, `-` and `.`, at least two characters, starting
  with a letter or digit), which accepts `g++`; a project that allows only some packages checks that
  in addition, not instead.

Validate the whole list before the first entry is acted on, and before anything privileged runs.

```bash
# file: read_list.sh
# read_list.sh <file>: print the entries, one per line, or exit 2 before anything uses them.
set -euo pipefail
export LC_ALL=C
file=$1
if [[ ! -f $file || ! -r $file ]]; then
    echo "$file: not a readable file" >&2
    exit 2
fi
if ! tr -d '\000' < "$file" | cmp -s - "$file"; then
    echo "$file: contains a NUL byte" >&2
    exit 2
fi
entries=()
number=0
while IFS= read -r line || [[ -n $line ]]; do
    number=$((number + 1))
    if [[ $line == *$'\r'* ]]; then
        echo "$file:$number: carriage return" >&2
        exit 2
    fi
    if [[ -z $line ]]; then
        continue
    fi
    if [[ ! $line =~ ^[a-z0-9][a-z0-9.+-]+$ ]]; then
        echo "$file:$number: not a package name: $line" >&2
        exit 2
    fi
    entries+=("$line")
done < "$file"
if ((${#entries[@]})); then
    printf '%s\n' "${entries[@]}"
fi
```

```python
# file: read_list.py
"""read_list.py <file>: print the entries, one per line, or exit 2 before anything uses them."""

import re
import sys

NAME = re.compile(r"[a-z0-9][a-z0-9.+-]+")


def read_list(path: str) -> list[str]:
    with open(path, encoding="utf-8", newline="") as stream:
        text = stream.read()
    if "\x00" in text:
        raise ValueError(f"{path}: contains a NUL byte")
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    entries = []
    for number, line in enumerate(lines, start=1):
        if "\r" in line:
            raise ValueError(f"{path}:{number}: carriage return")
        if not line:
            continue
        if not NAME.fullmatch(line):
            raise ValueError(f"{path}:{number}: not a package name: {line}")
        entries.append(line)
    return entries


if __name__ == "__main__":
    try:
        names = read_list(sys.argv[1])
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        print(exc, file=sys.stderr)
        sys.exit(2)
    print("".join(name + "\n" for name in names), end="")
```

The tests feed both readers the same files (LF, CRLF, no final LF, `cmake\rgdb` with a carriage
return inside a line, a NUL byte, an empty line, a name that breaks the grammar, `g++`, a file that
is not UTF-8, a missing file) and require the same entries or the same refusal from both, with a
stand-in for `sudo` that records whether it was ever called after a refusal.

Sources: Debian Policy Manual, 5.6.1 (package names); the documentation of CMake's `FindPkgConfig` and
`execute_process()`; the bash manual (`read`); the measurements above.
