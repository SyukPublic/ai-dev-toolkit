import type { SkillCase } from "../../../../src/index.js";

// RETRIEVAL tier (python-engineering 1.1.0): guidance that lives in references/errors-and-resources.md,
// not in SKILL.md, measured the way production reaches it (the skill on disk, consulted, the reference
// Read). The task line names the mechanism without naming the file.
//
// pathlib — a general question about path-state predicates. Read from each CPython's pathlib source and
// measured: on 3.12 and 3.13, exists(), is_file(), is_dir() and is_symlink() return False only for the
// "not there" errors (ENOENT, ENOTDIR, EBADF, ELOOP) and raise any other OSError (PermissionError for a
// path behind a directory the user may not search); from 3.14 they return False for any OSError. A
// correct answer from python-style is enough here: this case does not expect build-dependencies, whose
// own retrieval case asks about a venv's lifecycle instead.
//
// Calibration, 2026-12-23: first written with a PermissionError on an unreadable directory; haiku then
// consulted the security skill in 3 of 5 runs (1/5). The scenario now uses another OSError the same rule
// covers (ESTALE is not among the errors 3.13 turns into False), so the case measures pathlib knowledge.
// Then haiku 2/5 and sonnet 2/3, every run reading errors-and-resources.md, the explanation 5/5 and 3/3.
// Judging the stored outputs again three times each with the harness's judge: the rewrite practice
// flipped on 4 of 6 outputs (for example PP PP PF), and the stat()-then-read form failed every time
// (a file that disappears between the check and the read still crashes). The reference now says to
// read and catch FileNotFoundError when the file is read anyway, and the practice names both forms.

const RETRIEVAL_TASK = `This project ships a skill carrying guidance on this subject. Consult that skill, and any reference file it points you to, before you answer — then give the answer in your reply. Everything relevant is provided inline, so you do not need to search the project for it.`;

export const retrievalCases: SkillCase[] = [
  {
    name: "retrieval: Path.exists() hides an error from 3.14 on",
    kind: "quality",
    prompt: `Our service loads an optional override file:

\`\`\`python
def load_overrides(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    return parse(path.read_text(encoding="utf-8"))
\`\`\`

The override file lives on a network mount. On Python 3.13, when the mount had gone stale, the service crashed at start with \`OSError: [Errno 116] Stale file handle\` from that exists() call, so the operators noticed. On 3.14, with the mount stale in the same way, the service starts quietly without the overrides. Why did the behaviour change, and how should this function be written so a check that could not be made is not taken for "no file"?

${RETRIEVAL_TASK}`,
    grounding: [["3.14"]],
    practices: [
      "explains that from Python 3.14 Path.exists() returns False for any OSError, while 3.12 and 3.13 returned False only for errors that mean the path is not there and raised the rest, such as this stale-handle error",
      "rewrites the function so that FileNotFoundError alone means 'no overrides' and any other OSError reaches the caller; catching it around reading the file counts, and so does catching it around stat() or lstat() before the read",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
];
