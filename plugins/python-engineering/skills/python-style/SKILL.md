---
name: python-style
description: "General style for Python, targeting Python 3.12 and newer: naming, imports, type annotations, function and class interfaces, dataclasses and TypedDict, exceptions, files and other resources, asyncio and threads, docstrings, ruff and mypy configuration. Use whenever Python code is written, extended, refactored, modernized or reviewed (.py, .pyi), and for questions such as Optional or X | None, dataclass or TypedDict, how to handle an exception, or whether a feature exists in a given Python version, even if nobody says 'style'. The project's own rules come first. NOT for installing packages or resolving dependency conflicts (pip, uv, Poetry, conda), the API of a library or framework (Django, FastAPI, pandas, NumPy), choosing or setting up a test framework, software architecture, or other languages."
---

# Python Style

Write Python whose types, errors and resources can be read from the code, in the style the project
already has. Layout is the formatter's job; this skill covers what a formatter cannot decide.

## Who decides

Take each question to the first level that answers it:

1. **The project's decisions**: coding rules in `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` or a
   style document, accepted decision records, and `requires-python` in `pyproject.toml`.
2. **The project's tools**: `[tool.ruff]` (its `line-length`, `select`, `target-version` and the
   pydocstyle `convention` are rules), the mypy or pyright configuration, pre-commit hooks.
3. **The code around the change**: this file first, then this package.
4. **The defaults below.**

Code that follows levels 1-3 is right, even where it differs from a default: do not report it, and
do not mix a default into it. No level makes these acceptable: an error that is silently lost, a
mutable default shared between calls, a resource that is never closed, a data race, or a command,
query or `eval` built from outside data. Report those whoever approved them.

## Before writing

- **Find the oldest Python the code must run on**: `requires-python`, the ruff `target-version`,
  the mypy `python_version`, the CI matrix, the `python:` image. Code and advice must work on that
  version. If it is older than 3.12, skip the section "With Python 3.12". Do not raise it on your own.
  If two sources disagree (`requires-python` says 3.12, the image runs 3.11), name both and write
  for the older one.
- **Read a neighbouring file** for naming, imports, docstring format, error handling and how paths
  and text are handled.
- If you cannot see these, state the assumption in one line and go on.
- **Change only what the task needs.** A fix changes the lines the bug needs, and the function keeps
  the form of its signature: no annotation or type comment it did not have, even where the rest of
  the file has them and the project's Python would allow it. Do not reformat, rename, annotate or
  modernize other lines. Name a newer form in one sentence at the end, without code, as a separate
  change. Renaming a public name is an API change.

| Task | Read |
| --- | --- |
| Parameters, return values, annotations, dataclasses, classes, modules, stub files (`.pyi`), docstrings | [references/interfaces-and-types.md](${CLAUDE_SKILL_DIR}/references/interfaces-and-types.md) |
| Exceptions, logging, files, publishing a result, clean-up, exit codes, subprocesses, time, money, parsing outside input and binary records | [references/errors-and-resources.md](${CLAUDE_SKILL_DIR}/references/errors-and-resources.md) |
| asyncio, threads, processes | [references/concurrency.md](${CLAUDE_SKILL_DIR}/references/concurrency.md) |
| What each Python version adds, and what to use on an older one | [references/python-versions.md](${CLAUDE_SKILL_DIR}/references/python-versions.md) |
| Review Python code | [references/review-checklist.md](${CLAUDE_SKILL_DIR}/references/review-checklist.md) |
| Set up or change ruff, mypy, pre-commit | [references/tooling.md](${CLAUDE_SKILL_DIR}/references/tooling.md) |

Scripts that create, reuse or remove a venv, lock files, wheels for another interpreter and reports
on the environment are not this skill's subject: use `build-engineering:build-dependencies` for them,
if it is installed.

For a small edit the defaults below are enough.

## Defaults

Only for what levels 1-3 leave open. They fit Python 3.10 and newer; what needs 3.11 or 3.12 has its
own section below.

### Naming and layout

| What | Form | Example |
| --- | --- | --- |
| Module, package | short `snake_case` | `rate_table.py` |
| Class, type alias, type variable | `CapWords` | `RateTable`, `KeyT` |
| Exception | `CapWords` ending in `Error` | `MalformedLineError` |
| Function, method, variable, parameter | `snake_case` | `load_rates()`, `per_unit` |
| Constant at module level | `UPPER_SNAKE` | `MAX_BATCH` |
| Internal to a module or class | leading underscore | `_parse_line()`, `self._rates` |

- Layout is what `ruff format` produces: 88 columns, double quotes. Do not hand-format.
- Put the unit in the name or in the type: `timeout_s: float`, `delay: timedelta`, not `timeout`.

### Imports

- Absolute imports, in three groups: standard library, third party, the project. Importing a name
  (`from decimal import Decimal`) is fine. No `import *`.
- A module does no work at import time beyond definitions: no I/O, no network, no logging setup.
- An import needed only for an annotation and causing a cycle goes under `if TYPE_CHECKING:`. Until
  3.14 annotations are evaluated when `def` runs: quote the ones that use that name, or put
  `from __future__ import annotations` at the top, or importing the module raises `NameError`.

### Functions and interfaces

- **No mutable default arguments.** Use `None` and create the object inside the function.
- **Options after `*`**: `def connect(host: str, *, timeout_s: float = 10.0, retries: int = 3)`.
  A `bool` parameter is always keyword-only.
- Accept the most general type you use (`Iterable[str]`, `Mapping[str, int]` from
  `collections.abc`), return a concrete one (`list[str]`, `dict[str, int]`).
- Return results, do not fill a parameter. Several values: a `NamedTuple` or a dataclass, not a tuple
  of more than two. `None` means "absent", never "failed".

### Types

- Annotate every signature in new code. In existing code, a function you fix keeps the form of its
  signature, and nothing else is annotated in passing; type comments stay type comments.
- `X | None`, `list[str]`, `dict[str, int]`; abstract types from `collections.abc`. Not
  `typing.Optional`, `List`, `Dict` in new code.
- `Any` only where data enters from outside, and narrow it at once; `object` for "anything at all".
  `cast()` and `# type: ignore[code]` carry a comment why.
- Data shapes: a `@dataclass(frozen=True, slots=True)` for a value; a `TypedDict` for JSON-shaped
  data that stays a dict; an `Enum` instead of a set of string constants; a `Protocol` for an
  interface callers implement. Pydantic only where the project already has it.

### Errors

- **Exceptions are the mechanism.** A misuse raises `ValueError` or `TypeError`. A module whose
  callers must tell failures apart gets its own exception classes, with a common base.
- An expected absence returns `None` (like `dict.get`) when it is common, or raises `KeyError` /
  `LookupError` when it is a surprise. Result objects only by a project decision.
- A message says what is wrong and what was expected: the field, the line, the form. It quotes
  outside data only from a field that is safe to show; never a request body, a token or personal
  data, which `logger.exception` carries into the log.
- Catch the narrowest exception, around the smallest block. Translate with
  `raise NewError(...) from err`; re-raise with a bare `raise`.
- **No bare `except:`; `except Exception` only at an isolation boundary** (a worker loop, a request
  handler, the entry of a thread or of a checking program), where it logs the traceback
  (`logger.exception`) and goes on. An `except` that passes silently is a finding.
- `assert` only for internal invariants: `python -O` removes it. Never to validate input.
- **A program that checks something ends in one of three ways**, unless the project has another
  contract: 0 checked and right, 1 checked and wrong, 2 not checked. An uncaught exception exits with
  1, so the entry point puts `except Exception` around the whole of `main()`, not only around the
  reading, logs the traceback and returns 2.
- Libraries log through `logging.getLogger(__name__)` with `%s` arguments, never `print`, and never
  configure logging.

### Resources and outside data

- Every file, lock, socket, connection and temporary directory is opened in a `with` that releases
  it. `with sqlite3.connect(...)` only ends a transaction; `contextlib.closing()` closes the
  connection. Close only what you opened.
- Text files: `open(path, encoding="utf-8")`. Before 3.15 the default is the locale's encoding
  (cp1252 on many Windows machines), and on 3.15 UTF-8 mode can be turned off.
- A file others read is written under a temporary name in its directory, closed, and then published in
  one step: `os.replace()` where it may overwrite, `os.link()` where an earlier file must survive.
- After a failure undo only what this run created, go on when one removal fails, and raise the first
  error.
- `subprocess.run([...], check=True, timeout=...)` with an argument list. Never `shell=True` with
  data in the command. SQL with parameters, never with formatting.
- Never `eval`, `exec`, `pickle.loads`, `yaml.load` or `ast.literal_eval` on data from outside:
  `literal_eval` runs no code, but a short input can exhaust memory or the stack. Use the parser of
  the format (`json.loads`), limit the size of the input, and check every field after parsing.
- **Check outside text before `int()`**: for unsigned ASCII digits, `text.isascii() and
  text.isdigit()`, or a pattern with `[0-9]`. `int()` alone also accepts `" 42"`, `"+42"`, `"4_2"`
  and non-ASCII digits, and `\d` matches every Unicode decimal digit.
- Money in `decimal.Decimal`, never `float`, and never both in one expression: `Decimal * float`
  raises `TypeError`. A float that arrives is converted with `Decimal(str(x))`.
- Time: aware datetimes (`datetime.now(timezone.utc)`); `time.monotonic()` for durations.

### Idioms

- `is None` / `is not None`; `==` for every value, never `is` for strings or numbers.
- f-strings for text, except in logging calls.
- `removeprefix` / `removesuffix` for a fixed part; `strip` takes a set of characters.
- A comprehension has one `for` and at most one condition; more is a loop.
- Never change a list or dict while iterating it; iterate over a copy (`list(d)`).
- A lambda or inner function created in a loop sees the loop variable's last value; bind it
  (`functools.partial`, or a default argument).
- `enumerate`, `zip(..., strict=True)`, `dict.items()` instead of index arithmetic.
- `pathlib.Path` in new code; a file that uses `os.path` keeps it.

### Classes

- A `@dataclass` instead of hand-written `__init__`, `__eq__` and `__repr__`.
- No mutable class attribute used as instance state (`items = []` in the class body).
- `@property` only for cheap, side-effect-free values. `@classmethod` for alternative constructors;
  a module-level function instead of a `@staticmethod`.
- Composition before inheritance. An overriding method keeps the signature of its base.

### Concurrency

- In a coroutine nothing blocks: no `time.sleep`, no blocking I/O or CPU work. Use
  `await asyncio.sleep()` and `asyncio.to_thread()`.
- Keep a reference to every task you create, and await it. Never swallow `asyncio.CancelledError`.
- State shared between threads is changed under a `threading.Lock` used with `with`. Do not count on
  the GIL: free-threaded builds exist.

### Docstrings and comments

- Google style: a summary line, then `Args:`, `Returns:` (or `Yields:`) and `Raises:` sections.
  Types live in the signature, not in the docstring.
- Every public module, class and function has one; a `.pyi` stub needs none. Comments say why, not
  what.

## With Python 3.12

Skip this section if the project must also run on Python 3.11 or older.

- `class Box[T]:` and `def first[T](items: Sequence[T]) -> T:` instead of `TypeVar`; a
  `type Name = ...` statement for an alias.
- `@typing.override` on every method that overrides one.
- `typing.Self` for methods returning their own class.
- `asyncio.TaskGroup` instead of loose `create_task` for tasks that succeed or fail together: when
  one fails it cancels the rest, which `gather` does not. Where the others must go on,
  `gather(..., return_exceptions=True)`. `asyncio.timeout()` around a block of awaits; `wait_for()`
  is still right for a single one.
- `itertools.batched`, `tomllib`, `enum.StrEnum`, `datetime.UTC`.
- An f-string may reuse its own quotes and hold a backslash inside `{}`: `f"{"\t".join(cells)}"`.
- `ExceptionGroup` and `except*` only where tasks really fail together.

### What is not 3.12

These are newer. A project whose oldest Python is 3.12 cannot use them, even if they run on the
developer's machine.

| Do not use | Since | On 3.12 use |
| --- | --- | --- |
| `warnings.deprecated` | 3.13 | `typing_extensions.deprecated` |
| `typing.TypeIs`, `typing.ReadOnly`, type parameter defaults (`[T = int]`) | 3.13 | the `typing_extensions` versions |
| `copy.replace()` | 3.13 | `dataclasses.replace()` |
| an annotation naming a class defined further down, unquoted (a dataclass field, a parameter) | 3.14 | quote it, or `from __future__ import annotations`; before 3.14 importing the module raises `NameError` |
| `except A, B:` without parentheses | 3.14 | `except (A, B):`; before 3.14 it is a `SyntaxError` |
| t-strings (`t"..."`), `string.templatelib` | 3.14 | an f-string, or a function that escapes its arguments |
| `uuid.uuid7()`, `compression.zstd`, `Path.copy()`, `Path.move()` | 3.14 | `uuid.uuid4()` (random, not ordered by time); a third-party package; `shutil.copy2()`, `shutil.move()` |
| `lazy import` | 3.15 | an ordinary import, or one inside the function |
| `frozendict` | 3.15 | `types.MappingProxyType` (a read-only view: changes to the dict behind it show), or a `dict` nobody changes |
| `sentinel()` | 3.15 | a module-level `_MISSING = object()` |
| `[*part for part in parts]` | 3.15 | `list(itertools.chain.from_iterable(parts))` |
| relying on UTF-8 as the default encoding | 3.15 | `encoding="utf-8"` |

## Review

Report in this order, each with `file:line`, the consequence, the fix, and the rule it rests on (the
project's rule, a PEP, a ruff rule code, or "default of this skill"):

1. **Defects**: wrong results, crashes, lost errors, shared mutable state, leaks, races, blocking in a
   coroutine, injection.
2. **Interface**: easy to misuse, hides failure, types that lie.
3. **Style**: breaks a project rule, or a default where the project has none. One finding per
   pattern, not per line.

Leave out what the formatter fixes (one line: "run the project's formatter") and what levels 1-3
decide. Few findings, or none, is a valid result. Do not fill the list with taste.

## Before you answer

Go through the code **and the advice** you are about to give, fixes in a review included:

- **Does every name exist in the oldest Python the project supports?** For 3.10 write a `TypeVar`,
  not `class Box[T]`, and `asyncio.wait_for()`, not `asyncio.timeout()`. Compare with the table above.
  Do not offer the newer name as an alternative.
- **Does every signature follow the project's rules?** Where functions return a result object, the
  fix does too; where docstrings use reST fields or imports name modules, so does your code. Do not
  offer the skill's default as an alternative.
- **Is every changed line needed by the task?** A fix shows the changed function, not the file, in
  the form it had: no annotation or type comment it did not have, and `os.path`, `%` formatting and
  type comments where the file uses them. A newer form is at most one sentence, in words, offered as
  a separate change.

Before you say it is done:

- The project's linter, formatter check and type checker on the changed files (`ruff check`,
  `ruff format --check`, mypy where the project uses them); the tests passed.
- If one of these did not run, say so. Do not present it as passed.

## Sources

- PEP 8 and PEP 257 (public domain): https://peps.python.org/pep-0008/
- Google Python Style Guide: https://google.github.io/styleguide/pyguide.html. The docstring format
  follows it. It is stricter elsewhere: it imports modules only and bans `staticmethod`; a project
  that follows it has decided so, and level 1 applies.
- What's New in Python: https://docs.python.org/3/whatsnew/
- Ruff rules: https://docs.astral.sh/ruff/rules/
