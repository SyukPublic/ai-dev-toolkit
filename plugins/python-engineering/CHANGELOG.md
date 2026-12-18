# Changelog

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
