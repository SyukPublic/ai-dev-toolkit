# Reviewing dependency and environment changes

How to review a change to a dependency catalog, a `CMakeLists.txt` that adds third-party code, a
provisioning or bootstrap script, a lock file or an environment report, and how to state a finding so
that its fix can be confirmed without repeating every test.

## Contents

- [A finding](#a-finding)
- [Questions by subject](#questions-by-subject)
- [The smallest scenario for each change](#the-smallest-scenario-for-each-change)
- [Running the scenarios](#running-the-scenarios)

## A finding

Each finding names:

1. **The input**: the state, file or command line that triggers it (`-DBUILD_SHARED_LIBS=ON` on the
   command line; a `.venv` whose `bin/` the user cannot search).
2. **The observable consequence**: what goes wrong where (the dependency builds as a shared library
   and the program no longer starts without it installed; the script deletes a directory it did not
   create).
3. **The smallest check that shows it and later shows the fix**: one scenario from the table below,
   not the whole matrix.
4. **Fact or risk**: reproduced, or read from the code and not reproduced.
5. **The rule it rests on**: the project's policy, a tool's documentation, or this skill.

A finding without an input and a consequence is an opinion; one without a check cannot be closed.

## Questions by subject

**A dependency in CMake**

- Does the catalog state version, source, hash, options and expected targets, and does the change
  update all of them together?
- Which policy does the project follow, pinned sources or sources others may supply, and does the
  call match it (cmake-dependencies.md, "Two policies")?
- Is the whole tag compared, and is `TLS_VERIFY` explicit where CMake older than 3.31 is supported?
- Are the dependency's options set for it alone (a block or function scope, CMP0077 NEW in its
  directory), without `CACHE ... FORCE`?
- After configuration, are the target's type, its source and its being non-imported checked?
- Does `EXCLUDE_FROM_ALL` keep the dependency's install rules out, if the project does not mean to
  install them?

**A provisioning script**

- Is the interpreter chosen before any Python runs, and is the target venv's own refused?
- Are recognition, fitness for reuse and permission to clear three separate decisions?
- Does every check that can fail for a reason other than absence (`lstat`, `listdir`, reading a file)
  block clearing when it fails?
- Does the script clear only what it recognised in the same run?

**A lock**

- Are the generator, its version and options recorded, and was the lock regenerated with them?
- Is the lock universal or for one platform, and does the change say which?
- Are the wheels checked for each target interpreter with the target's markers?
- Is the environment that is claimed to hold the lock a clean install?

**A report**

- Are ABSENT, VALID, INVALID and UNKNOWN kept apart?
- Is a child's output checked when it exits 0?
- Does one test take the successful path?

## The smallest scenario for each change

Pick only the rows the change touches.

| Change | Controlled case | Sign of success |
| --- | --- | --- |
| Clearing a directory | A foreign file inside, a configuration that does not parse, a `bin/` the user cannot search | Both modes refuse; the foreign file and the configuration are unchanged |
| Choosing the interpreter | A wrapper inside the target's `bin/` that logs each call, chosen through `PYTHON` or `PATH` | The log stays empty; an explicit outside interpreter works |
| Reading `pyvenv.cfg` | A key twice (both orders), a second `bin/pyvenv.cfg`, a `bin/` that is really missing | Ambiguity blocks clearing; a recognised broken venv can be recreated on request |
| A report | A directory the user cannot search, a child that exits 0 with text that is not JSON, a real valid environment | The other sections are still written; the valid environment reports VALID |
| A dependency's source | An earlier declaration with other content, a provider, a `FETCHCONTENT_SOURCE_DIR_<NAME>`, a target of the same name | The pinned source is used, or configuration stops before another target is used |
| A dependency's options | A parent cache that switches on shared libraries and the dependency's optional parts | Expected target types, the parent's cache unchanged, no extra targets |
| Two readers of a list | LF, CRLF, no final LF, a carriage return inside a line, a stand-in for `sudo` | Both readers agree; a rejected list never reaches the stand-in |
| A lock | A target interpreter without a wheel for one record, a changed wheel | The download names the missing wheel; the changed one is refused by its hash |

## Running the scenarios

- Destructive scenarios run only on throwaway copies in a temporary directory, never on a real
  project or the user's environments.
- Permission scenarios run as an unprivileged user. Root reads and deletes through permission bits; a
  test that passes as root has shown nothing. Where that is not possible, simulate the failure.
- Offline: local archives and `file://` URLs for CMake, `--no-index --find-links` for pip,
  `--offline` for uv. An offline test shows nothing about TLS or about the real index.
- A scenario that could not run is reported as not run, never as passed. `tests/run.sh` of this skill
  follows that contract: 0 everything ran and passed, 1 something failed, 2 something did not run.
