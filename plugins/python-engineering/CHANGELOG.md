# Changelog

## 1.2.1 - 2026-12-24

- "Exit codes of a check" in `errors-and-resources.md` points to `verification-engineering:check-procedures`,
  if it is installed, for the procedure around the program: a script, a run-book, a CI step, and what its
  PASS rests on. No requirement, no dependency; the rules on exit codes are unchanged.

## 1.2.0 - 2026-12-24

Programs that check something and publish what they found. New sections in `errors-and-resources.md`,
three rules in `SKILL.md`, four rows in the review checklist.

- **Exit codes of a check.** Where the project has no contract: 0 checked and right, 1 checked and
  wrong, 2 not checked. An uncaught exception ends Python with 1, and so does `sys.exit("message")`, so
  a broken check reads as a finding: the entry point catches `Exception` around the whole of `main()`,
  logs the traceback and returns 2. The caller takes every other code for "not checked" (120 when the
  output cannot be flushed at exit).
- **Publishing without replacing.** `os.replace()` stays the way for a target that may be overwritten.
  Where an earlier file must survive: a temporary file in the same directory, flush, `fsync`, close,
  `os.link()`, remove the temporary name. The link is the moment of publication: a failure before it
  leaves nothing and prints no verdict, a failure after it is a warning with the path left behind. It
  needs hard links, and nothing is promised about a power cut. Both ways: `mkstemp` creates the file
  with mode 0600, and the published file keeps it.
- **Undoing a half-done operation.** Remove only what this run created, go on when one removal fails,
  raise the first error with notes on what is left. `contextlib.ExitStack` runs every callback too, but
  an error in one replaces the first.
- **Binary records.** Check a declared length against its limit before reading, and what was read
  against what was declared. A short complete record, a record whose writer stored only part of the
  data, and a cut or damaged file are three different results. A numeric limit says who set it and what
  it protects.

Checked: every example runs on CPython 3.12.16 and 3.15.3 and passes `mypy --strict`, `ruff check` and
`ruff format`; the new failure paths (a target that exists, a link that fails, a temporary name that
cannot be removed, a removal that fails during an undo, an exception nobody foresaw) are provoked and
arrive on both. `EXDEV` for a link across file systems was measured; nothing was tested under a power
cut or on a network file system.

Evals on `claude-haiku-4-5`, 1.1.0 text against 1.2.0; a new case passes only with every one of its
practices. Publishing 0/3 and 4/6 (one miss loaded another skill, one printed the verdict although
nothing was published), binary records 0/3 (two of the three ran out of turns) and 3/3, an unforeseen
exception in a check tool 0/3 and 5/5. No confirmed regressions were identified: the review of
`ast.literal_eval`, red in the single regression run, is 7/15 with the old text and 6/16 with the new
one, and the case about newer Python features failed only in the two practices already recorded as
limits of this model.

## 1.1.0 - 2026-12-23

- **`exists()`, `is_file()`, `is_dir()` and `is_symlink()` changed in 3.14** (`errors-and-resources.md`):
  on 3.12 and 3.13 they return `False` only for the errors that mean "not there" and raise any other
  `OSError`; from 3.14 they return `False` for any `OSError`, so an error 3.13 reported is lost. Read
  from each version's `pathlib` source and measured with a path behind a directory the user may not
  search (`PermissionError` on 3.12.16 and 3.13.18, `False` on 3.14.11 and 3.15.3). Where the reason
  changes what happens next, ask with `stat()` (the object, following a link) or `lstat()` (the entry
  itself) and let other errors through; when the file is read next anyway, read it and catch
  `FileNotFoundError` (no gap between check and read); where a `False` is harmless, `exists()` stays. A new example,
  `entry_exists()`, shows the error reaching the caller.
- `SKILL.md` and `errors-and-resources.md` point scripts that create, reuse or remove a venv, lock
  files, wheels for another interpreter and environment reports to
  `build-engineering:build-dependencies`, if it is installed. The description is unchanged and no
  plugin is required.

## 1.0.4 - 2026-12-23

- **Fix: the `git diff | xargs ruff check` example in `tooling.md` passed when nothing was checked.**
  Without `pipefail` a failing `git diff` (no commit yet, or outside a repository) left `xargs -r`
  with no names, and the pipeline exited 0. The example sets `pipefail` (the git failure then comes
  through as 128) and says that `xargs` reports ruff's findings (1) and its errors (2) both as 123.
  Measured with bash 5.2, git 2.43, GNU xargs 4.9 and ruff 0.17.

## 1.0.3 - 2026-12-19

Weaknesses of `claude-haiku-4-5` with the skill that had been there since 1.0.0. In each one the model
found the right place and stated a wrong consequence of its own.

- Money: `SKILL.md` now says that `Decimal * float` raises `TypeError` and that a float which arrives
  is converted with `Decimal(str(x))`; the review checklist says the same. Haiku had reported the
  mixed product in `total()` as a "loss of precision", so the review with project rules failed in
  every run. On the same day, 5 runs each: 0/5 with the 1.0.2 text; with this rule 11 of 13 runs over
  three series.
- Python 3.12: an f-string may reuse its own quotes and hold a backslash inside `{}` (PEP 701). Haiku
  had called such an f-string a syntax error and rewritten it. It now keeps it in 7 of 8 runs over
  two series, against 1 of 5 with the 1.0.2 text.
- The `What is not 3.12` table gives the consequence of the two 3.14 forms on older versions:
  `NameError` on import for an unquoted annotation that names a class defined further down, and
  `SyntaxError` for `except A, B:`.
- Known limit, not fixed: haiku never reports the unquoted forward reference in the version case (0 of
  27 runs, through five texts, one of them a bullet with its own example, which was taken out again
  because it changed nothing); `claude-sonnet-5` reports it in 8 of 9. Haiku also tends to call
  `except A, B:` "Python 2 syntax" instead of 3.14.
- Evals: the grounding gate of the review without project rules looked for the names `add_order` and
  `schedule_reports`, but the skill asks for `file:line`, and a review written that way does not name
  `schedule_reports`. The gate stopped 7 haiku reviews before the judge, 2 of them on 1.0.0. Judged
  afterwards, each of the 7 passes all six practices, so that case had understated haiku since 1.0.0.
  Each slot now also takes `batches` or `lambda`. Of the 24 recorded reviews, the new gate stops 2,
  both without the skill and both missing the lambda bug.
- Checked: the reference checker passes (3.12 and 3.15, `mypy --strict`, ruff), with the two 3.14
  forms and `Decimal * float` added to its version checks on 3.12-3.15. All eight cases with this text
  on haiku, 3 runs each: the other cases score as before. On `claude-sonnet-5`, 3 runs each, both
  changed cases pass 3/3.

## 1.0.2 - 2026-12-19

The restraint problem left open in 1.0.1.

- With the skill, `claude-haiku-4-5` annotated the one function it fixed in old-style code in about
  half the runs; without the skill it never did. In the eval's file two functions carry type comments,
  so the model read the file as annotated and "an old file without annotations" did not apply.
  `SKILL.md` and `interfaces-and-types.md` now say that a function you fix in existing code keeps the
  form of its signature: no annotation or type comment it did not have, whatever the rest of the file
  has, and type comments stay type comments. A newer form gets one sentence, without code, as a
  separate change; in 1.0.1 "a separate suggestion" came back as an optional block holding the
  annotated function.
- The restraint eval case now needs all four practices. At 0.6 it passed runs that annotated the
  function. Its third practice now says that showing the fixed function alone passes, because a judge
  once failed exactly that answer.
- Measured on `claude-haiku-4-5` the same day, 5 runs each. The restraint case passes 5/5 with this
  text, 2/5 with the 1.0.1 text and 3/3 without the skill. In 13 runs with the new rule (three series,
  two wordings) the model added no annotation. The `ast.literal_eval` case did not move: 4 of 8 runs
  pass with either text. All eight cases with this text, 3 runs each: the other cases score as they did
  on 1.0.0 and 1.0.1. Two weaknesses known since 1.0.0 remain: `Decimal * float` in the review with
  project rules, and `except A, B:` and the forward reference in the version case. On
  `claude-sonnet-5`, 3 runs each: the restraint case passes 3/3, and the new-project case still
  annotates every signature (3/3).

## 1.0.1 - 2026-12-19

Fixes from an external audit of 1.0.0. Every defect below was reproduced on CPython 3.12.16 and 3.15.3
before it was fixed, and a test of its failure path now fails on the 1.0.0 text and passes on this one.

- Five examples passed every tool and were still wrong. `Flusher` (`concurrency.md`) lost the error of
  a background task that ended before `close()`; its callback now reads every result, `close()`
  refuses new tasks, waits for the rest and raises the failures as a group, and the text says when a
  `TaskGroup` is the simpler answer. The thread-pool example dropped every future, so a thousand
  failed calls looked like success; it now calls `result()` on each. `parse_order` accepted a JSON
  `true` as an amount (`bool` is an `int`) and quoted the request body in its error.
  `MalformedRateError` could not be copied or unpickled, so a process pool could not return it; it
  now passes its arguments to `super().__init__()` and builds the message in `__str__`.
  `write_atomically` let a failed clean-up replace the error that stopped the write; the clean-up
  error is now a note on the original.
- Outside input: `ast.literal_eval` was listed among the parsers that are safe for outside data. It
  runs no code, but a short input can exhaust memory, the CPU or the C stack; it is now named with
  `eval` and `pickle.loads` (`SKILL.md`, `errors-and-resources.md`, the review checklist), with the
  parser of the format, a size limit and a check of every field instead.
- Messages: an exception message names the field, the line and the expected form, and quotes outside
  data only from a field that is safe to show; it was "name the value with `!r`". A secret goes to a
  subprocess through its environment or standard input, not its arguments.
- `TYPE_CHECKING`: before 3.14, an unquoted annotation that uses a name imported only for type
  checking raises `NameError` when the module is imported. `SKILL.md` and `interfaces-and-types.md` now
  say to quote it or use `from __future__ import annotations`.
- Resources: a `with` must release what it opened; `with sqlite3.connect()` only ends a transaction
  (`contextlib.closing()`, with an example). Close only what you opened.
- Versions: when two sources of the oldest Python disagree (`requires-python` and the image or the CI
  matrix), name both and write for the older one. `TaskGroup` cancels the other tasks and `gather`
  does not, so they are not interchangeable; `wait_for()` stays right for a single awaitable.
- Stub files: a short section on `.pyi` (what a stub holds, matching the module, re-exports, ruff's
  `PYI` rules), a question in the review checklist, and no docstrings required in a stub.
- Corrections: `get_event_loop()` raises since 3.14 when no current loop has been set, not when none
  is running; UTF-8 mode on 3.15 can be turned off with `-X utf8=0`; `\d` matches Unicode decimal
  digits; a frozen dataclass is hashable only if its fields are; naive and aware datetimes raise on
  ordering but compare unequal with `==`; `math.isclose` needs `abs_tol` near zero; `float()` accepts
  `nan`, which `parse_timeout` now rejects; `first_visits` keeps a repeated path once; the CLI example
  read its own fixed arguments instead of the command line; `uuid4()` is not ordered by time and
  `MappingProxyType` shows changes to its dict; the comprehension rule and its replacement for
  `[*part for part in parts]` contradicted each other; a pinned ruff `select` does not pin the rules
  in a family; mypy's codes in `# type: ignore[code]` mean nothing to other checkers; the command for
  changed files broke on spaces, deleted files and staged changes; a review says "run the project's
  formatter", not "run ruff format".
- The claim about checking was not exact. 1.0.0 said every example passes ruff with the configuration
  in `tooling.md`; it does as a file under `tests/`, where that configuration turns off the docstring
  rules and `S101`, and that is how the examples were checked. The references and the README now say
  so.
- `${CLAUDE_SKILL_DIR}` in the links of `SKILL.md` stays: it is how this marketplace's skills reach
  their references, and the skill is written for Claude Code.
- Checked: all 24 examples on CPython 3.12.16 and 3.15.3 with assertions on, `mypy --strict` (mypy
  2.5.0), `ruff check` and `ruff format --check` (ruff 0.17.8); 21 tests of failure paths, 14 of which
  fail on the 1.0.0 text; the changed version claims on 3.12, 3.13, 3.14 and 3.15.
- Two new eval cases, 3 runs each, with → without the skill:
  - A review of a request handler that calls `ast.literal_eval` safe and quotes the body in its error:
    `claude-haiku-4-5` 2/3 → 0/3 (without the skill it called `literal_eval` the right tool in every
    run), `claude-sonnet-5` 3/3 → 2/3 (it knows the risk; without the skill it once kept
    `literal_eval`).
  - A batching task in a project whose `pyproject.toml` says 3.12 and whose Dockerfile runs 3.11:
    `claude-haiku-4-5` 3/3 → 0/3 (it named the conflict in no run without the skill),
    `claude-sonnet-5` 3/3 → 3/3.
- The restraint case ("fixes one bug in old-style code") on `claude-haiku-4-5`: 5 of 6 runs with this
  text, 3/3 without the skill, and 1/3 with the 1.0.0 text on the same day, so the 3/3 that 1.0.0
  reported did not hold. With either text haiku still adds annotations to the one function it fixes in
  about half the runs; without the skill it never does. Left open for a later release.

## 1.0.0 - 2026-12-18

Initial release.

- `python-style` skill: general Python style, targeting Python 3.12 and newer. The always-loaded
  `SKILL.md` holds the order of authority (the project's decisions, its tools, the surrounding code,
  then the defaults of the skill), the defaults for a project without rules, a section for what needs
  3.11 or 3.12, a table of what is newer than 3.12 with a replacement for each, a review format and the
  closing checks. Six `references/` files are read on demand: `interfaces-and-types.md`,
  `errors-and-resources.md`, `concurrency.md`, `python-versions.md`, `review-checklist.md` and
  `tooling.md` (starting points for ruff and mypy).
- Defaults follow PEP 8 with a line length of 88, and the Google Python Style Guide for docstrings.
  Importing names is allowed and `staticmethod` is not banned, unlike in that guide. Annotations are
  required in new code, never added to old code in passing.
- For a project on 3.10 or 3.11 the skill leaves its 3.12 section out, in code and in advice.
- No scripts, no hooks, no MCP servers, no dependencies.
- Checked: every example in the references runs on CPython 3.12 and 3.15 and passes `mypy --strict` and
  ruff with the configuration in `tooling.md`, except those marked `BAD`. Every feature named as newer
  than 3.12 runs on its version and fails on the one before.
- Measured with the six content cases of the marketplace's evals, 3 runs per case, without → with the
  skill. The cases check rules the skill states, so they show that the rules are applied, not that they
  are complete.
  - `claude-sonnet-5`: 17/18 → 18/18. Sonnet finds the planted defects and keeps a project's own rules
    by itself. What it lacks is Python 3.15: without the skill it took `frozendict` for a name that
    exists in no version and left it in code that must run on 3.12 (0/3 right); with the skill 3/3. In a
    new project the docstrings now follow one format every time (0/3 → 3/3).
  - `claude-haiku-4-5`: 8/18 → 11/18. It now recognises most features that are newer than 3.12 (four of
    six from 0/3 to 3/3 or 2/3) and checks a port before `int()` (0/3 → 3/3). With or without the skill
    it misses the lost last batch and the `Decimal * float` in a review of a project with its own rules.
  - A draft did harm, and only the arm without the skill showed it: asked to fix one function, Haiku
    rewrote and annotated its neighbours too (changes only the faulty function: 3/3 without the skill,
    1/3 with the draft). A closing check, "a fix shows the changed function and keeps the form of the
    file", brought it back to 3/3.
  - Activation on `claude-sonnet-5`: 6/6 Python prompts engage the skill; 9/9 near misses (a dependency
    conflict, a pandas question, a TypeScript question about errors) do not. The C++ style skill's own
    trigger suite stays at 5/5 with the new skill next to it.
