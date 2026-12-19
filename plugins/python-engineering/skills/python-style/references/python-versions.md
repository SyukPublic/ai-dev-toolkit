# Python versions: what each adds, and what to use on an older one

The code must run on the **oldest** Python the project supports. A feature that runs on the
developer's machine proves nothing about that version.

## Contents

- [Finding the oldest version](#finding-the-oldest-version)
- [Support status](#support-status)
- [What each version adds](#what-each-version-adds)
- [Backports](#backports)
- [Changes that break code when moving up](#changes-that-break-code-when-moving-up)

## Finding the oldest version

Look in this order; the first that answers wins:

1. `requires-python` in `pyproject.toml` (`">=3.10"` means 3.10).
2. The `Programming Language :: Python :: 3.x` classifiers, the CI test matrix, the `FROM python:3.x`
   line of the Dockerfile, the runtime of a serverless function.
3. `target-version` of ruff, `python_version` of mypy, `pythonVersion` of pyright.

`.python-version` names the interpreter a developer uses, not the oldest one the code supports. If
nothing answers, say which version you assumed.

The first answer can hide a conflict, so look at the others too. If they disagree
(`requires-python = ">=3.12"`, but the CI matrix or the image the code runs in has 3.11), name both
sources and do not pick one silently: write for the older one, or hold back only the change that
needs the newer one, and ask what the image is for. A `target-version` of a linter alone does not
prove that the code runs on that Python.

## Support status

From the release schedule of the Python developers, as of December 2026:

| Version | Released | Status | End of life |
| --- | --- | --- | --- |
| 3.10 | October 2021 | end of life | 1 October 2026 |
| 3.11 | October 2022 | security fixes only | October 2027 |
| 3.12 | October 2023 | security fixes only | October 2028 |
| 3.13 | October 2024 | security fixes only | October 2029 |
| 3.14 | October 2025 | bug fixes | October 2030 |
| 3.15 | October 2026 | bug fixes | October 2031 |

A project that supports a version past its end of life has a reason (an appliance, a customer, a
distribution). Do not argue with it in a review.

## What each version adds

Only what changes how code is written. The rows of 3.13 to 3.15 were run on their version and on the
one before; the 3.12 rows on 3.12, with mypy's data about the standard library confirming that the
3.11 and 3.12 names are missing on the version before; the 3.10 rows on 3.10.

### 3.10

| Feature | Before 3.10 |
| --- | --- |
| `X \| Y` and `X \| None` in annotations evaluated at runtime | `Union[X, Y]`, `Optional[X]` |
| `match` statement | `if` / `elif` |
| `zip(..., strict=True)` | compare the lengths first |
| `@dataclass(slots=True, kw_only=True)` | `__slots__` by hand |
| `typing.ParamSpec`, `TypeAlias`, `TypeGuard` | `typing_extensions` |

### 3.11

| Feature | Before 3.11 |
| --- | --- |
| `typing.Self` | a `TypeVar` bound to the class, or `typing_extensions.Self` |
| `asyncio.TaskGroup`, `asyncio.timeout()` | `asyncio.gather()` with kept task references (it does not cancel the others when one fails); `asyncio.wait_for()` |
| `ExceptionGroup`, `except*` | collect the errors yourself |
| `exception.add_note()` | wrap in a new exception with `from` |
| `tomllib` | the third-party `tomli` |
| `enum.StrEnum` | `class Color(str, Enum)` |
| `datetime.UTC` | `datetime.timezone.utc` |
| `typing.assert_never`, `LiteralString`, `Required`, `NotRequired` | `typing_extensions` |

### 3.12

| Feature | Before 3.12 |
| --- | --- |
| `class Box[T]:`, `def first[T](...)` | `T = TypeVar("T")` and `Generic[T]` |
| `type Pair = tuple[int, int]` | `Pair: TypeAlias = tuple[int, int]` |
| `@typing.override` | `typing_extensions.override` |
| `itertools.batched()` | slices in a loop: `items[i : i + size]` for `i` in `range(0, len(items), size)` |
| the same quote, and a backslash, inside an f-string expression | a variable before the f-string |
| `Path.walk()` | `os.walk()` |

### 3.13

| Feature | Before 3.13 |
| --- | --- |
| `warnings.deprecated` | `typing_extensions.deprecated` |
| `typing.TypeIs`, `typing.ReadOnly` | `typing_extensions` |
| type parameter defaults: `class Box[T = int]` | `typing_extensions.TypeVar("T", default=int)` |
| `copy.replace()` | `dataclasses.replace()`, `namedtuple._replace()` |
| `itertools.batched(..., strict=True)` | check the length of the last batch |
| `asyncio.Queue.shutdown()`, `queue.Queue.shutdown()` | a sentinel item that tells consumers to stop |

### 3.14

| Feature | Before 3.14 |
| --- | --- |
| annotations evaluated lazily: an unquoted name of a class defined further down works | quote it, or `from __future__ import annotations` at the top of the module |
| `except A, B:` without parentheses (no `as`) | `except (A, B):` |
| t-strings: `t"..."` gives a `string.templatelib.Template` | an f-string, or a function that escapes its arguments |
| `annotationlib.get_annotations()` | `inspect.get_annotations()` |
| `uuid.uuid7()` | `uuid.uuid4()`, or a third-party package if the IDs must sort by time |
| `compression.zstd` | the third-party `zstandard` |
| `Path.copy()`, `Path.move()` | `shutil.copy2()`, `shutil.move()` |
| `map(..., strict=True)` | `zip(..., strict=True)` first |

### 3.15

| Feature | Before 3.15 |
| --- | --- |
| `lazy import x` | an ordinary import, or an import inside the function that needs it |
| `frozendict` | `types.MappingProxyType` (a read-only view: changes to the dict behind it show), or a `dict` nobody changes |
| `sentinel("MISSING")` | `_MISSING = object()` at module level |
| `[*part for part in parts]` | `list(itertools.chain.from_iterable(parts))` |
| UTF-8 mode is on by default, so `open()` without `encoding` reads UTF-8; `-X utf8=0` or `PYTHONUTF8=0` turns it off | pass `encoding="utf-8"` |
| `re.prefixmatch()` | `re.match()`, which stays |

## Backports

`typing_extensions` carries the newer `typing` names (`Self`, `override`, `TypeIs`, `ReadOnly`,
`deprecated`, `TypeVar` with `default`) for older versions. Use it only if the project already depends
on it, or the dependency is accepted; then import from it, not from `typing`. Type checkers know both.

## Changes that break code when moving up

| Version | Change | What to do |
| --- | --- | --- |
| 3.12 | `datetime.utcnow()` and `utcfromtimestamp()` are deprecated | `datetime.now(timezone.utc)` |
| 3.12 | `distutils` is gone | `setuptools`, `sysconfig`, `shutil` |
| 3.13 | `cgi`, `crypt`, `telnetlib`, `nntplib` and other old modules are gone (PEP 594) | their replacements in the PEP |
| 3.14 | `asyncio.get_event_loop()` raises `RuntimeError` where no current loop has been set | `asyncio.run()` at the entry, `asyncio.get_running_loop()` inside |
| 3.14 | `multiprocessing` on Linux starts processes with `forkserver`, not `fork` | pass everything a process needs as arguments; guard the entry with `if __name__ == "__main__":` |
| 3.14 | `return`, `break` or `continue` that leaves a `finally` block warns (PEP 765) | move it out of `finally`; it swallows exceptions |
| 3.14 | reading `__annotations__` evaluates them, and a name that is not defined yet raises `NameError` | `annotationlib.get_annotations(obj, format=Format.FORWARDREF)` in code that inspects annotations |
| 3.15 | `open()` without `encoding` reads UTF-8 on every system, unless UTF-8 mode is turned off | still pass `encoding=`: older versions and `-X utf8=0` read the locale's encoding |

`from __future__ import annotations` keeps working in 3.14 and 3.15. In code that must also run on
3.13 or older it is the simplest way to write forward references without quotes.
