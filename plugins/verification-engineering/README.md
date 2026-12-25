# verification-engineering

Check procedures whose PASS can be believed, for Claude Code: acceptance, preflight and smoke scripts,
run-books with commands and expected observations, comparisons with a reference. A procedure says
"met" only when it has seen what that claims, and says so when it could not tell.

## What's inside

| Component | Type | Description |
| --------- | ---- | ----------- |
| `check-procedures` | skill | Who decides, nineteen defaults and the form of a finding in `SKILL.md`; the depth in four `references/` files read on demand; `tests/run.sh`, which runs the examples of the references. |

## Installation

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
/plugin install verification-engineering@ai-dev-toolkit
```

No dependencies, and no other plugin depends on it. If [`sdd-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/sdd-engineering)
1.14.0 or newer is installed too, its planner, implementer, test-writer and `plan-verifier` load this skill
for tasks about such a procedure.

## When it engages

When a script, a run-book or a CI step that judges something else is written or reviewed, when a PASS or
a green job looks wrong, or when somebody has to decide whether a run is evidence for a criterion. For
example: "the job is green although the validator failed", "review this acceptance script before the
release", "can I tick this criterion on this log?", "make this restore check safe to run twice".

It stays out of unit and component tests in a framework, test strategy and coverage, the architecture of
CI pipelines, load tests, shell style, deployment scripts and setting up environments. A script or a CI
file in the project is not by itself a reason to load it: the task is.

## Your project comes first

The project's criteria, status names, exit codes, and its rules on reusing results and on evidence
decide. The defaults fill only what the project leaves open; the exit codes 0, 1 and 2 for met, violated
and no verdict are one of them.

## References

| File | Covers |
| ---- | ------ |
| `runs-and-evidence.md` | three outcomes, a directory for each run, the state of a run, what depends on a failed step, names instead of numbers, four kinds of "empty", reusing an earlier result |
| `shell.md` | whose exit code it is, "no" and "could not tell", `grep` over several files, `\|\|` with `&&`, `set -e` and traps, background jobs, reading a list, an operator's terminal, codes to know |
| `cleanup-and-processes.md` | what may be deleted, asking before deleting, going on after a failure, paths and links, `pgrep`, waiting for a helper and stopping it |
| `testing-a-check.md` | showing that a check can fail, expected refusals, commands taken from the document itself, stand-ins, kinds of evidence, faults made safely, questions for a review |

## What the plugin executes

Nothing on its own. The examples are text for Claude and for you. `tests/run.sh` runs only when you call
it:

```
bash skills/check-procedures/tests/run.sh
```

It works on made-up data in a new temporary directory and removes it, starts and stops only its own
helpers, and needs no network and no root. Exit 0: every planned check ran once and passed; 1: a check
failed; 2: something did not run, the examples and the plan do not agree, or the results could not be
summed up. A 2 is never a pass. It needs Bash, dash, GNU coreutils and awk, and for a full run also
`pgrep` and `script`.

## How the content was checked

The references hold 21 pairs of examples. `tests/run.sh` runs both of a pair on the same input: the BAD
one has to give exactly the wrong verdict the text warns of, the GOOD one the right verdict there and on
a sound input. The `sh` examples run in Bash and in dash. Statements about tools are checked as separate
facts. The run compares the names of the planned checks with the names of those that gave a result, and
before that it checks itself: that it does not say "passed" when a check failed, did not run or was lost,
when a tool it sums up with fails, or when the input of an example could not be made.

| Where | Result |
| ----- | ------ |
| Ubuntu 24.04: Bash 5.2.21, dash 0.5.12-6ubuntu5, coreutils 9.4, grep 3.11, procps-ng 4.0.4, util-linux 2.39.3 | exit 0, all 293 planned checks |
| Git for Windows: Bash 5.3.15 and its dash | exit 2: no check failed, 28 did not run (no `pgrep`, no `script`, symbolic links and permissions) |
| macOS (Bash 3.2, BSD tools) | not measured |

A check whose precondition the machine does not meet is reported as not run, with the reason, and the exit
code is 2. An example is `kill -0` on a process one may not signal: in a container process 1 may belong to
the same user.

Other versions can differ; the references name the version beside such a statement.

## Sources

- [POSIX.1-2024, Shell and Utilities](https://pubs.opengroup.org/onlinepubs/9799919799/).
- [GNU Bash manual](https://www.gnu.org/software/bash/manual/),
  [GNU coreutils manual](https://www.gnu.org/software/coreutils/manual/),
  [GNU grep manual](https://www.gnu.org/software/grep/manual/).
- `script(1)` of util-linux, `pgrep(1)` of procps-ng.

## Versioning

Semantic versioning: a patch fixes a wrong or misleading statement, a minor version adds guidance or a
checked platform, a major version changes a default.
