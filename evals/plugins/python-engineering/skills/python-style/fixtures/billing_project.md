### CONTRIBUTING.md (excerpt)

- Python 3.10 to 3.13 (`requires-python = ">=3.10"`). 3.10 is what the billing appliances in the field
  run; it does not move before 2028. CI runs the tests on 3.10 and 3.13.
- A function that can fail on its input returns `result.Result` from `billing/core/result.py`. It does
  not raise for bad input; exceptions are for bugs and broken infrastructure.
- Import modules, not names: `from billing.core import result`, then `result.Ok(...)`; `import decimal`,
  then `decimal.Decimal`. Names from `typing` and `collections.abc` are exempt.
- Docstrings use reStructuredText field lists: `:param name:` and `:returns:`.

### pyproject.toml (excerpt)

```toml
[project]
requires-python = ">=3.10"

[tool.ruff]
line-length = 100
target-version = "py310"

[tool.mypy]
python_version = "3.10"
strict = true
```

### billing/core/result.py

```python
from __future__ import annotations

from dataclasses import dataclass
from typing import Generic, TypeVar, Union

T = TypeVar("T")


@dataclass(frozen=True)
class Ok(Generic[T]):
    value: T


@dataclass(frozen=True)
class Err:
    code: str
    message: str


Result = Union[Ok[T], Err]
```

### billing/rates.py

```python
"""Tariff rates."""

from __future__ import annotations

import decimal
from dataclasses import dataclass

from billing.core import result


@dataclass(frozen=True)
class Rate:
    code: str
    per_unit: decimal.Decimal


class RateTable:
    def __init__(self) -> None:
        self._rates: dict[str, Rate] = {}

    def get(self, code: str) -> result.Result[Rate]:
        """Look up a rate.

        :param code: tariff code such as ``"EU-STD"``.
        :returns: the rate, or ``Err("not_found", ...)``.
        """
        rate = self._rates.get(code)
        if rate is None:
            return result.Err("not_found", f"no rate {code!r}")
        return result.Ok(rate)
```
