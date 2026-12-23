"""Write the tested code blocks of references/*.md into a directory.

    python3 extract_blocks.py REFERENCES_DIR OUT_DIR

A fenced block in cmake, python or bash whose first line is `# file: <name>` is written to
OUT_DIR/<name>. Every other block in those languages must start with `# fragment` or `# BAD`, so no
example is left untested by accident. Exit 0 when every block is accounted for, 2 otherwise.
"""

import re
import sys
from pathlib import Path

FENCE = re.compile(r"^```(\w+)\s*$")
LANGUAGES = {"cmake", "python", "bash"}
MARKERS = ("# fragment", "# BAD")


def blocks(text: str) -> list[tuple[str, int, list[str]]]:
    found: list[tuple[str, int, list[str]]] = []
    language: str | None = None
    start = 0
    body: list[str] = []
    for number, line in enumerate(text.split("\n"), start=1):
        if language is None:
            match = FENCE.match(line)
            if match:
                language, start, body = match.group(1), number, []
        elif line.startswith("```"):
            found.append((language, start, body))
            language = None
        else:
            body.append(line)
    if language is not None:
        raise ValueError(f"block opened at line {start} is not closed")
    return found


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    references, out = Path(argv[1]), Path(argv[2])
    out.mkdir(parents=True, exist_ok=True)
    problems, written = [], []
    for path in sorted(references.glob("*.md")):
        try:
            found = blocks(path.read_text(encoding="utf-8"))
        except ValueError as exc:
            problems.append(f"{path.name}: {exc}")
            continue
        for language, line, body in found:
            if language not in LANGUAGES:
                continue
            first = body[0] if body else ""
            if first.startswith("# file: "):
                name = first[len("# file: "):].strip()
                if "/" in name or name in written:
                    problems.append(f"{path.name}:{line}: bad or repeated file name {name!r}")
                    continue
                (out / name).write_text("\n".join(body) + "\n", encoding="utf-8")
                written.append(name)
            elif not first.startswith(MARKERS):
                problems.append(f"{path.name}:{line}: a {language} block without '# file:', '# fragment' or '# BAD'")
    for name in written:
        print(f"extracted {name}")
    for problem in problems:
        print(f"ERROR {problem}", file=sys.stderr)
    return 2 if problems or not written else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
