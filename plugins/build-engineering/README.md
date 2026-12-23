# build-engineering

Reproducible third-party dependencies and build environments for Claude Code: CMake 3.28 and newer,
Python 3.12 and newer. Make the build use the code and the environment it states, check that it did,
and make provisioning scripts refuse what they cannot identify instead of deleting it.

## What's inside

| Component | Type | Description |
| --------- | ---- | ----------- |
| `build-dependencies` | skill | Who decides, what the rules protect against, and seventeen defaults in `SKILL.md`; the depth in five `references/` files read on demand; `tests/run.sh`, which runs the examples of the references with the tools you name. |

## Installation

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
/plugin install build-engineering@ai-dev-toolkit
```

No dependencies, and no other plugin depends on it.

## When it engages

When a dependency is added, pinned, upgraded or audited; when a provisioning, bootstrap or
environment-report script or a lock file is written or reviewed; when a build used another copy of a
library than intended. For example: "pin this library in CMake with its hash", "why does the build
pick up the system's copy?", "make this setup script safe to run twice", "is this lock good for Python
3.14?".

It stays out of C++ and Python code style, compiler and linker errors that are not about where a
dependency comes from, the API of a library, DPDK, and Conan, vcpkg, Meson wraps, Bazel, Nix and
Docker images. A `CMakeLists.txt` or `pyproject.toml` in the project is not by itself a reason to load
it: the task is.

## Your project comes first

The project's dependency policy, its catalog and presets, its lock tool and format, and its
provisioning scripts decide. A project may allow system packages, dependency providers and local
overrides; the skill then helps it record which mechanism supplied each dependency rather than forbid
them. Its defaults fill only what the project leaves open.

## What the rules protect against

A trusted development machine and mistakes: the wrong copy of a library, a stale cache, a partial
download, deleting the wrong directory, a report that hides a failure. Not someone deliberately
replacing a file between its check and its use; nothing in the skill claims that.

## References

| File | Covers |
| ---- | ------ |
| `cmake-dependencies.md` | four facts and their checks, the catalog and the whole tag, five ways a source is replaced without a word, two policies, pinned population and the target check, a dependency's options and CMP0077, `SYSTEM` and `EXCLUDE_FROM_ALL`, a download cache, differences between 3.28 and newer versions |
| `python-environments.md` | choosing the interpreter first, three decisions, recognising a venv, the project's reuse criteria, the action table, `os.lstat()` and `pathlib` across 3.12 to 3.15, `-I` and `-B`, agents and sandboxes |
| `locks-and-wheels.md` | seven properties of a lock, generating and recording one, why the format does not tell what was resolved, wheels and hashes for another interpreter, hash checking, a clean install, `pip check` |
| `reports-and-parsers.md` | ABSENT, VALID, INVALID, UNKNOWN; checking a child's answer; a venv report; what a manifest keeps apart; pkg-config versions asked fresh; two readers of one list |
| `review-checklist.md` | the parts of a finding, questions by subject, the smallest scenario for each change, running scenarios safely |

## What the plugin executes

Nothing on its own. The examples are text for Claude and for you. `tests/run.sh` runs only when you
call it:

```
bash skills/build-dependencies/tests/run.sh --python /usr/bin/python3.12 [--python ...] \
    --cmake /path/to/cmake [--cmake ...] --cxx /usr/bin/g++ --uv /path/to/uv --pkg-config /usr/bin/pkg-config
```

It works in a new temporary directory and removes it, offline (local archives, `file://` URLs,
`--no-index` for pip, `--offline` for uv), as the calling user, without sudo; it installs nothing and
changes none of your environments. It creates venvs and deletes files only inside its temporary
directory. Exit 0: every case ran and passed; 1: a case failed; 2: a case or a group did not run (a
tool not given, permission cases under root). A 2 is never a pass.

## How the content was checked

`tests/run.sh` passes on Ubuntu 24.04 with CMake 3.28.3 and 4.5.1, CPython 3.12.16, 3.13.18, 3.14.11
and 3.15.3, GCC 14, uv 0.14.0 (pip 26.3.1 in the venvs) and pkg-config 1.8.1. Every `cmake`, `python`
and `bash` block of the references is either run by it (`# file:`) or marked as a fragment. The Python
examples pass `mypy --strict` and `ruff check`. Statements about CMake 3.30.9, 3.31.10 and 4.0.3 come
from their help texts and a run of the download step. What was not measured is said where it is
stated: TLS (the tests are offline), two processes publishing one file at once, a package index
instead of a local directory.

## Sources

- [CMake documentation](https://cmake.org/cmake/help/latest/): `FetchContent`, `file()`,
  `add_subdirectory()`, `block()`, dependency providers, policies CMP0077, CMP0168, CMP0169.
- [PEP 405](https://peps.python.org/pep-0405/), [PEP 508](https://peps.python.org/pep-0508/),
  [PEP 751](https://peps.python.org/pep-0751/), [PEP 425](https://peps.python.org/pep-0425/).
- [pip](https://pip.pypa.io/) and [uv](https://docs.astral.sh/uv/) documentation.
- [Debian Policy Manual](https://www.debian.org/doc/debian-policy/), 5.6.1.

## Versioning

Semantic versioning: a patch fixes a wrong or misleading statement, a minor version adds guidance or
a supported version, a major version changes a default.
