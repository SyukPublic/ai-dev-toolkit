# Errors and resources

How a failure reaches the code that can act on it, and how every resource is released on every path.
Every example except the blocks that start with `# BAD` is checked as a file of its own under `tests/`:
it runs with assertions on under Python 3.12 and 3.15 and passes `mypy --strict` and ruff with the
configuration in [tooling.md](tooling.md), whose `tests/**` entry turns off `D` and `S101`. The
examples leave out docstrings to stay short; library code follows the docstring rules.

## Contents

- [Choosing the mechanism](#choosing-the-mechanism)
- [Exception classes](#exception-classes)
- [Raising](#raising)
- [Catching](#catching)
- [Logging](#logging)
- [assert and warnings](#assert-and-warnings)
- [Exit codes of a check](#exit-codes-of-a-check)
- [Resources](#resources)
- [Files](#files)
- [Publishing without replacing](#publishing-without-replacing)
- [Undoing a half-done operation](#undoing-a-half-done-operation)
- [Subprocesses](#subprocesses)
- [Outside input](#outside-input)
- [Binary records](#binary-records)
- [Numbers and time](#numbers-and-time)

## Choosing the mechanism

The project's mechanism comes first. Where it has none:

| Situation | Mechanism |
| --- | --- |
| The caller broke the contract (wrong type, value out of range) | raise `TypeError` / `ValueError` |
| Input from outside is malformed, and the caller shows why | raise `ValueError` or a subclass with a message that says what is wrong |
| Something is absent, and that is common (a cache miss, an optional setting) | return `None` |
| Something is absent that should be there | raise `KeyError`, `LookupError` or a subclass |
| The environment failed (disk, network, permissions) | let `OSError` and its subclasses pass, or translate them at the module's border |
| An invariant of your own code is broken | `assert`, or raise `RuntimeError` if it must survive `python -O` |
| Many independent tasks fail together | `ExceptionGroup` (3.11) |

A result object (`Ok` / `Err`) is a project decision. Where the project has one, use it everywhere in
that layer and do not mix it with raising.

## Exception classes

- A package whose callers need to tell its failures apart gets one base class and a few specific ones.
  Do not create a class per `raise`.
- A class for bad input also derives from `ValueError`, so `except ValueError` keeps working.
- Data the handler needs (the line number, the key) goes into attributes, not only into the message.
- Pass the constructor's arguments on to `super().__init__()` and build the message in `__str__`.
  `copy`, `pickle` and a process pool that returns a worker's error rebuild an exception by calling its
  class with `args`; with the message as the only argument, that call fails.

```python
import copy


class RatesError(Exception):
    """Base class of the errors of the rates package."""


class MalformedRateError(RatesError, ValueError):
    """A rate line cannot be parsed."""

    def __init__(self, line_no: int, line: str) -> None:
        super().__init__(line_no, line)
        self.line_no = line_no
        self.line = line

    def __str__(self) -> str:
        return f"line {self.line_no}: expected CODE=VALUE"


try:
    raise MalformedRateError(3, "EU-STD")
except ValueError as err:
    assert isinstance(err, MalformedRateError)
    assert err.line_no == 3
    assert copy.copy(err).line_no == 3  # rebuilt from args, as pickle does
```

The message leaves the line out: it is outside text, and the message ends up in logs. A handler that
knows the line may be shown reads `err.line`.

## Raising

- The message says what is wrong and what was expected: the field, the line number, the form. It quotes
  a value (with `!r`) only from a field that is safe to show, such as a port or a code from a fixed
  set. A request body, a token, a password or personal data never goes into a message:
  `logger.exception` and every traceback carry the message into the log.
- Translating an error keeps the cause: `raise NewError(...) from err`. `from None` only when the cause
  is noise to the caller (a `KeyError` behind a "no such setting" message).
- Re-raise with a bare `raise`, never `raise err`, which adds a line to the traceback and is easy to
  turn into `raise Exception(err)` later.
- `err.add_note("while loading rates.toml")` (3.11) adds context without changing the type.
- Raise early, before any state has changed. A function that fails halfway leaves the object as it was
  or documents what it left behind.

## Catching

- Catch the narrowest class you can handle, around the smallest block. Code that cannot fail with that
  error goes into `else:`.

```python
import json
from pathlib import Path


def load_settings(path: Path) -> dict[str, object]:
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    else:
        data = json.loads(text)
        if not isinstance(data, dict):
            raise ValueError(f"{path}: expected a JSON object")
        return data


assert load_settings(Path("no-such-settings.json")) == {}
```

- **`except Exception` belongs only at an isolation boundary**: the loop of a worker, a request
  handler, the entry of a thread or a task, a plugin call. There it logs the traceback and the loop goes
  on with the next item. It never ends in `pass`. The entry point of a program that checks something is
  one too ([Exit codes of a check](#exit-codes-of-a-check)).

```python
import logging
from collections.abc import Callable, Iterable

logger = logging.getLogger(__name__)


def process_all(jobs: Iterable[str], handle: Callable[[str], None]) -> int:
    failed = 0
    for job in jobs:
        try:
            handle(job)
        except Exception:
            logger.exception("job %s failed; continuing with the next", job)
            failed += 1
    return failed


assert process_all(["a", "b"], lambda job: None) == 0
```

- Never a bare `except:` and never `except BaseException` without re-raising: they catch
  `KeyboardInterrupt`, `SystemExit` and, in a coroutine, `CancelledError`.
- An error that is ignored on purpose says so: `with contextlib.suppress(FileNotFoundError):` and a
  comment why.
- No `return`, `break` or `continue` inside `finally`: it throws away an exception in flight. Python 3.14
  warns about it.

```python
# BAD: the exception from write() is lost, and the caller sees success
from collections.abc import Callable


def save(write: Callable[[], None]) -> bool:
    try:
        write()
    finally:
        return True
```

## Logging

- `logger = logging.getLogger(__name__)` at the top of each module. A library never calls
  `logging.basicConfig()` and never adds handlers; the application configures logging once, in `main()`.
- Pass arguments, do not format: `logger.info("loaded %d rates from %s", count, path)`. The string is
  built only if the level is enabled, and log aggregators group by the template.
- `logger.exception(...)` inside an `except` block logs the traceback; `logger.error` does not.
- No secrets, tokens or personal data in messages.
- `print` is for the output of a command-line program, not for diagnostics.

## assert and warnings

- `assert` checks what your own code guarantees. `python -O` removes it, so it never guards input,
  permissions or anything a caller controls. In tests, plain `assert` is how pytest works.
- A deprecated function warns its callers, pointing at their line:

```python
import warnings


def old_name() -> int:
    warnings.warn(
        "old_name() is deprecated; use new_name()", DeprecationWarning, stacklevel=2
    )
    return new_name()


def new_name() -> int:
    return 1


with warnings.catch_warnings(record=True) as caught:
    warnings.simplefilter("always")
    old_name()
assert caught[0].category is DeprecationWarning
```

## Exit codes of a check

A program that others run to learn whether something is right has three results, not two. Where the
project has no contract of its own, use 0 for "checked, it is right", 1 for "checked, it is not" and 2 for
"not checked". An uncaught exception ends a program with 1, and so does `sys.exit("message")`: with the
usual two codes a broken check reads as a finding. So the entry point turns what nobody foresaw into 2:

```python
import argparse
import logging
import tempfile
from pathlib import Path

logger = logging.getLogger(__name__)
SAME, DIFFERENT, NOT_CHECKED = 0, 1, 2


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(epilog="Exit: 0 same, 1 different, 2 not checked")
    parser.add_argument("expected", type=Path)
    parser.add_argument("actual", type=Path)
    args = parser.parse_args(argv)  # wrong usage: argparse itself exits with 2
    same = args.expected.read_bytes() == args.actual.read_bytes()
    print("PASS" if same else "FAIL", flush=True)  # noqa: T201 - the tool's output
    return SAME if same else DIFFERENT


def run(argv: list[str]) -> int:
    try:
        return main(argv)
    except Exception:
        logger.exception("not checked")
        return NOT_CHECKED


# The program ends with: sys.exit(run(sys.argv[1:]))
with tempfile.TemporaryDirectory() as directory:
    one, two = Path(directory, "one"), Path(directory, "two")
    one.write_bytes(b"1")
    two.write_bytes(b"2")
    assert run([str(one), str(one)]) == SAME
    assert run([str(one), str(two)]) == DIFFERENT
    assert run([str(one), directory]) == NOT_CHECKED
```

- The verdict is printed once, after everything it rests on has succeeded.
- The caller takes every code except 0 and 1 for "not checked": a process killed by a signal has a code
  of its own, and Python ends with 120 when it cannot flush its output at exit (a full disk).
- A test of a refusal asserts the documented code, not "not zero": a crash is not zero either.
- The procedure around the program (a script, a run-book, a CI step, and what its PASS rests on) is the
  subject of `verification-engineering:check-procedures`, if it is installed.

## Resources

Every file, socket, lock, database connection, temporary directory and executor is opened in a
`with` that releases it on every path. Check what the `with` does: `with sqlite3.connect(...)` commits
or rolls back a transaction and leaves the connection open; `contextlib.closing()` closes it. Close
only what you opened: a connection passed in belongs to the caller.

```python
import contextlib
import sqlite3

with contextlib.closing(sqlite3.connect(":memory:")) as conn:
    with conn:  # commits, or rolls back if the block raises
        conn.execute("CREATE TABLE rates (code TEXT, cents INTEGER)")
        conn.execute("INSERT INTO rates VALUES (?, ?)", ("EU", 250))
    assert conn.execute("SELECT cents FROM rates").fetchone() == (250,)
try:
    conn.execute("SELECT 1")
except sqlite3.ProgrammingError:
    pass
else:
    raise AssertionError("the connection should be closed")
```

For a number of resources known only at runtime, `contextlib.ExitStack`; for your own setup and
teardown, `contextlib.contextmanager`:

```python
import contextlib
import os
from collections.abc import Iterator
from pathlib import Path


@contextlib.contextmanager
def working_directory(path: Path) -> Iterator[None]:
    previous = Path.cwd()
    os.chdir(path)
    try:
        yield
    finally:
        os.chdir(previous)


with working_directory(Path.home()):
    pass
```

The `try` / `finally` around the `yield` is what makes the teardown run when the body raises.

## Files

- **Text files always get `encoding="utf-8"`** (or the encoding the format requires). Until 3.15 the
  default is the locale's encoding, which on many Windows machines is cp1252: the same code reads
  another file there. On 3.15 UTF-8 mode is on by default, but `-X utf8=0` or `PYTHONUTF8=0` turns it
  off.
- CSV files are opened with `newline=""`.
- `pathlib.Path` in new code: `path.read_text(encoding="utf-8")`, `path / "name"`, `path.suffix`. A file
  that uses `os.path` keeps it.
- **`exists()`, `is_file()`, `is_dir()` and `is_symlink()` changed in 3.14.** On 3.12 and 3.13 they
  return `False` only for the errors that mean "not there" (`ENOENT`, `ENOTDIR`, `EBADF`, `ELOOP`) and
  raise any other `OSError`. From 3.14 they hand the question to `os.path` and return `False` for any
  `OSError`. Measured with a path behind a directory the user may not search: `PermissionError` on
  3.12 and 3.13, `False` on 3.14 and 3.15. So from 3.14 a `False` means "not there, or not checked",
  and an error that 3.13 reported is lost.
- Where a `False` is harmless either way, as for an optional file the code falls back from, `exists()`
  stays the readable choice. Where the reason changes what happens next (before creating, deleting or
  reporting something as absent), ask yourself and let the other errors through:
  `stat()` (or `os.stat()`) for the object the path leads to, following a link, so a dangling link is
  absent; `lstat()` (or `os.lstat()`) for the entry itself, so a dangling link is there.
  `FileNotFoundError` means absent; any other `OSError` means the check failed. When the code opens
  the file next anyway, skip the separate check: open or read it and catch `FileNotFoundError`. That
  is one call, with no gap in which the file can disappear between the check and the read.

```python
import os
import tempfile
from pathlib import Path


def entry_exists(path: Path) -> bool:
    """Whether there is an entry at `path` itself; a dangling link counts.

    Raises:
        OSError: The path could not be checked, for example PermissionError.
    """
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    link = base / "link"
    link.symlink_to(base / "missing")
    assert entry_exists(link)
    assert not link.exists()
    assert not entry_exists(base / "other")
    closed = base / "closed"
    (closed / "inner").mkdir(parents=True)
    # Root reads through permission bits, so only an ordinary user sees the failure.
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        closed.chmod(0)
        try:
            entry_exists(closed / "inner")
        except PermissionError:
            pass
        else:
            raise AssertionError("a path that could not be checked was reported")
        finally:
            closed.chmod(0o700)
```

Deciding whether a script may create, reuse or delete a virtual environment takes more than this
check: `build-engineering:build-dependencies` covers it, if it is installed.
- A file that others read while you write it is written to a temporary file in the same directory and
  moved into place:

```python
import os
import tempfile
from pathlib import Path


def write_atomically(path: Path, text: str) -> None:
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as tmp_file:
            tmp_file.write(text)
        os.replace(tmp, path)
    except BaseException as err:
        try:
            os.unlink(tmp)
        except OSError as cleanup_err:
            err.add_note(f"could not remove {tmp}: {cleanup_err}")
        raise


with tempfile.TemporaryDirectory() as directory:
    target = Path(directory, "state.json")
    write_atomically(target, "{}")
    assert target.read_text(encoding="utf-8") == "{}"
```

`except BaseException` is right here because it re-raises: it only cleans up. A clean-up that fails
too is added as a note, so the caller still sees the error that stopped the write. `os.replace` makes a
reader see the old file or the new one, never half of one; it does not make the new content survive a
power cut, which needs `os.fsync()` on the file before the replace (and on the directory, on POSIX).
`mkstemp` creates the file with mode 0600, and the published file keeps it: `chmod` it first if other
users read it.

- A path built from outside input is resolved and checked against its base:
  `candidate.resolve().is_relative_to(base.resolve())`.

## Publishing without replacing

`os.replace` is for a target that may be overwritten. Where an earlier result must survive, a check
with `exists()` before it leaves a gap in which another run can publish. `os.link` gives the finished
file its second name and fails if that name is taken, by a dangling link too:

```python
import logging
import os
import tempfile
from pathlib import Path

logger = logging.getLogger(__name__)


def publish_new(path: Path, text: str) -> None:
    """Create `path` with `text`; never replace what is there.

    Raises:
        OSError: Nothing was published. FileExistsError: `path` is taken.
    """
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as tmp_file:
            tmp_file.write(text)
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.link(tmp, path)  # the moment of publication
    except BaseException as err:
        try:
            os.unlink(tmp)
        except OSError as cleanup_err:
            err.add_note(f"could not remove {tmp}: {cleanup_err}")
        raise
    try:
        os.unlink(tmp)
    except OSError as err:
        logger.warning("%s is published; %s is left behind: %s", path, tmp, err)


with tempfile.TemporaryDirectory() as directory:
    target = Path(directory, "report.json")
    publish_new(target, "first")
    try:
        publish_new(target, "second")
    except FileExistsError:
        pass
    else:
        raise AssertionError("an earlier report was replaced")
    assert target.read_text(encoding="utf-8") == "first"
    assert os.listdir(directory) == ["report.json"]
```

- **The link divides the failures.** Before it nothing of this run is visible: the caller gets the
  error, prints no verdict and ends as "not checked". That holds for `FileExistsError` too: the report
  that is there is another run's. After it the result is complete and final: a temporary name that
  cannot be removed is a warning with its path, and the verdict and its exit code stay as they were.
- It needs a file system with hard links and both names on the same one. Where `os.link` fails for
  another reason than `FileExistsError`, report it; do not fall back to `os.replace`, which overwrites.
- `fsync` brings a write error out before the publication. Alone it does not promise that the new name
  survives a power cut.

## Undoing a half-done operation

An operation that creates several files records each one it really created, and after a failure removes
those and nothing else. `mkdir()` and the mode `"x"` refuse what is already there, so nothing of
somebody else's gets on the list. One removal that fails does not stop the others, and the caller sees
the error that started it, with what was left behind:

```python
import tempfile
from collections.abc import Mapping
from pathlib import Path


def create_bundle(directory: Path, files: Mapping[str, str]) -> None:
    """Create `directory` with `files` in it, or leave nothing of it behind."""
    directory.mkdir()
    created: list[Path] = []
    try:
        for name, text in files.items():
            path = directory / name
            with path.open("x", encoding="utf-8") as file:
                created.append(path)
                file.write(text)
    except BaseException as err:
        for path in reversed(created):
            try:
                path.unlink()
            except OSError as cleanup_err:
                err.add_note(f"left behind: {path} ({cleanup_err})")
        try:
            directory.rmdir()  # only an empty directory: a file of others keeps it
        except OSError as cleanup_err:
            err.add_note(f"left behind: {directory} ({cleanup_err})")
        raise


with tempfile.TemporaryDirectory() as base:
    bundle = Path(base, "bundle")
    try:
        create_bundle(bundle, {"a.txt": "1", "no/such/b.txt": "2"})
    except FileNotFoundError as err:
        assert not hasattr(err, "__notes__")
    else:
        raise AssertionError("the second file cannot be created")
    assert not bundle.exists()
```

`contextlib.ExitStack` also runs every callback, but an error in one replaces the first error, which is
then only its `__context__`. Never undo with `shutil.rmtree` on a directory that was there before.

## Subprocesses

- An argument list, never a command string with `shell=True` when any part comes from data: a file
  name with `;` or `$(...)` in it runs as a command.
- `check=True`, so a failure raises; `timeout=`, so a hung program does not hang yours; `text=True` with
  an explicit `encoding=` when you read its output.

```python
# BAD: a name such as "x; rm -rf ~" runs a second command
import subprocess


def compress(name: str) -> None:
    subprocess.run(f"gzip -9 {name}", shell=True, check=True)
```

```python
import subprocess
import sys


def python_version() -> str:
    result = subprocess.run(
        [sys.executable, "--version"],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
    )
    return result.stdout.strip()


assert python_version().startswith("Python 3.")
```

- `shlex.join(args)` to log a command in a form that can be pasted into a shell. A secret goes to the
  child through its environment or its standard input, never as an argument: on most systems other
  users can list a process's arguments (`ps`), and the log gets them through `shlex.join`.

## Outside input

Text from a file, a request, the environment or a command line is untrusted until checked.

- **`int()` and `float()` accept more than digits**: surrounding whitespace, a sign, underscores between
  digits and digits of every script. `float()` also accepts `"nan"` and `"inf"`. For a strict format,
  check first:

```python
def parse_port(text: str) -> int:
    if not (text.isascii() and text.isdigit()):
        raise ValueError(f"port must be decimal digits, got {text!r}")
    port = int(text)
    if not 1 <= port <= 65535:
        raise ValueError(f"port {port} is out of range 1-65535")
    return port


assert int(" +8_080") == 8080  # what int() alone lets through
assert int("٨٠") == 80
for bad in (" 80", "+80", "8_080", "٨٠", "0"):
    try:
        parse_port(bad)
    except ValueError:
        continue
    raise AssertionError(bad)
assert parse_port("8080") == 8080
```

- In a `str` pattern `\d` matches every Unicode decimal digit, and `\w` every Unicode letter and digit.
  Use `[0-9]`, or the `re.ASCII` flag, where the format means ASCII. `re.fullmatch` checks the whole
  string; `re.match` only its start.
- **`bool` is a subclass of `int`**: `isinstance(True, int)` is true, so a JSON `true` passes a check
  for an integer and counts as 1. Test `isinstance(value, bool)` first.
- Never `eval`, `exec`, `pickle.loads`, `marshal.loads` or `yaml.load` on outside data, and not
  `ast.literal_eval` either: it runs no code, but a short input can exhaust memory, the CPU or the C
  stack. Use the parser of the declared format (`json.loads`, `tomllib.loads`, `yaml.safe_load`),
  limit the size of the input before parsing, and then check the structure and the type of every
  field: parsing alone validates nothing.
- A numeric limit says who set it and what it protects: the format, the program that writes the data,
  or your own bound on memory. A reader then knows whether a larger value is damage or only unexpected.
- SQL takes parameters, never f-strings: `cursor.execute("SELECT * FROM t WHERE id = ?", (item_id,))`.
- Parsed JSON is `Any` until checked; turn it into a `TypedDict` or a dataclass at the border (see
  `parse_order` in [interfaces-and-types.md](interfaces-and-types.md)).

## Binary records

A length read from a file is outside input: check it against its limit before you read or allocate that
many bytes, and compare what you got with what was declared. Three cases look alike and are not: a short
record that is complete, a record whose writer stored only part of the data and says so, and a file that
is cut or damaged.

```python
import io
import struct
from collections.abc import Iterator
from typing import BinaryIO, NamedTuple

HEADER = struct.Struct("<II")  # bytes stored, bytes the message had
MAX_STORED = 65_536  # the writer's buffer: a larger value is damage, not a big message


class Record(NamedTuple):
    data: bytes
    original_size: int

    @property
    def is_partial(self) -> bool:
        return len(self.data) < self.original_size


def read_records(stream: BinaryIO) -> Iterator[Record]:
    """Yield the records of a buffered stream.

    Raises:
        ValueError: The file is cut or damaged.
    """
    while header := stream.read(HEADER.size):
        if len(header) < HEADER.size:
            raise ValueError(f"cut inside a header: {len(header)} bytes")
        stored, original = HEADER.unpack(header)
        if stored > min(original, MAX_STORED):
            raise ValueError(f"damaged header: {stored} bytes stored of {original}")
        data = stream.read(stored)
        if len(data) < stored:
            raise ValueError(f"cut inside a record: {len(data)} of {stored} bytes")
        yield Record(data, original)


good = HEADER.pack(3, 3) + b"abc" + HEADER.pack(3, 900) + b"xyz"
short, partial = read_records(io.BytesIO(good))
assert not short.is_partial
assert partial.is_partial
for bad in (good[:-1], good + b"\0", HEADER.pack(2**31, 2**31)):
    try:
        list(read_records(io.BytesIO(bad)))
    except ValueError:
        continue
    raise AssertionError(bad)
```

No bytes at all where a header would start is the normal end. A buffered stream (`open(path, "rb")`)
returns fewer bytes than asked only at the end of the file; a raw stream or a socket may do so at any
time and needs a loop. What a partial record means is the caller's decision: data that was not stored
cannot be compared.

## Numbers and time

- **Money and other decimal quantities are `decimal.Decimal`**, built from strings or integers, never
  from floats. `Decimal * float` raises `TypeError`; convert the other operand with
  `Decimal(str(x))` or keep it an `int`.

```python
from decimal import ROUND_HALF_EVEN, Decimal

price = Decimal("0.10") * 3
assert price == Decimal("0.30")
cent = Decimal("0.01")
assert Decimal("2.675").quantize(cent, rounding=ROUND_HALF_EVEN) == Decimal("2.68")
try:
    total = Decimal("1.5") * 2.0  # type: ignore[operator]
except TypeError:
    pass
else:
    raise AssertionError("Decimal * float should raise TypeError")
```

- Floats are compared with `math.isclose`, never with `==`, with a tolerance that fits the quantity.
  Near zero set `abs_tol`: with only the default relative tolerance, `math.isclose(1e-10, 0.0)` is
  false.
- Integer division of negative numbers rounds down (`-7 // 2 == -4`); `int(-3.5)` rounds toward zero.
- **Datetimes are aware**: `datetime.now(timezone.utc)`, `datetime.fromtimestamp(ts, timezone.utc)`.
  Ordering a naive and an aware datetime (`<`, `max()`, `sorted()`) raises `TypeError`, and `==`
  between them is quietly `False`; `datetime.utcnow()` returns a naive one
  and is deprecated since 3.12. Local time zones come from `zoneinfo.ZoneInfo("Europe/Kyiv")`.
- Durations and timeouts use `time.monotonic()`, which does not jump when the clock is set.
