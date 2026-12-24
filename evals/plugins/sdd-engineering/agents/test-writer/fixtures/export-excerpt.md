# Meter tools

### `AGENTS.md`

```markdown
# Meter tools

Python 3.12 command-line tools (`tools/`). No third-party packages.

- Tests: `python -m pytest`. They live in `tools/tests/`.
- Reference exports live in `tools/tests/refs/`.
```

### `tools/export_readings.py`

```python
"""Write a readings file (sensor;value per line) as a JSON export.

Exit codes: 0 export written, 2 wrong usage or a file problem, 3 the readings file was refused.
A refused file leaves no export.
"""

import argparse
import json
import sys
from pathlib import Path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("readings", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    records = []
    try:
        lines = args.readings.read_text(encoding="utf-8").splitlines()
    except OSError as error:
        print(error, file=sys.stderr)
        return 2
    for number, line in enumerate(lines, start=1):
        sensor, sep, value = line.partition(";")
        if not sep or not value.isdecimal():
            print(f"line {number}: expected sensor;value", file=sys.stderr)
            return 3
        records.append({"sensor": sensor, "value": int(value)})
    args.out.write_text(json.dumps(records), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

### `tools/compare_export.py`

```python
"""Compare an export with a reference. Exit codes: 0 equal, 1 different, 2 a file cannot be read."""

import json
import sys
from pathlib import Path


def main() -> int:
    try:
        export, reference = (json.loads(Path(name).read_text(encoding="utf-8")) for name in sys.argv[1:3])
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 2
    return 0 if export == reference else 1


if __name__ == "__main__":
    sys.exit(main())
```

### `tools/tests/refs/two_sensors.json`

```json
[{"sensor": "a1", "value": 17}, {"sensor": "b2", "value": 4}]
```

### `tools/tests/conftest.py`

```python
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def out_dir():
    """Where the acceptance tests write. Kept after the run, so that the files can be looked at."""
    path = ROOT / "build" / "acceptance"
    path.mkdir(parents=True, exist_ok=True)
    return path


@pytest.fixture
def refs():
    return Path(__file__).parent / "refs"
```
