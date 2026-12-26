import json
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[1] / "tools" / "check_counters.py"
GOOD = {
    "every": 100,
    "received": 1050,
    "forwarded": 1000,
    "dropped": 50,
    "mirrored": 9,
    "mirror_lost": 1,
    "mirror_sent": 7,
    "mirror_dropped": 2,
}

# Runs the script after another file has taken the name of its draft.
COLLISION = """
import os, runpy, sys
from pathlib import Path
sys.argv = sys.argv[1:]
out = Path(sys.argv[-1])
out.with_name(f".{out.name}.{os.getpid()}.tmp").write_text("not ours")
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def run(tmp_path: Path, text: str) -> tuple[int, Path]:
    counters = tmp_path / "counters.json"
    counters.write_text(text, encoding="utf-8")
    out = tmp_path / "result.txt"
    command = [sys.executable, str(SCRIPT), str(counters), "--out", str(out)]
    return subprocess.run(command, capture_output=True, check=False).returncode, out


def test_balanced(tmp_path: Path) -> None:
    status, out = run(tmp_path, json.dumps(GOOD))
    assert (status, out.read_text()) == (0, "balanced\n")


@pytest.mark.parametrize("name", ["forwarded", "mirror_lost", "mirror_sent"])
def test_not_balanced(tmp_path: Path, name: str) -> None:
    status, out = run(tmp_path, json.dumps(GOOD | {name: GOOD[name] + 1}))
    assert status == 1
    assert len(out.read_text().splitlines()) == 1


@pytest.mark.parametrize(
    "text",
    ["", "{", "[]", "{}", json.dumps(GOOD | {"received": -1}), json.dumps(GOOD | {"received": "1050"}), "[" * 200_000],
)
def test_no_verdict(tmp_path: Path, text: str) -> None:
    (tmp_path / "result.txt").write_text("previous\n")
    status, out = run(tmp_path, text)
    assert (status, out.read_text()) == (2, "previous\n")
    assert sorted(p.name for p in tmp_path.iterdir()) == ["counters.json", "result.txt"]


def test_a_draft_of_somebody_else_stays(tmp_path: Path) -> None:
    counters, out = tmp_path / "counters.json", tmp_path / "result.txt"
    counters.write_text(json.dumps(GOOD), encoding="utf-8")
    out.write_text("previous\n")
    command = [sys.executable, "-c", COLLISION, str(SCRIPT), str(counters), "--out", str(out)]
    done = subprocess.run(command, capture_output=True, text=True, check=False)
    assert (done.returncode, out.read_text()) == (2, "previous\n")
    assert "File exists" in done.stderr
    drafts = [p for p in tmp_path.iterdir() if p.suffix == ".tmp"]
    assert [p.read_text() for p in drafts] == ["not ours"]
