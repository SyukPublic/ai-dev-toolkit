# Changelog

## 1.0.0 - 2026-12-23

First release: one skill, `build-dependencies`, for CMake 3.28 and newer and Python 3.12 and newer.
Every behaviour it states was measured on Ubuntu 24.04 with CMake 3.28.3 and 4.5.1 (some also with
3.30.9, 3.31.10 and 4.0.3), CPython 3.12.16, 3.13.18, 3.14.11 and 3.15.3, pip 26.3.1, uv 0.14.0,
GCC 14, pkg-config 1.8.1 and bash 5.2, offline, on synthetic dependencies.

- **CMake**: four facts kept apart (declared, the archive's bytes, the source read, the target
  created); five ways `FetchContent_MakeAvailable()` gave the build other code with exit 0 (an earlier
  declaration, `FETCHCONTENT_SOURCE_DIR_<NAME>`, `FIND_PACKAGE_ARGS` and
  `FETCHCONTENT_TRY_FIND_PACKAGE_MODE=ALWAYS` with an installed package, a dependency provider), none
  of which moved the multi-argument `FetchContent_Populate()`; two policies, pinned sources and sources
  others may supply; `dependency_add_pinned()` and `dependency_verify_target()`; a dependency's options
  in a `block()` with CMP0077, against `CACHE FORCE`; what `SYSTEM` and `EXCLUDE_FROM_ALL` do and do
  not do; a download cache script that checks the hash itself, publishes with `NO_REPLACE` and removes
  the temporary name that CMake 3.28 to 4.0 left behind; the whole-tag check; `CMAKE_TLS_VERIFY`
  (default on from 3.31) and CMP0169.
- **Python environments**: the interpreter chosen before any Python runs, the target venv's own
  refused; recognition, fitness for reuse and permission to clear as three decisions, with the project
  choosing the criteria; strict reading of `pyvenv.cfg` (CPython's `site` takes the last of a repeated
  key); `os.lstat()` because `pathlib` predicates raise on 3.12 and 3.13 and return `False` on 3.14 and
  3.15 for an unsearchable parent; `-I` and `-B` within their guarantees.
- **Locks and wheels**: seven properties kept apart; `pylock.toml` of a universal and of a
  platform-specific resolution with the same header; `pip lock` experimental and for the running
  interpreter only; a universal lock that carries one hash per record, so a wheel that exists for
  another interpreter is still refused; markers evaluated for the target (pip evaluated one for the
  running interpreter); `pip check` against a clean install.
- **Reports and tools**: ABSENT, VALID, INVALID and UNKNOWN; a child's JSON checked when it exits 0;
  a manifest that keeps declaration, cache, configuration and links apart; a pkg-config version asked
  fresh (`pkg_check_modules()` kept a cached one); a Bash and a Python reader of one list that agree.
- **Review**: a finding names its input, consequence, smallest check, fact or risk, and rule; a table
  of the smallest scenario per change.
- **Evals**: five content cases (claude-haiku-4-5, 5 runs: 3/5, 3/5, 4/5, 4/5 and 1/5 for the lock case;
  claude-sonnet-5, 3 runs, 3/3 on each of the four re-checked), four retrieval cases (5/5, 5/5, 4/5,
  and 2/5 where haiku consulted python-style instead; sonnet 3/3, reading this skill's reference), and
  six trigger cases, two positive and four near-misses in CMake, pyproject and DPDK projects, 18/18.
  The trigger cases of cpp-style, python-style and dpdk-dataplane-engineering stayed 13/13 with this
  skill installed beside them.
- **`tests/run.sh`**, run only when invoked: extracts every example marked `# file:` from the
  references and runs it with the CMake, Python, compiler, uv and pkg-config you name, in a temporary
  directory, offline, without sudo, installing nothing. Exit 0 passed, 1 failed, 2 not run.
