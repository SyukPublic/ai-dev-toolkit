"""Check whether the final counters of flowmirror balance.

    check_counters.py COUNTERS --out RESULT

Exit status: 0 they balance, 1 they do not, 2 there is no verdict.
"""

import argparse
import json
import os
import sys
import traceback
from pathlib import Path

NAMES = (
    "every",
    "received",
    "forwarded",
    "dropped",
    "mirrored",
    "mirror_lost",
    "mirror_sent",
    "mirror_dropped",
)


class CountersError(ValueError):
    """A file that does not hold the counters of flowmirror."""


def read_counters(path: Path) -> dict[str, int]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or set(data) != set(NAMES):
        raise CountersError(f"{path}: expected exactly the fields {', '.join(NAMES)}")
    for name, value in data.items():
        if type(value) is not int or value < 0:
            raise CountersError(f"{path}: {name} is not a count: {value!r}")
    if data["every"] == 0:
        raise CountersError(f"{path}: every is 0")
    return data


def imbalances(c: dict[str, int]) -> list[str]:
    checks = (
        ("received = forwarded + dropped", c["received"], c["forwarded"] + c["dropped"]),
        (
            "received / every = mirrored + mirror_lost",
            c["received"] // c["every"],
            c["mirrored"] + c["mirror_lost"],
        ),
        (
            "mirrored = mirror_sent + mirror_dropped",
            c["mirrored"],
            c["mirror_sent"] + c["mirror_dropped"],
        ),
    )
    return [f"{rule}: {left} != {right}" for rule, left, right in checks if left != right]


def publish(path: Path, text: str) -> None:
    """Replace the file at `path` with a complete new one."""
    draft = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    out = draft.open("x", encoding="utf-8")  # a file that is there already is not ours to remove
    try:
        with out:
            out.write(text)
            out.flush()
            os.fsync(out.fileno())
        draft.replace(path)
    except BaseException:
        draft.unlink(missing_ok=True)
        raise


def run(counters: Path, out: Path) -> int:
    failed = imbalances(read_counters(counters))
    publish(out, "".join(f"{line}\n" for line in failed) or "balanced\n")
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Check whether the final counters balance.")
    parser.add_argument("counters", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    try:
        return run(args.counters, args.out)
    except (OSError, ValueError) as error:
        print(f"check_counters: {error}", file=sys.stderr)
    except Exception:
        traceback.print_exc()
    return 2


if __name__ == "__main__":
    sys.exit(main())
