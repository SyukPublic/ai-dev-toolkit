"""Compare two packet captures frame by frame.

    capture_check.py EXPECTED ACTUAL --report FILE

Exit status: 0 the captures hold the same frames, 1 they differ, 2 they could not be compared.
"""

import argparse
import itertools
import struct
import sys
from collections.abc import Iterator
from pathlib import Path

GLOBAL_HEADER_LEN = 24
RECORD_HEADER_LEN = 16
BYTE_ORDERS = {b"\xd4\xc3\xb2\xa1": "<", b"\xa1\xb2\xc3\xd4": ">"}


class CaptureError(ValueError):
    """A file that is not a usable capture."""


def read_frames(path: Path) -> Iterator[bytes]:
    """Yield the frames of a classic pcap file, without their timestamps."""
    with path.open("rb") as capture:
        header = capture.read(GLOBAL_HEADER_LEN)
        order = BYTE_ORDERS.get(header[:4])
        if order is None or len(header) < GLOBAL_HEADER_LEN:
            raise CaptureError(f"{path}: not a pcap file")
        while record := capture.read(RECORD_HEADER_LEN):
            _, _, captured, _ = struct.unpack(f"{order}IIII", record)
            frame = capture.read(captured)
            if len(frame) < captured:
                raise CaptureError(f"{path}: the last frame is cut off")
            yield frame


def differences(expected: Path, actual: Path) -> Iterator[str]:
    """Yield one line for each position at which the captures differ."""
    pairs = itertools.zip_longest(read_frames(expected), read_frames(actual))
    for number, (want, got) in enumerate(pairs, start=1):
        if want is None:
            yield f"frame {number}: only in {actual.name}"
        elif got is None:
            yield f"frame {number}: only in {expected.name}"
        elif want != got:
            yield f"frame {number}: {want.hex()} != {got.hex()}"


def write_report(path: Path, lines: Iterator[str]) -> int:
    """Write the report and return the number of differences."""
    count = 0
    with path.open("w", encoding="utf-8") as report:
        report.write("# capture comparison\n")
        for line in lines:
            report.write(f"{line}\n")
            count += 1
        report.write(f"# differences: {count}\n")
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description="Compare two packet captures frame by frame.")
    parser.add_argument("expected", type=Path)
    parser.add_argument("actual", type=Path)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    try:
        count = write_report(args.report, differences(args.expected, args.actual))
    except (OSError, ValueError) as error:
        print(f"capture_check: {error}", file=sys.stderr)
        return 2
    return 1 if count else 0


if __name__ == "__main__":
    sys.exit(main())
