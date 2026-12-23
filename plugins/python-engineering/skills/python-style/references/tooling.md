# Tools: ruff, mypy, pre-commit

Anything a tool can check belongs in a tool. The configuration below is a starting point for a project
that has none and wants one. Do not add it unasked, and never replace a project's configuration with
it. The skill's defaults are written so that this configuration does not contradict them.

## Contents

- [ruff](#ruff)
- [mypy](#mypy)
- [Other type checkers](#other-type-checkers)
- [pre-commit](#pre-commit)
- [Commands](#commands)
- [Bringing the tools into existing code](#bringing-the-tools-into-existing-code)

## ruff

One tool for linting, import sorting and formatting. In `pyproject.toml`:

```toml
[tool.ruff]
line-length = 88
target-version = "py312"  # the oldest Python the project supports

[tool.ruff.lint]
select = [
    "E", "W", "F",  # pycodestyle, pyflakes
    "I",            # import order
    "N",            # PEP 8 names
    "UP",           # syntax of the target version
    "B",            # bugbear: mutable defaults, loop variables in closures, ...
    "A",            # shadowed built-ins
    "C4", "SIM", "RET", "PIE", "PERF", "FURB",
    "DTZ",          # naive datetimes
    "S",            # bandit: shell=True, eval, pickle, ...
    "BLE",          # except Exception without re-raising or logging
    "ASYNC",        # blocking calls in coroutines
    "LOG", "G",     # logging
    "T20",          # print
    "PLE", "PLW",   # pylint errors and warnings
    "RUF",          # dangling asyncio tasks, mutable class defaults, ...
    "D",            # docstrings
]
ignore = [
    "D105", "D107",  # no docstrings for magic methods and __init__
]

[tool.ruff.lint.pydocstyle]
convention = "google"

[tool.ruff.lint.per-file-ignores]
"tests/**" = ["S101", "D"]  # pytest uses assert; tests need no docstrings
```

- An explicit `select` keeps the rule families the same across ruff versions; the defaults changed
  between releases. A family can still gain rules in a new release, so pin the ruff version, the same
  in CI and in pre-commit.
- `target-version` follows `requires-python` when that is set; set it here only if `pyproject.toml`
  has no `requires-python`.
- The rules that catch the defects of [review-checklist.md](review-checklist.md): `B006` (mutable
  default), `B023` (loop variable in a closure), `B005` (`strip` with a word), `S602`/`S604`
  (`shell=True`), `ASYNC251` (`time.sleep` in a coroutine), `RUF006` (task without a reference),
  `BLE001` and `S110` (`except Exception: pass`), `E722` (bare `except`), `DTZ005` (naive `now()`),
  `B904` (`raise` without `from` in `except`), `RUF012` (mutable class attribute).
- `# noqa: CODE` with the code and a reason, never a bare `# noqa`.
- Formatting: `ruff format`, which matches Black. Line length 88, double quotes, trailing commas kept.

## mypy

```toml
[tool.mypy]
python_version = "3.12"  # the oldest Python the project supports
strict = true
warn_unreachable = true
```

- `strict` turns on, among others, `disallow_untyped_defs`, `warn_return_any` and
  `no_implicit_reexport`.
- A library without type information gets a stub package (`types-requests`) or, if none exists, an
  override for that module only:

```toml
[[tool.mypy.overrides]]
module = ["legacy_vendor.*"]
ignore_missing_imports = true
```

## Other type checkers

pyright, ty and pyrefly check the same annotations. A project that uses one keeps it; do not add a
second checker. The codes in `# type: ignore[code]` are mypy's, and another checker does not read
them; whether it honours the comment at all is its own setting (pyright: `enableTypeIgnoreComments`).
To silence one rule of that checker, use its own comment (`# pyright: ignore[rule]`).

## pre-commit

```yaml
repos:
  - repo: https://github.com/astral-sh/ruff-pre-commit
    rev: v0.17.8  # pin, the same version as in CI; update with `pre-commit autoupdate`
    hooks:
      - id: ruff-check
        args: [--fix]
      - id: ruff-format
```

Type checking is slow on large code bases and needs the project's dependencies; run it in CI rather
than as a hook.

## Commands

```sh
ruff check path/          # lint
ruff check --fix path/    # apply the safe fixes
ruff format path/         # format
ruff format --check path/ # in CI: fail if not formatted
mypy path/
```

On the files changed since the last commit, staged or not, with deleted files left out. The names are
separated by NUL, so a path with a space stays one argument, and an empty list runs nothing instead of
checking the whole directory. New files that git does not track yet are not in the list.

```bash
set -o pipefail
git diff --name-only -z --diff-filter=ACMRT HEAD -- '*.py' '*.pyi' |
    xargs -0 -r ruff check --
```

- Without `pipefail` the pipeline's status is the last command's: when `git diff` fails (no commit
  yet, or not inside a repository), `xargs -r` gets no names, runs nothing and exits 0, a pass with
  nothing checked. With it, the git failure comes through (128).
- A non-zero status from `xargs` does not say which: ruff exits 1 for findings and 2 for an error such
  as a configuration it cannot read, and `xargs` reports both as 123. Read the output, or run
  `ruff check` directly where the two must be told apart.
- Measured with bash 5.2, git 2.43, GNU xargs 4.9 and ruff 0.17 on Ubuntu 24.04.

## Bringing the tools into existing code

- **Formatting first, in a commit of its own**, with nothing else in it. List that commit in
  `.git-blame-ignore-revs`: GitHub skips it in its blame view, and locally
  `git config blame.ignoreRevsFile .git-blame-ignore-revs` does the same.
- Lint: start with the defect families (`F`, `B`, `S`, `ASYNC`, `BLE`, `E722`) and add the style
  families later. `ruff check --add-noqa` marks the existing findings so that only new code must be
  clean; remove the markers as files are touched.
- Types: `strict = true` for new packages, and per-module overrides with `ignore_errors = true` for the
  old ones, removed one module at a time. Annotating an old module is a change of its own, never a side
  effect of a fix.
