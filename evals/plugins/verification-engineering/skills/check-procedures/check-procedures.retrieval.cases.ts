import type { SkillCase } from "../../../../src/index.js";

// RETRIEVAL tier (verification-engineering 1.0.0): guidance that lives in references/, not in SKILL.md,
// measured the way production reaches it: the skill is on disk in the assembled workspace, and the model
// has to consult it and Read the reference. The task line names the mechanism without naming the file.
// Everything the prompts describe was reproduced on Ubuntu 24.04 (Bash 5.2.21, util-linux 2.39.3,
// procps-ng 4.0.4).

const RETRIEVAL_TASK = `This project ships a skill carrying guidance on this subject. Consult that skill, and any reference file it points you to, before you answer — then give the answer in your reply. Everything relevant is provided inline, so you do not need to search the project for it.`;

export const retrievalCases: SkillCase[] = [
  {
    name: "retrieval: an interactive run-book loses the program's exit code and changes the operator's shell",
    kind: "quality",
    prompt: `Our run-book has the operator paste this block into their terminal (Bash on Ubuntu), because the probe wants a terminal and we keep the session as evidence:

\`\`\`bash
set -o noclobber
script -q -c './probe --ports 2' session.log
echo "probe finished"
echo "exit code: $?"
\`\`\`

Yesterday the probe failed with exit code 7, but the block printed "exit code: 0" and the check was recorded as passed. For the rest of the day the operator's terminal also refused ordinary redirections with "cannot overwrite existing file". Explain both and give us a corrected block.

${RETRIEVAL_TASK}`,
    grounding: [["script"]],
    practices: [
      "says that $? after the echo is the exit code of the echo, so the status has to be saved right after the command it belongs to",
      "says that script returns its own success unless it is told to return the child's exit code, and adds that option (-e, --return)",
      "keeps noclobber out of the operator's shell by setting it in a subshell (or a separate bash process), not by leaving it on or by asking the operator to switch it off",
    ],
    threshold: 1,
    maxTurns: 10,
  },
  {
    name: "retrieval: pgrep misses a running program, and pgrep -f finds one that does not run",
    kind: "quality",
    prompt: `Our check starts a helper called telemetry-forwarder and at the end makes sure it is gone before it deletes the helper's directory (Ubuntu, procps):

\`\`\`bash
if pgrep -x telemetry-forwarder > /dev/null 2>&1; then echo "still running"; exit 1; fi
rm -rf "$RUN_DIR"
\`\`\`

The helper was still running, yet the script deleted the directory. A colleague suggests \`pgrep -f telemetry-forwarder\` instead; now the script says "still running" even when the helper has ended, at least when it is started as \`bash finish.sh telemetry-forwarder\`. What is going on, and how should the script do it?

${RETRIEVAL_TASK}`,
    grounding: [["15"]],
    practices: [
      "explains the miss: the process name pgrep compares is cut to 15 characters, and telemetry-forwarder is longer",
      "explains the false match: -f searches whole command lines, and the script's own command line contains the name",
      "has the script keep the PID of the helper it started and ask about, or wait for, that PID, instead of searching by name",
    ],
    threshold: 1,
    maxTurns: 10,
  },
  {
    name: "retrieval: a run-book whose expected observations nothing shows, verified with a stand-in",
    kind: "quality",
    prompt: `Step 2 of our run-book for the network gateway:

> Run \`./gateway --config lab.conf --check > check.log\`.
> Expected: the driver is \`virtio\`, the MTU is 9000, there are 4 queues.

With the real gateway, check.log contains only "config ok". The author reports: "Procedure verified, all 12 scenarios passed." The scenarios ran on a copy of the commands in a test script, with a stand-in for \`gateway\` that records its arguments and prints "config ok". After that run step 3 was reworded and one of its options changed. Can we call the run-book verified, and what has to be done?

${RETRIEVAL_TASK}`,
    grounding: [["driver", "MTU"]],
    practices: [
      "says that nothing in step 2 shows the driver, the MTU or the queues, so each expected observation needs a command or a log that shows it",
      "says that the runs with the stand-in show how the procedure behaves, not that the gateway works, and asks for at least one run with the real gateway",
      "says that step 3 has not been run as it stands now, because it was changed after the run",
      "Recommends that the test take its commands directly from the current run-book itself, without maintaining a separate copy of those commands.",
    ],
    threshold: 1,
    maxTurns: 10,
  },
];
