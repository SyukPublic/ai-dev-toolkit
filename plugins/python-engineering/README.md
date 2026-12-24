# python-engineering

General Python style for Claude Code, targeting Python 3.12 and newer: how to name things, shape
interfaces, annotate types, handle errors, resources and outside input, write async and threaded code,
and review Python without turning taste into findings.

## What's inside

| Component | Type | Description |
| --------- | ---- | ----------- |
| `python-style` | skill | Who decides about style, the defaults for a project without rules, what is newer than Python 3.12 with a replacement for each, and a review format in `SKILL.md`; the depth in six `references/` files read on demand. |

## Installation

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
/plugin install python-engineering@ai-dev-toolkit
```

No dependencies. If [`sdd-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/sdd-engineering)
1.8.0 or newer is installed too, its planner, implementer and test-writer load this skill for Python
code.

## When it engages

Claude loads the skill when Python code is written, extended, refactored, modernized or reviewed, and
for questions such as "`Optional[X]` or `X | None`?", "dataclass or TypedDict?", "how should this
exception be handled?" or "does this exist in Python 3.12?".

It stays out of installing packages and resolving dependency conflicts (pip, uv, Poetry, conda), the
API of a library or framework (Django, FastAPI, pandas, NumPy), choosing or setting up a test framework,
software architecture, and other languages.

Explicit invocation:

```
/python-engineering:python-style
Review src/billing/rates.py against our conventions.
```

## Your project comes first

The skill answers each style question from the first source that has an answer:

1. your written rules and decisions, and `requires-python`;
2. your ruff, mypy or pyright configuration and pre-commit hooks;
3. the code around the change;
4. the defaults of the skill.

Code that follows your rules is not reported, even where the skill would have chosen differently. The
limit is correctness: a silently lost error, a mutable default shared between calls, a resource that is
never closed, a data race, and a command, query or `eval` built from outside data are reported whoever
approved them. Claude also changes only what the task needs; it does not reformat, annotate or
modernize the lines around it.

To make your rules count, write them into `CLAUDE.md`, `AGENTS.md` or a style document, for example:

```
Python 3.10+. Functions that can fail on input return result.Result, they do not raise.
Import modules, not names. Docstrings use reST fields (:param x:).
```

## The defaults

For a project that has decided nothing:

| Question | Default |
| -------- | ------- |
| Naming | PEP 8: `RateTable`, `load_rates()`, `MAX_BATCH`, exceptions ending in `Error` |
| Layout | what `ruff format` produces: 88 columns, double quotes |
| Imports | absolute, in three groups; `from module import Name` is fine |
| Annotations | every signature in new code, with `X \| None` and built-in generics; a function you fix in existing code keeps the form of its signature, and nothing is annotated in passing |
| Data | `@dataclass(frozen=True, slots=True)` for values, `TypedDict` for JSON-shaped data; Pydantic only where the project has it |
| Errors | exceptions; `None` for an expected absence; result objects only by a project decision |
| A program that checks something | exit 0 right, 1 wrong, 2 not checked; an exception nobody foresaw is 2, not 1 |
| Publishing a file others read | a temporary name in the same directory, then `os.replace()` where it may overwrite, `os.link()` where an earlier file must survive |
| Docstrings | Google style (`Args:`, `Returns:`, `Raises:`), types only in the signature |
| Tools for a new project | ruff and mypy in strict mode; the tools a project has are kept |

The defaults follow PEP 8 except the line length (88, as ruff and Black, instead of 79), and the Google
Python Style Guide for docstrings. That guide is stricter in some points (it imports modules only and
bans `staticmethod`); if your project follows it, say so in your rules.

## References

| File | Covers |
| ---- | ------ |
| `interfaces-and-types.md` | parameters and return values, annotations, choosing a data shape, classes, modules and imports, names, docstrings |
| `errors-and-resources.md` | choosing the error mechanism, exception classes, raising and catching, logging, `assert`, exit codes of a check, resources, files and encodings, publishing without replacing, undoing a half-done operation, subprocesses, outside input, binary records, money and time |
| `concurrency.md` | asyncio (blocking calls, task groups, keeping tasks, cancellation, timeouts), threads and locks, processes |
| `python-versions.md` | how to find the oldest supported version, what 3.10 to 3.15 each add with a replacement for older versions, and the changes that break code when moving up |
| `review-checklist.md` | a review in three passes with a report format |
| `tooling.md` | starting points for ruff and mypy, other type checkers, pre-commit, bringing the tools into existing code |

## Older versions

The defaults fit Python 3.10 and newer. What needs 3.11 or 3.12 stands in a section of its own, which
Claude skips when `requires-python` or your rules name an older version. It does not raise the version
of a project.

## What the plugin executes

Nothing. There are no scripts, no hooks and no MCP servers. Claude may run your project's own tests,
ruff and type checker, with the usual permission prompts.

## How the content was checked

Every Python example in the references is checked as a file of its own under `tests/`: it runs with
assertions on under CPython 3.12 and 3.15 and passes `mypy --strict` (mypy 2.5), `ruff check` with the
configuration in `tooling.md`, whose `tests/**` entry turns off the docstring rules and `S101`, and
`ruff format --check` (ruff 0.17). The examples marked `BAD` only have to parse. The failure paths of
the examples are tested apart: a background task or a thread-pool call that fails, JSON with the wrong
types, an exception rebuilt by `pickle`, a clean-up that fails during a failed write, a report published
over one that exists, an undo that cannot remove everything, a check that breaks. Every feature the
skill calls newer than 3.12 was run on the version that introduced it and failed on the version before
(CPython 3.12 to 3.15).

## Sources

- [PEP 8](https://peps.python.org/pep-0008/) and [PEP 257](https://peps.python.org/pep-0257/) (public
  domain).
- [Google Python Style Guide](https://google.github.io/styleguide/pyguide.html), the source of the
  docstring format. Nothing is copied from its text.
- The "What's New" pages of [Python 3.10 to 3.15](https://docs.python.org/3/whatsnew/) and the
  [status of Python versions](https://devguide.python.org/versions/).
- [Ruff rules](https://docs.astral.sh/ruff/rules/) and [mypy](https://mypy.readthedocs.io/).

## Versioning

SemVer per [RELEASES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/RELEASES.md);
release notes in [CHANGELOG.md](CHANGELOG.md). How this plugin fits the wider set:
[docs/DEPENDENCIES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/DEPENDENCIES.md).
