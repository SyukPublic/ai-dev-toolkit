# Interfaces and types

How a function, a class and a module tell their caller what they need, what they return and what can
go wrong. Every example except the blocks that start with `# BAD` is checked as a file of its own
under `tests/`: it runs with assertions on under Python 3.12 and 3.15 and passes `mypy --strict` and
ruff with the configuration in [tooling.md](tooling.md), whose `tests/**` entry turns off `D` and
`S101`. The examples leave out docstrings to stay short; library code follows the docstring rules.

## Contents

- [Parameters](#parameters)
- [Return values](#return-values)
- [Annotations](#annotations)
- [Choosing a data shape](#choosing-a-data-shape)
- [Classes](#classes)
- [Modules and imports](#modules-and-imports)
- [Stub files](#stub-files)
- [Names](#names)
- [Docstrings and comments](#docstrings-and-comments)

## Parameters

- **Defaults are evaluated once**, when `def` runs. A list, dict or set as a default is shared by every
  call that does not pass the argument.

```python
# BAD: every call without `seen` adds to the same set
def first_visits(paths: list[str], seen: set[str] = set()) -> list[str]:
    new = [p for p in dict.fromkeys(paths) if p not in seen]
    seen.update(new)
    return new
```

```python
def first_visits(paths: list[str], seen: set[str] | None = None) -> list[str]:
    seen = set() if seen is None else seen
    new = [p for p in dict.fromkeys(paths) if p not in seen]
    seen.update(new)
    return new


assert first_visits(["a"]) == ["a"]
assert first_visits(["a"]) == ["a"]
assert first_visits(["b", "b"]) == ["b"]
```

- **Options go after `*`.** A call then names them, and adding one later cannot shift the others. A
  `bool` is always keyword-only: `fetch(url, True)` says nothing.

```python
def fetch(
    url: str, *, timeout_s: float = 10.0, retries: int = 3, verify: bool = True
) -> str:
    return f"{url} {timeout_s} {retries} {verify}"


fetch("https://example.org", retries=5)
```

- A parameter whose name is not part of the interface goes before `/`: `def clamp(value, /, low,
  high)`. Use it in libraries where renaming must stay free.
- **Accept what you use, return what you have.** A function that only iterates takes
  `Iterable[T]`; one that indexes takes `Sequence[T]`; one that only reads a dict takes
  `Mapping[K, V]`. Return the concrete `list`, `dict` or `tuple`.

```python
from collections.abc import Iterable, Mapping


def total(prices: Mapping[str, int], items: Iterable[str]) -> int:
    return sum(prices[item] for item in items)


assert total({"a": 2, "b": 3}, ("a", "b", "a")) == 7
```

- `*args` and `**kwargs` only to forward arguments. Annotate them; a decorator that forwards uses
  `ParamSpec`.

```python
import functools
import logging
from collections.abc import Callable

logger = logging.getLogger(__name__)


def logged[**P, R](func: Callable[P, R]) -> Callable[P, R]:
    @functools.wraps(func)
    def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
        logger.debug("calling %s", func.__name__)
        return func(*args, **kwargs)

    return wrapper


@logged
def double(x: int) -> int:
    return 2 * x


assert double(4) == 8
```

## Return values

- **One return type.** A function that returns a `list` on success and `False` on failure forces every
  caller to check the type. Failure is an exception; absence is `None`.
- **Several values**: two may be a tuple; more get names.

```python
from typing import NamedTuple


class Split(NamedTuple):
    head: str
    sep: str
    tail: str


def split_key(key: str) -> Split:
    head, sep, tail = key.partition("/")
    return Split(head, sep, tail)


assert split_key("eu/orders").tail == "orders"
```

- Do not return an internal mutable object the caller can change behind your back: return a copy or a
  `tuple`.
- A function that produces many items one at a time is a generator; annotate it
  `Iterator[T]`.

## Annotations

- **In new code every signature is annotated**, private functions included. Local variables only
  where the checker cannot infer the type (an empty container, a `None` that becomes something).
- In existing code, a function you fix keeps the form of its signature: no annotation or type comment
  it did not have, even where other functions of the file have them. Type comments stay type
  comments. Annotating the file is a change of its own.
- **`object` means "any value, and I will check"; `Any` switches the checker off.** Use `Any` only
  where data enters untyped (parsed JSON, a library without stubs), and narrow it at once.

```python
import json
from typing import Any, TypedDict


class Order(TypedDict):
    id: str
    amount_cents: int


def parse_order(text: str) -> Order:
    raw: Any = json.loads(text)
    if not isinstance(raw, dict):
        raise ValueError(f"expected an object, got {type(raw).__name__}")
    order_id, amount = raw.get("id"), raw.get("amount_cents")
    if not isinstance(order_id, str):
        raise ValueError("id must be a string")
    if isinstance(amount, bool) or not isinstance(amount, int):  # True is an int
        raise ValueError("amount_cents must be an integer")
    return {"id": order_id, "amount_cents": amount}


assert parse_order('{"id": "A1", "amount_cents": 250}')["amount_cents"] == 250
for bad in ("true", "false", "null", '"250"', "2.5"):
    try:
        parse_order(f'{{"id": "A1", "amount_cents": {bad}}}')
    except ValueError:
        continue
    raise AssertionError(bad)
```

The messages name the field, not the text: a request body can hold a token or personal data, and the
message of an exception ends up in the log.

- `X | None`, `list[str]`, `dict[str, int]`, `tuple[int, ...]`. Abstract types and `Callable` come from
  `collections.abc`. `typing.List` and `Dict` are for code that still runs on 3.8, `Optional` and
  `Union` for code that runs on 3.9; ruff's `UP` rules rewrite them when a project moves.
- `Literal["r", "w"]` for a small fixed set of strings; an `Enum` if the set has behaviour or grows.
- `Final` for a module constant the checker should protect.
- `@overload` only when the return type really depends on an argument's type or value. Two functions
  with two names are often clearer.
- Generic functions and classes: `def first[T](items: Sequence[T]) -> T` from 3.12; on older versions
  `T = TypeVar("T")`.
- `cast()` and `# type: ignore[code]` carry the error code and a comment why. A bare
  `# type: ignore` hides every future error on that line.
- An import used only in annotations, which would create a cycle, goes under `if TYPE_CHECKING:`.
  Until 3.14 an annotation is evaluated when `def` runs, so while 3.13 or older is supported the
  annotations that use that name are quoted (`def total(prices: list["Decimal"]) -> "Decimal":`), or
  the module starts with `from __future__ import annotations`; otherwise importing it raises
  `NameError`. From 3.14 annotations are evaluated lazily and the unquoted name works, until
  something reads the annotations: `typing.get_type_hints()`, and the libraries that build on it,
  need the name at runtime.

## Choosing a data shape

| Shape | Use for | Not for |
| --- | --- | --- |
| `@dataclass(frozen=True, slots=True)` | a value: compared by content, used as a key (hashable only if every field is) | data that must change in place |
| `@dataclass(slots=True)` | a record that changes; `kw_only=True` when it has many fields | a dict that crosses a JSON border unchanged |
| `NamedTuple` | a small immutable result that callers unpack | anything with more than about five fields |
| `TypedDict` | JSON-shaped data that stays a `dict`: request and response bodies, config files | data with behaviour or invariants |
| `Enum`, `StrEnum` | a closed set of values | open sets |
| `Protocol` | an interface that callers implement, without inheriting | sharing implementation |
| `abc.ABC` | a base class that shares implementation and forces overrides | an interface with one implementation |
| Pydantic, attrs, msgspec | where the project already uses them | a project that does not; do not add one for a single model |

A dataclass checks nothing by itself. Validate in `__post_init__` and raise `ValueError`:

```python
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Endpoint:
    host: str
    port: int

    def __post_init__(self) -> None:
        if not self.host:
            raise ValueError("host is empty")
        if not 1 <= self.port <= 65535:
            raise ValueError(f"port {self.port} is out of range 1-65535")


routes = {Endpoint("gateway.local", 8080): "primary"}
assert routes[Endpoint("gateway.local", 8080)] == "primary"
```

- A mutable field gets `field(default_factory=list)`; a dataclass refuses a plain `[]` default.
  `frozen=True` stops only assignment to the fields: a list inside still changes, and an instance
  that holds one cannot be hashed. A value that is a key holds a `tuple` or a `frozenset`.
- `dataclasses.replace(value, port=443)` makes a changed copy of a frozen value.

## Classes

- **A class holds state and the operations that keep it consistent.** A class with one method and no
  state is a function. A module of functions is not a class.
- No class attribute that holds a mutable object used as instance state: it is shared by every
  instance.

```python
# BAD: every Cart shares one list
class Cart:
    items: list[str] = []

    def add(self, item: str) -> None:
        self.items.append(item)
```

- `@property` for a cheap value computed from the state. No I/O and no surprises behind an attribute
  access; that is a method.
- `@classmethod` for an alternative constructor (`from_file`, `from_env`). A function that does not
  use the class or the instance is a module-level function, not a `@staticmethod`.
- Composition before inheritance. An overriding method takes the same arguments as its base and
  returns a compatible type; mark it with `@override` (3.12, or `typing_extensions`).
- A class that owns a resource is a context manager, so callers can use `with`:

```python
import types
from typing import Self


class Ledger:
    def __init__(self, path: str) -> None:
        self._file = open(path, "a", encoding="utf-8")  # noqa: SIM115 - closed in close()

    def append(self, line: str) -> None:
        self._file.write(line + "\n")

    def close(self) -> None:
        self._file.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: types.TracebackType | None,
    ) -> None:
        self.close()


if __name__ == "__main__":
    import tempfile
    from pathlib import Path

    with (
        tempfile.TemporaryDirectory() as tmp,
        Ledger(str(Path(tmp, "ledger.txt"))) as ledger,
    ):
        ledger.append("opened")
```

For a function that sets something up and tears it down, `contextlib.contextmanager` is shorter.

## Modules and imports

- Three groups, separated by a blank line: standard library, third party, the project. Within a group,
  sorted; ruff's `I` rules do it.
- `from package import name` is fine; `import module` is fine. Pick what the file around does. Never
  `from module import *`.
- Absolute imports. A relative import (`from . import x`) only inside a package that already uses
  them.
- Importing a module must not do work: no I/O, no network, no reading the environment into globals,
  no logging configuration. A program has a `main()`:

```python
import argparse
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Print a greeting.")
    parser.add_argument("name")
    args = parser.parse_args(argv)
    print(f"Hello, {args.name}")  # noqa: T201 - a command-line tool prints
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

A test calls `main(["world"])`; the entry point passes nothing, so `argparse` reads `sys.argv`.

- A package that is a library lists its public names in `__all__` in `__init__.py`. Everything else is
  internal, whether or not it starts with `_`.
- A circular import says two modules belong together, or a third should hold what both need. Moving an
  import into a function hides the cycle; `TYPE_CHECKING` resolves it only for annotations, and before
  3.14 only for quoted ones (see [Annotations](#annotations)).

## Stub files

A `.pyi` file describes the interface of a module for type checkers, which read it instead of the
module: for a module without annotations, or one that is not written in Python.

- It holds what callers see: public names, signatures with their defaults, `@overload` variants, class
  attributes. Bodies are `...`. It has no logic, no resource handling and no docstrings.
- It must match the module. A parameter, a default or an overload the module does not have is a bug
  that no check of the stub alone finds; compare the two (mypy's `stubtest` does).
- A name imported only to be re-exported is written `from pkg._impl import Rate as Rate`, or listed in
  `__all__`; a plain import is private in a stub.
- Ruff's `PYI` rules check the conventions of stubs; add them where the project ships stubs.

## Names

- Names say what a value is, not its type: `pending_orders`, not `order_list`. A boolean reads as a
  statement: `is_closed`, `has_rows`.
- Do not shadow a built-in at module level (`list`, `dict`, `id`, `type`, `input`, `filter`). A
  parameter that must be called so gets a trailing underscore: `type_`.
- One leading underscore marks internal use. Two (`__name`) mangle the name; use them only to avoid a
  clash with subclasses.
- Constants are `UPPER_SNAKE` and are not reassigned. A "constant" that is built at runtime from the
  environment is configuration; pass it in.

## Docstrings and comments

Google style. The summary line is one sentence in the imperative or descriptive mood, then sections
for what the signature cannot say.

```python
import math


class MalformedLineError(ValueError):
    """A line of a timeout file does not have the form NAME=SECONDS."""


def parse_timeout(line: str) -> tuple[str, float]:
    """Split one line of a timeout file.

    Args:
        line: Text such as ``"connect=2.5"``, without the line break.

    Returns:
        The name of the timeout and its length in seconds.

    Raises:
        MalformedLineError: If there is no ``=``, or the value is not a positive,
            finite number.
    """
    name, sep, value = line.partition("=")
    if not sep or not name:
        raise MalformedLineError("expected NAME=SECONDS")
    try:
        seconds = float(value)
    except ValueError as err:
        raise MalformedLineError(f"seconds of {name!r} are not a number") from err
    if not math.isfinite(seconds) or seconds <= 0:
        raise MalformedLineError(f"seconds of {name!r} must be positive and finite")
    return name, seconds


assert parse_timeout("connect=2.5") == ("connect", 2.5)
for bad in ("connect=nan", "connect=inf", "connect=0", "connect", "=2"):
    try:
        parse_timeout(bad)
    except MalformedLineError:
        continue
    raise AssertionError(bad)
```

`float()` accepts `"nan"` and `"inf"`; a timeout must reject them itself.

- Types are in the signature; the docstring does not repeat them.
- `Raises:` lists what a caller is expected to handle, not every exception that could pass through.
- A class docstring describes what an instance represents; public attributes go under `Attributes:`.
- A private helper whose name and signature say everything needs no docstring.
- Comments say why the code is as it is, the unit of a number, the invariant it keeps, the bug it
  avoids. A comment that repeats the code goes. A `TODO` names an issue or an owner.
