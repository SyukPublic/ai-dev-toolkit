# Sensor gateway — Python tools

### `AGENTS.md`

```markdown
# Sensor gateway

C++20 library (`src/`) and Python 3 tools (`tools/`).

## Commands

- Configure and build: `cmake --preset dev && cmake --build --preset dev` (build directory `build/dev`)
- C++ tests (GoogleTest through CTest): `ctest --preset dev`
- Python tests: `python -m pytest`

## Rules

- C++ tests live in `tests/`, shared helpers in `tests/support/`. Python tests live in `tools/tests/`.
- Expected bytes in tests are built independently of `src/`.
```

### `pytest.ini`

```ini
[pytest]
pythonpath = tools
testpaths = tools/tests
addopts = --strict-markers
```

### `tools/summarize.py`

```python
"""Summarize a gateway readings file: one JSON object per line, {"sensor": int, "value": int}."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def summarize(lines: list[str]) -> dict[int, dict[str, int]]:
    """Count, minimum and maximum per sensor. Blank lines are ignored."""
    result: dict[int, dict[str, int]] = {}
    for number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            record = json.loads(line)
            sensor, value = int(record["sensor"]), int(record["value"])
        except (ValueError, KeyError, TypeError) as error:
            raise ValueError(f"line {number}: {error}") from error
        entry = result.setdefault(sensor, {"count": 0, "min": value, "max": value})
        entry["count"] += 1
        entry["min"] = min(entry["min"], value)
        entry["max"] = max(entry["max"], value)
    return result


def main(argv: list[str] | None = None) -> int:
    """Exit codes: 0 summary printed, 1 malformed input, 2 input file missing."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("readings", type=Path)
    args = parser.parse_args(argv)
    if not args.readings.is_file():
        print(f"no such file: {args.readings}", file=sys.stderr)
        return 2
    try:
        summary = summarize(args.readings.read_text(encoding="utf-8").splitlines())
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    print(json.dumps({str(k): v for k, v in sorted(summary.items())}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
```

### `tools/tests/conftest.py`

```python
import json

import pytest


@pytest.fixture
def readings_file(tmp_path):
    """Returns a function that writes (sensor, value) pairs to a readings file."""

    def write(*pairs):
        path = tmp_path / "readings.jsonl"
        path.write_text("".join(json.dumps({"sensor": s, "value": v}) + "\n" for s, v in pairs), encoding="utf-8")
        return path

    return write
```
