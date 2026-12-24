# Changelog

## 1.0.0 - 2026-12-24

First release: one skill, `check-procedures`, for scripts, run-books and CI steps that judge something
else. Every statement about a shell or a tool was measured on Ubuntu 24.04 (Bash 5.2.21, dash
0.5.12-6ubuntu5, coreutils 9.4, grep 3.11, procps-ng 4.0.4, util-linux 2.39.3), many also with Git for
Windows (Bash 5.3.15), on made-up data. macOS was not measured.

- **The verdict**: met, violated or no verdict; what "met" needs; planned names compared with the names
  that ran, because a number can be right by accident; four kinds of "empty", one of which is a pass.
- **Runs**: a new directory for each, the state reset first and marked ready last, what depends on a
  failed step not run, the first cause kept, an earlier result reused where the project allows it.
- **Exit codes in Bash and sh**: pipes, `export` and `local`, `set -e` in a function called by `if`,
  `EXIT` traps, `wait`, `a || b && c`, `grep`, `cmp`, `diff` and `pgrep` with "no" and "error" as
  different codes, `grep -q` that gives 0 although it could not read one of the files, `set -C` left on
  in an operator's shell, `script` without `-e`.
- **Clean-up and processes**: deleting by the run's own list, every question before the first removal,
  going on after a failure and reporting it, `rm -rf link/`, the 15 characters of `pgrep` and the shell
  that `pgrep -f` finds, waiting for a condition with a limit.
- **Testing a check**: a fault it must notice, refusals by code and reason, commands extracted from the
  document itself, what a stand-in shows and does not show, kinds of evidence, questions for a review.
- **`tests/run.sh`**, run only when invoked: 21 pairs of examples, a wrong and a right one on the same
  input, and the facts of the references; 293 named checks. It first checks itself: 38 made-up results, 27
  of them with one failing call of a tool it uses to sum up, and a set-up that fails. Exit 0 passed, 1
  failed, 2 not run or not summed up.
- **Evals of this text** (claude-haiku-4-5, three runs a case, threshold 1: every practice has to pass;
  after them only two examples in the references were corrected, the deletion by a list and the run-book):

  | Case | Runs passed | Practices below 3/3 |
  | ---- | ----------- | ------------------- |
  | a sound script, nothing to change | 2/3 | no change asked for 2/3; the reused result accepted 2/3 |
  | a clean-up after a failed process search | 2/3 | every question before the first removal 2/3 |
  | a negative test | 2/3 | a good input has to be accepted too 2/3 |
  | a run-book checked with a stand-in | 0/3 | commands taken from the document itself 0/3; expected observations that nothing shows 1/3 |

  So the rule on running the document's own blocks does not reach haiku yet, also when it has read the
  reference. The miss on the sound script was an invented fault: that a failing `rm` in an `EXIT` trap changes
  the exit code.
- **Evals of earlier wordings**, not to be added to the table. Without the skill and with its first wording:
  stop before the comparison when the program failed 1/3 and 3/3; an empty `cases/` directory gives PASS 1/3
  and 3/3; a clean-up that was not done says so 0/3 and 3/3; `script` hides the exit code 0/3 and 3/3. On the
  sound script haiku asked for no change 3/3 without the skill, and 1/3 with each of the first two wordings;
  the rules on what the project gives were added for that.
- **Trigger cases** on haiku depend on the room for the list of skills, about 8000 characters by default for
  this model. With all plugins of the marketplace installed this skill was then listed by its name alone:
  one of eight positive runs engaged it, ten of ten near-miss runs did not, and neither says anything about
  the description. With `SLASH_COMMAND_TOOL_CHAR_BUDGET=60000` every description was in the session: four of
  four positive cases and five of five near-misses, one run each. That 9/9 stands for sessions in which the
  full description is visible, not for the default with many skills.
