---
name: check-procedures
description: "Check procedures whose PASS can be believed: scripts, run-books and CI steps that judge something else (acceptance, smoke, preflight and restore checks, comparisons with a reference). Use whenever one is written, extended or reviewed, when a script prints PASS or a job is green although the program failed or never ran, and when deciding whether a run is evidence for a criterion, even if the cause looks like one line of shell. Covers the verdict, files left by earlier runs, failed steps and what depends on them, completeness and empty results, exit codes in Bash and POSIX sh (pipes, set -e, negated grep), negative tests, clean-up, pgrep, commands in Markdown, stand-ins, and showing that a check can fail. The project's own rules come first. NOT for unit or component tests in a framework, test strategy or coverage, CI pipeline architecture, load tests, shell style, deployment, or setting up environments. A script or CI file in the project is not by itself a reason to use it: the task is."
---

# Check Procedures

Make a procedure that judges something else say PASS only when it has seen what PASS claims, and make
it say so when it could not tell.

## Who decides

Take each question to the first level that answers it:

1. **The project's decisions**: its criteria, its status names, its exit codes, its rules on reusing
   results and on evidence.
2. **The project's tools**: its test runner, its helper scripts, its CI.
3. **The defaults below.**

What follows levels 1 and 2 is right even where it differs from a default, and what they give you is given:

- An expected file kept with the project is the criterion, also when it is empty. Do not ask for a check
  of the criterion.
- A result the project lets you reuse counts. Do not add conditions the project does not have: a second
  run, a checksum, a proof of the commit.
- What you are told about a run (which commit, what it printed) is a fact until something contradicts it.

No level makes these acceptable: a PASS for a check that did not run or whose data could not be read, a
stand-in reported as a run of the real thing, and deleting what the procedure did not create or could not
identify.

| Task | Read |
| --- | --- |
| Verdict, a directory for each run, initialisation, dependent steps, where a file comes from, completeness, empty results | [references/runs-and-evidence.md](${CLAUDE_SKILL_DIR}/references/runs-and-evidence.md) |
| Exit codes in Bash and sh, pipes, `set -e`, `grep` over several files, options such as `noclobber`, commands pasted into a terminal, `script` | [references/shell.md](${CLAUDE_SKILL_DIR}/references/shell.md) |
| Clean-up, rollback, `rm`, links, `pgrep`, stopping a helper, waiting | [references/cleanup-and-processes.md](${CLAUDE_SKILL_DIR}/references/cleanup-and-processes.md) |
| Testing or reviewing the procedure itself: run-books in Markdown, faults, stand-ins, negative tests, kinds of evidence, questions for a review | [references/testing-a-check.md](${CLAUDE_SKILL_DIR}/references/testing-a-check.md) |

## Defaults

Only for what levels 1 and 2 leave open.

### The verdict

1. **Three outcomes**: met, violated, no verdict. "No verdict" is for everything that kept the check from
   being made: a tool that failed, data that could not be read, a step before it that broke. Where the
   project has no exit codes for them, use 0, 1 and 2.
2. **"Met" needs four things**: every mandatory step ran, the data comes from this run or from a result
   the project lets you reuse, the data is complete, and it meets the criterion.
3. **Compare names, not numbers.** The checks that gave a result are the ones that were planned, each
   once. A count is right by accident when one is missing and another ran twice.
4. **Four kinds of "empty"**: nothing was planned or found to check (no verdict: a loop over no files
   finds no fault); the data could not be read (no verdict); it was read and is empty, and the contract
   wants content (violated); it was read and is empty, as the contract says (met). Check that reading
   succeeded before comparing: two failed reads are equal, and two empty results may be right.

### A run

5. **A new directory for every independent run**, made with a command that fails when it exists. A file's
   existence, its age, a matching checksum or exit code 0 do not show that this run wrote it.
6. **Reset the state first, mark the run ready last.** After a failed start nothing of the run before
   may still look usable.
7. **After a failed mandatory step, what depends on it does not run.** Stop before the comparison when
   the program ended with an error, even if its output looks right. Report the first cause; go on with
   checks that do not depend on it.

### Commands

8. **Save the exit code on the next line**, of the command you mean: after a pipe, an `echo` or
   `local x=$(...)` it is another one's.
9. **"No" and "could not tell" are different codes.** `grep`, `cmp`, `diff` and `pgrep` answer 1 for no and
   2 or more for an error. `!` and `|| true` merge the two, `2>/dev/null` hides the message. Ask about
   each mandatory file on its own.
10. **A refusal is tested with two inputs.** The bad one must end with the documented exit code and give
    the right reason; a good one, through the same command, must be accepted. "Not 0" is also a time-out
    (124), a program that does not start (126, 127) and a crash (128 and more).
11. **Do not mix `||` and `&&` in one line**: `a || b && c` is `(a || b) && c`. Write `if`.
12. **Wait for a condition with a time limit**, not for a fixed time.

### Surroundings

13. **Delete only what this run created, by its own list.**
14. **Ask every question before the first removal**, in a loop of its own, not item by item. If one answer
    is an error, remove nothing at all, say so and end with an error.
15. **Know your processes by the PID you started**, not by a search for a name.
16. **Change shell options in a subshell**, above all in blocks an operator pastes into a terminal.

### Documents and tests of the check

17. **Every expected observation has a command or a log that shows it.** A test runs the blocks extracted
    from the document; a copy of them in a test script proves the copy. A step changed after its run has
    not run as it stands.
18. **Show that a check you write or change can fail**: break what it guards, or feed it a wrong result,
    and see the verdict change. For a check already in use this is advice, not a condition for believing
    its result.
19. **Keep the kinds of evidence apart**: a run of the real thing, a fault provoked in such a run, a
    stand-in for a part, reading the code. A stand-in shows how the procedure reacts; at least one passing
    run goes through the real tools.

## Review

Each finding names the input that triggers it, the wrong verdict or the damage that follows, the smallest
change, and whether you reproduced it or read it. Order: a PASS without evidence first, then lost or
destroyed data, then verdicts that blame the wrong thing, then the rest. Follow the project's rules where
they differ from the defaults.

Before you report a fault, follow the script with that input line by line to a wrong verdict or to damage:
data of others deleted, the result of another run spoiled. Damage is a fault even when the verdict is
right. If you get to neither, it is not a finding. The defaults are no list of demands on a check that
works: what it lacks without either, such as a test that it can fail, is a suggestion, marked as optional.
"Nothing has to change" is a valid result: say it plainly.

## Before you say it is done

For a procedure you wrote or changed:

- The procedure ran from start to end with the real tools, and gave the verdict you expected.
- It ran with at least one fault, and did not say "met".
- What did not run is named, with the reason. It is not a pass.

## Sources

- POSIX.1-2024, Shell and Utilities (`set -e`, lists, `grep -q`, `cmp`):
  https://pubs.opengroup.org/onlinepubs/9799919799/
- GNU Bash, coreutils (`timeout`, `rm`) and grep manuals; util-linux `script(1)`; procps-ng `pgrep(1)`.
- The measurements of each reference; `tests/run.sh` repeats them. Each reference names the versions.
