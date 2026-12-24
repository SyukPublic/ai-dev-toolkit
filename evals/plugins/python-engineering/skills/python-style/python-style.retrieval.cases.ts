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
  {
    // python-engineering 1.2.0. os.replace() is the reference's older example and the tempting answer here:
    // it overwrites. An exists() check before it leaves a gap. The moment of publication decides what a
    // later failure may still change. Every practice is required, so the threshold is 1.
    // Haiku, 2026-12-24: 0/3 with the 1.1.0 text (os.replace each time), 4/6 with 1.2.0. One miss loaded
    // another skill (security) and never read this one; one printed the verdict although nothing was
    // published.
    name: "retrieval: publishing a report that must not replace an earlier one",
    kind: "quality",
    prompt: `Our Python 3.12 check tool (Linux, local ext4 disk) finds a verdict and publishes it as a JSON file that other programs pick up from the directory the moment it appears. A report that is already there must never be replaced, two runs may finish at the same moment, and nobody may ever see half a file. The tool exits 0 for PASS and 1 for FAIL, and 2 if it could not do its job.

Write \`publish_report(path: Path, report: dict[str, object]) -> None\` and the end of \`main()\` that calls it, prints the verdict and returns the exit code. What happens to the verdict and the exit code if a step fails before the report is visible, and if one fails after?

${RETRIEVAL_TASK}`,
    grounding: [["os.link", "hardlink_to", ".link("]],
    practices: [
      "writes the document completely to a temporary file in the destination directory, and closes it, before anything appears under the final name",
      "publishes with os.link() (or Path.hardlink_to()), which fails if the destination exists, and not with os.replace() or an exists() check before a rename",
      "a failure before the link exists, an existing destination included, ends with exit code 2 and prints no PASS or FAIL as if it had been published",
      "a failure to remove the temporary name after the link was made is only a warning that names the path left behind; the verdict and its exit code stay",
    ],
    threshold: 1,
    maxTurns: 10,
  },
  {
    // python-engineering 1.2.0. Three things that look alike and call for different answers.
    // Every practice is required, so the threshold is 1. Haiku, 2026-12-24: 0/3 with the 1.1.0 text (two of
    // the three ran out of turns before an answer), 3/3 with 1.2.0.
    name: "retrieval: a record file with declared lengths",
    kind: "quality",
    prompt: `Our Python 3.12 tool reads capture files made by a small recorder. After an 8-byte file header come records: a 12-byte little-endian header (timestamp, captured length, original length, each an unsigned 32-bit integer) and then as many data bytes as were captured. The recorder keeps at most 4096 bytes of a message, so the captured length can be smaller than the original one. Files come from machines that lose power, and some are damaged.

Write \`read_records(stream: BinaryIO)\`, which yields the records after the file header. Our comparison must be able to tell a short message, a message the recorder cut, and a damaged file apart.

${RETRIEVAL_TASK}`,
    grounding: [["4096", "4_096"]],
    practices: [
      "checks the declared captured length against the recorder's 4096-byte maximum before reading that many bytes",
      "treats fewer bytes than declared, in a record header or in the data, as a damaged or cut-off file and raises an error, while no bytes at all at a record boundary is the normal end",
      "keeps the original length with the record (or a flag derived from it), so that a cut message is recognised by captured length < original length and not treated as damage",
      "says where the 4096 limit comes from (the recorder's own maximum), in a comment, a constant's name or a docstring, rather than leaving a bare number",
    ],
    threshold: 1,
    maxTurns: 10,
  },
];
