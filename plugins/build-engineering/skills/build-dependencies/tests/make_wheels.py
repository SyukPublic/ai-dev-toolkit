"""Write synthetic wheels into a directory, offline, with the standard library only.

    python3 make_wheels.py OUT_DIR

Each wheel holds one module and the metadata pip and uv read (METADATA, WHEEL, RECORD). The
packages, versions, markers and tags are chosen to tell apart universal and platform-specific
resolution and wheel availability per interpreter:

    alpha 1.0.0   py3-none-any   requires beta>=1.0, gamma (Windows only), delta (Python < 3.13)
    beta  1.0.0, 1.1.0           py3-none-any
    gamma 1.0.0   py3-none-any
    delta 1.0.0   py3-none-any
    fastext 2.0.0 cp312 and cp313 manylinux_2_17_x86_64 wheels only (no cp314, no sdist)
    zeta  1.0.0   py3-none-any   (not required by anything: an extra package)
"""

import base64
import hashlib
import sys
import zipfile
from pathlib import Path

PACKAGES: list[tuple[str, str, str, list[str]]] = [
    ("alpha", "1.0.0", "py3-none-any",
     ["beta>=1.0", 'gamma; sys_platform == "win32"', 'delta; python_version < "3.13"']),
    ("beta", "1.0.0", "py3-none-any", []),
    ("beta", "1.1.0", "py3-none-any", []),
    ("gamma", "1.0.0", "py3-none-any", []),
    ("delta", "1.0.0", "py3-none-any", []),
    ("fastext", "2.0.0", "cp312-cp312-manylinux_2_17_x86_64", []),
    ("fastext", "2.0.0", "cp313-cp313-manylinux_2_17_x86_64", []),
    ("zeta", "1.0.0", "py3-none-any", []),
]


def record_line(name: str, data: bytes) -> str:
    digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
    return f"{name},sha256={digest},{len(data)}"


def write_wheel(out: Path, name: str, version: str, tag: str, requires: list[str]) -> Path:
    dist_info = f"{name}-{version}.dist-info"
    pure = tag == "py3-none-any"
    files: dict[str, bytes] = {
        f"{name}.py": f'VERSION = "{version}"\n'.encode(),
        f"{dist_info}/METADATA": "\n".join(
            ["Metadata-Version: 2.1", f"Name: {name}", f"Version: {version}", "Requires-Python: >=3.12"]
            + [f"Requires-Dist: {req}" for req in requires]
        ).encode() + b"\n",
        f"{dist_info}/WHEEL": "\n".join(
            ["Wheel-Version: 1.0", "Generator: make_wheels.py", f"Root-Is-Purelib: {str(pure).lower()}",
             f"Tag: {tag}"]
        ).encode() + b"\n",
    }
    record = [record_line(path, data) for path, data in files.items()] + [f"{dist_info}/RECORD,,"]
    files[f"{dist_info}/RECORD"] = ("\n".join(record) + "\n").encode()
    path = out / f"{name}-{version}-{tag}.whl"
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for member, data in files.items():
            info = zipfile.ZipInfo(member, date_time=(2026, 1, 1, 0, 0, 0))
            archive.writestr(info, data)
    return path


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    out = Path(argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for name, version, tag, requires in PACKAGES:
        print(write_wheel(out, name, version, tag, requires).name)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
