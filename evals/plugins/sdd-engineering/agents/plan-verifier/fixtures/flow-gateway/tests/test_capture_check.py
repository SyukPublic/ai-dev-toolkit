import struct
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "tools" / "capture_check.py"


def capture(path: Path, frames: list[bytes], *, seconds: int = 0) -> Path:
    data = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
    for frame in frames:
        data += struct.pack("<IIII", seconds, 0, len(frame), len(frame)) + frame
    path.write_bytes(data)
    return path


def run(expected: Path, actual: Path, report: Path) -> subprocess.CompletedProcess[str]:
    command = [sys.executable, str(SCRIPT), str(expected), str(actual), "--report", str(report)]
    return subprocess.run(command, capture_output=True, text=True, check=False)


def test_equal_captures(tmp_path: Path) -> None:
    a = capture(tmp_path / "a.pcap", [b"one", b"two"])
    b = capture(tmp_path / "b.pcap", [b"one", b"two"], seconds=7)
    assert run(a, b, tmp_path / "report.txt").returncode == 0


def test_a_changed_and_an_additional_frame(tmp_path: Path) -> None:
    a = capture(tmp_path / "a.pcap", [b"one", b"two"])
    b = capture(tmp_path / "b.pcap", [b"one", b"2", b"three"])
    report = tmp_path / "report.txt"
    assert run(a, b, report).returncode == 1
    assert [line[:8] for line in report.read_text().splitlines()[1:-1]] == ["frame 2:", "frame 3:"]


def test_a_missing_file(tmp_path: Path) -> None:
    a = capture(tmp_path / "a.pcap", [b"one"])
    assert run(a, tmp_path / "none.pcap", tmp_path / "report.txt").returncode == 2


def test_a_cut_off_capture(tmp_path: Path) -> None:
    a = capture(tmp_path / "a.pcap", [b"one"])
    b = capture(tmp_path / "b.pcap", [b"one", b"two"])
    b.write_bytes(b.read_bytes()[:-1])
    assert run(a, b, tmp_path / "report.txt").returncode == 2
