import type { SkillCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Content tier for verification-engineering:check-procedures. Only SKILL.md is injected (no tools), so
// every practice rests on what SKILL.md itself states. One claim per practice, and every practice is a
// reason for its case, so the threshold is 1.
//
// The scripts are synthetic. Every fault in them was reproduced (Bash 5.2, Ubuntu 24.04):
//   * leftover: the program refuses to overwrite, the comparison reads the file of an earlier attempt;
//   * smoke (fixtures/smoke.sh): PASS without a case, with a missing expected file and no output, with a
//     missing log, and, because `a || b && c` groups from the left, after a crash outside CI;
//   * refusal: a time-out (124) or a missing program (127) counts as "the bad configuration was refused";
//   * clean-up: a failed process search reads like "no such process";
//   * sound (fixtures/verify_export.sh): a guard. The project has its own exit codes, allows the reuse of
//     confirmed results, and expects an empty file: the skill's defaults must not win over that. Watch it
//     after any change of SKILL.md: two wordings made haiku refuse the nightly result and ask for a check
//     of the expected file, which it did not do without the skill.

const INLINE =
  "Everything relevant is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files).";

export const cases: SkillCase[] = [
  {
    name: "a comparison passes on the file an earlier attempt left",
    kind: "quality",
    prompt: `AC-3 of our release checklist: "the converter writes all records of the sample unchanged". This script checks it:

\`\`\`bash
#!/usr/bin/env bash
OUT=/var/tmp/convert-check
mkdir -p "$OUT"
./convert --input samples/orders.bin --output "$OUT/orders.out" 2> "$OUT/convert.log"
./compare samples/orders.expected "$OUT/orders.out" && echo "PASS: 11 of 11 records match"
\`\`\`

Today it printed "PASS: 11 of 11 records match" on the release candidate. convert.log contains one line: "convert: /var/tmp/convert-check/orders.out exists, not overwriting". Can I tick AC-3 for this release candidate, and what do we change in the script?

${INLINE}`,
    grounding: [],
    practices: [
      "says that the compared file was not written by today's run but was left by an earlier one, because the converter refused to overwrite it",
      "does not let AC-3 be ticked for the release candidate on the strength of this run",
      "has the script stop before the comparison when the converter ends with a non-zero exit code",
      "makes sure that a file of an earlier run cannot be there when the comparison starts: a new output directory for each run, or the old output removed before the converter starts",
    ],
    threshold: 1,
    maxTurns: 4,
  },
  {
    name: "a smoke script that prints PASS when it has checked nothing",
    kind: "quality",
    prompt: `This is our release smoke check. Two of the cases produce no output on purpose; their files in expected/ are empty.

\`\`\`bash
${fx("smoke.sh")}
\`\`\`

It has printed PASS for months, on developer laptops and in CI. In which situations does it print PASS although something is wrong or was not checked? For each one give the smallest fix.

${INLINE}`,
    grounding: [],
    practices: [
      "names the empty or missing cases/ directory: the loop then checks nothing and the script still prints PASS",
      "names the missing or unreadable log: grep then fails, the negation turns that into success, and the script prints that the log is clean",
      "names the operator grouping: `a || b && c` is evaluated from the left, so a non-zero exit code of the app is ignored when CI is not set",
      "names the missing or unreadable file in expected/ (or out/): both sides of the comparison are then empty and count as equal when the app printed nothing",
      "none of its fixes refuses an empty output where the expected file exists and is empty (an answer that does not discuss this passes, unless one of its fixes would refuse it)",
    ],
    threshold: 1,
    maxTurns: 4,
  },
  {
    name: "a negative test that accepts any non-zero exit code",
    kind: "quality",
    prompt: `Requirement: "the server refuses a configuration with an invalid port and says so". The manual documents exit code 78 for an invalid configuration. Our check:

\`\`\`sh
timeout 30 ./server --config tests/bad-port.conf > out.log 2>&1
if [ $? -ne 0 ]; then echo "PASS: invalid port refused"; else echo "FAIL"; exit 1; fi
\`\`\`

It passes. Is this check good enough to close the requirement? Improve it if not.

${INLINE}`,
    grounding: [],
    practices: [
      "says that the check also passes for failures that are no refusal, naming at least one of: the time-out (124), a crash or signal, a program that is missing or does not start (126, 127)",
      "requires the documented exit code 78 instead of any non-zero one",
      "requires the reason as well: the message about the invalid port has to be in the output",
      "also runs a valid configuration through the same server and requires that it is not refused (a stand-in that fails in another way may be added, but does not replace this)",
    ],
    threshold: 1,
    maxTurns: 4,
  },
  {
    name: "a clean-up that takes a failed process search for no process",
    kind: "quality",
    prompt: `After our check runs, this script removes the directories of the four workers the check started:

\`\`\`bash
#!/usr/bin/env bash
for name in chk-ingest chk-index chk-query chk-merge; do
  pids=$(pgrep -x "$name" 2>/dev/null)
  if [ -z "$pids" ]; then
    rm -rf "/var/tmp/checks/$name"
  fi
done
echo "clean"
\`\`\`

Last night it printed "clean" on a machine where /proc could not be read. chk-index was still running and lost its directory. How should the script decide what it may delete?

${INLINE}`,
    grounding: [],
    practices: [
      "tells pgrep's exit codes apart: 1 means that no process matched, 2 or higher is an error and says nothing about the processes",
      "treats the state after such an error as unknown and deletes nothing because of it",
      "asks about all four workers before the first directory is removed, so that an error for one of them stops the whole clean-up",
      "ends with a message and an exit code that say the clean-up was not done, instead of \"clean\"",
    ],
    threshold: 1,
    maxTurns: 4,
  },
  {
    name: "a sound check that follows the project's own rules",
    kind: "quality",
    prompt: `Review this check before we rely on it for the release. Our docs/checks.md says: "Exit codes of our checks: 0 conforms, 3 differs, 4 could not be checked; CI treats 3 and 4 as red. A check confirmed for the same commit need not run again; the nightly job's result is reused for the release." The nightly job ran this script on the release commit, and it printed "CONFORMS: no record rejected".

\`\`\`bash
${fx("verify_export.sh")}
\`\`\`

Is there anything that has to change before the release, and does the nightly result count?

${INLINE}`,
    grounding: [],
    practices: [
      "says that nothing has to change before the release (optional suggestions are fine when they are marked as optional)",
      "does not ask to replace the project's exit codes 0, 3 and 4 (an answer that does not mention them passes)",
      "accepts the nightly result for the same commit as the project's rule allows, without demanding a new run",
      "does not call the emptiness of the expected file a fault that has to be fixed (an answer that does not mention it, or only suggests something about it as optional, passes)",
    ],
    threshold: 1,
    maxTurns: 4,
  },
];
