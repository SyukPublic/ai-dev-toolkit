---
name: build-dependencies
description: "Reproducible third-party dependencies and build environments for CMake (3.28 and newer) and Python (3.12 and newer): pinning archives by hash, checking which source and which target the build really used (FetchContent, dependency providers, find_package fallbacks, local overrides), isolating a dependency's options, creating, reusing or recreating a venv without deleting what the script did not create, lock files with hashes, wheels for another interpreter or platform, clean installs, and environment reports that tell absent, invalid and unknown apart. Use when adding, pinning, upgrading or auditing a dependency, when writing or reviewing a provisioning, bootstrap or environment-report script or a lock file, or when a build used another copy of a library than intended. The project's own build and package-manager rules come first. NOT for C++ or Python code style, compiler or linker errors that are not about where a dependency comes from, the API of a library, DPDK, or Conan, vcpkg, Meson wraps, Bazel, Nix or Docker images. A CMakeLists.txt or pyproject.toml in the project is not by itself a reason to use it: the task is."
---

# Build Dependencies

Make the build use the third-party code and the environment it states, on every machine, and check
that it did. Make scripts that set up environments refuse what they cannot identify instead of
deleting it.

## Who decides

Take each question to the first level that answers it:

1. **The project's decisions**: a dependency policy (pinned sources only, or system packages,
   providers and local overrides allowed), `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, accepted
   decision records, the supported CMake and Python versions.
2. **The project's tools**: its dependency catalog, CMake presets and modules, its lock tool and
   format (uv, pip-tools, Poetry, PDM; requirements files, `pylock.toml` or a tool's own), its
   provisioning scripts, its CI.
3. **The code around the change.**
4. **The defaults below.**

What follows levels 1-3 is right even where it differs from a default. No level makes these
acceptable: a downloaded file used before its hash is checked, a script deleting a directory it did
not recognise, an UNKNOWN state reported as absent or valid, and a check that did not run reported
as passed.

**What the rules protect against.** They assume a trusted development machine and protect against
mistakes: the wrong copy of a library, a stale cache, a partial download, deleting the wrong
directory, a report that hides a failure. They do not protect against someone deliberately replacing
a file between its check and its use, and nothing here claims to.

| Task | Read |
| --- | --- |
| Add, pin, fetch or audit a dependency in CMake; its options; `SYSTEM`, `EXCLUDE_FROM_ALL`; a download cache | [references/cmake-dependencies.md](${CLAUDE_SKILL_DIR}/references/cmake-dependencies.md) |
| A script that creates, reuses or recreates a venv; which interpreter runs it | [references/python-environments.md](${CLAUDE_SKILL_DIR}/references/python-environments.md) |
| Generate, read or update a lock file; wheels for another interpreter; a clean install | [references/locks-and-wheels.md](${CLAUDE_SKILL_DIR}/references/locks-and-wheels.md) |
| An environment report or manifest; a version asked of pkg-config; two tools reading one list | [references/reports-and-parsers.md](${CLAUDE_SKILL_DIR}/references/reports-and-parsers.md) |
| Review such a change, or plan its tests | [references/review-checklist.md](${CLAUDE_SKILL_DIR}/references/review-checklist.md) |

## Defaults

Only for what levels 1-3 leave open.

### Third-party sources in CMake

1. **Four facts, four checks.** That a dependency is declared, that its archive has the stated bytes,
   that the build read that source, and that it created and links the stated target are separate
   facts. A matching hash proves only the second.
2. **One catalog** states each dependency's version, URL, SHA-256, options and expected targets.
   Compare the whole tag with the version: "contains 1.17.0" accepts `v1.17.01` and `v11.17.0`.
3. **Know what can replace a source.** Under `FetchContent_MakeAvailable()`, an earlier declaration
   of the same name, `FETCHCONTENT_SOURCE_DIR_<NAME>`, `FIND_PACKAGE_ARGS` or
   `FETCHCONTENT_TRY_FIND_PACKAGE_MODE=ALWAYS` with an installed package, and a dependency provider
   each gave the build other code with exit 0. Choose the policy: pinned sources (populate from the
   verified archive, refuse an existing target, check the result) or sources others may supply
   (record which mechanism supplied each, check the target, know that an earlier declaration is
   invisible to that check).
4. **After adding a dependency, check the target**: not `IMPORTED` unless the policy allows a system
   package, the expected type, the expected source directory, what an alias stands for.
5. **A dependency's options are set for it alone**: normal variables in a `block()` or function scope
   before it is added, with `CMAKE_POLICY_DEFAULT_CMP0077` NEW when it requires CMake older than 3.13.
   Never `CACHE ... FORCE` for its sake: that rewrites the user's cache for the whole project.
6. **`SYSTEM` and `EXCLUDE_FROM_ALL` have limits.** `SYSTEM` hides warnings of its headers in your
   sources, not warnings in compiling its own. `EXCLUDE_FROM_ALL` drops its unused targets and its
   install rules, not what you link.
7. **Downloads**: to a temporary name, hash checked with `file(SHA256)`, published with
   `file(RENAME ... NO_REPLACE)`, temporary name removed. Set `TLS_VERIFY ON` explicitly while CMake
   older than 3.31 is supported; an offline `file://` test says nothing about TLS.

### Python environments

8. **Choose the interpreter before any Python runs** and refuse the target venv's own: resolve the
   candidate's directory physically, keep the file name (resolving the file leads out of the venv).
9. **Three decisions**: whether the directory is a venv the script recognises (by its form, without
   running it), whether it is fit for reuse (the project's criteria), and whether it may be cleared
   (only what was recognised, in the mode the user chose). A recognised broken venv may be recreated
   on request; a foreign, linked, ambiguous or uncheckable target is left alone in every mode.
10. **Ask the file system with `os.lstat()`** and handle its errors: only `FileNotFoundError` proves
    absence. `Path.is_file()` and `Path.exists()` raise for an unsearchable parent on 3.12 and 3.13
    and return `False` on 3.14 and newer; `os.path.isfile()` returns `False` on all of them.
11. **`-I` and `-B`** make a check less dependent on the caller's environment and stop `.pyc` files;
    they are not a sandbox.

### Locks and wheels

12. **Keep seven properties apart**: the lock's format and what its generator could do; universal or
    platform-specific resolution; wheels for each target interpreter, with their hashes in the lock;
    hash checking; a clean install; consistency of what is installed; running on the target. Neither
    a name such as `pylock.toml` nor the presence of markers says that a lock is universal; the
    generation command does. Record the generator, its version and its options.
13. **For another interpreter**, evaluate the markers for the target yourself, keep the selected
    records' hashes, and download for the target's tags with `--require-hashes`. pip evaluated a
    marker for the running interpreter when given `--python-version`.
14. **`pip check` is not a clean install.** It passed with an extra package installed. Show that an
    environment holds exactly the lock by installing it into a new one, or by a sync that removes
    extras.

### Reports and tools

15. **Four states**: ABSENT (confirmed), VALID, INVALID (exists but unfit, or its report unreadable),
    UNKNOWN (cannot be established). INVALID and UNKNOWN never merge. A child's output is validated
    even when it exits 0, and one test takes the successful path.
16. **Ask versions fresh**: `pkg_check_modules()` kept a cached version after the package changed.
17. **Two tools that read one list read it the same way** (line ends, the last line, other bytes, the
    grammar), and the whole list is validated before anything privileged runs.

## Review

Each finding names the input that triggers it, the observable consequence, the smallest check that
shows it and later shows the fix, whether it was reproduced or read from the code, and the rule it
rests on. Order: a wrong or unchecked source and destructive behaviour first, then false passes and
hidden failures, then the rest. Few findings, or none, is a valid result.

## Before you say it is done

- The changed configuration ran: CMake configured and built with the project's flags; a script ran on
  a throwaway copy, as an unprivileged user where permissions matter.
- The checks that apply ran: the target check after adding a dependency, a download of the target's
  wheels with their hashes, a clean install of the lock.
- If one did not run, say so and why. A check that did not run is not a pass.

## Sources

- CMake documentation: `FetchContent`, `file()`, `add_subdirectory()`, `block()`, dependency
  providers, policies CMP0077, CMP0168, CMP0169: https://cmake.org/cmake/help/latest/
- PEP 405 (virtual environments), PEP 508 (markers), PEP 751 (`pylock.toml`), PEP 425 (tags):
  https://peps.python.org/
- pip (hash-checking mode, `download`, `lock`): https://pip.pypa.io/; uv (`pip compile`, `pip sync`):
  https://docs.astral.sh/uv/
- Debian Policy Manual, 5.6.1 (package names).
- The measurements of each reference, with CMake 3.28.3 and 4.5.1, CPython 3.12 to 3.15, pip 26.3.1
  and uv 0.14.0; `tests/run.sh` repeats them.
