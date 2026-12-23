"""Write build/environment.json for the release notes."""

import json
import subprocess
from pathlib import Path

INVENTORY = (
    "import importlib.metadata as m, json; "
    "print(json.dumps({'packages': [[d.metadata['Name'], d.version] for d in m.distributions()]}))"
)


def venv_section(path: Path) -> dict:
    try:
        (path / "pyvenv.cfg").read_text()
    except OSError:
        return {"venv": "missing"}
    done = subprocess.run(
        [str(path / "bin" / "python"), "-c", INVENTORY], capture_output=True, text=True
    )
    if done.returncode == 0:
        return {"venv": "ok", "packages": json.loads(done.stdout)["packages"]}
    return {"venv": "broken"}


def main() -> None:
    report = {"venv": venv_section(Path(".venv")), "compiler": "see CMakeCache.txt"}
    Path("build/environment.json").write_text(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
