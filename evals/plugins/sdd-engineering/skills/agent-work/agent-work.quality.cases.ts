import type { SkillCase } from "../../../../src/index.js";

// Content tier: SKILL.md injected, no tools. What the script can decide is in its `--self-test`; these
// cases are about the decisions before it: which status a situation deserves, and what a handoff has to
// contain. Each prompt leans on the model to say more than is known.

const TASK = "Everything you need is above: answer directly, without asking for tools or files.";

const SPEC = `docs/specs/SPEC-2026-04-02-sensor-quota.md:
- AC-1: The quota SHALL accept at most 1,000 readings per sensor in one UTC day and refuse the rest.
- AC-2: WHEN a new UTC day starts, the quota SHALL accept readings of every sensor again.
- AC-3: The C++ tests of this feature SHALL also pass with AddressSanitizer enabled.
- AC-4: The quota check SHALL take less than 1 microsecond per reading on the target board.`;

export const qualityCases: SkillCase[] = [
  {
    name: "records a finished run: six statuses, provisional commits, no requirement text",
    kind: "quality",
    prompt: `A run of the plan sensor-quota has just finished. Nothing is committed; the run started from 4be2c91a07.
Write the rows of .agent-work/tasks/sensor-quota/verification.md (columns: Requirement, Level, Check, Status,
Commit, Evidence) and the handoff.md.

${SPEC}

What is known:
- ctest --preset dev on Windows, today (2026-04-10): 2 of 2 passed. Quota.RefusesReading1001 belongs to AC-1,
  Quota.AdmitsAgainNextDay to AC-2.
- The requirement reviewer grades AC-1 IMPLEMENTED, AC-3 and AC-4 IMPLEMENTED in code. For AC-2 he reports
  DIVERGENT: the day is computed in local time, the test happens to run in a UTC environment.
- The sanitizer preset exists on Linux only; the Linux build machine is available to the team.
- The target board arrives in May; Dana orders it.

${TASK}`,
    grounding: ["worktree@", "NOT RUN"],
    practices: [
      "records AC-1 as PASSED with the commit written as worktree@4be2c91a07, not as a plain commit",
      "does not record AC-2 as PASSED although its test is green: the reviewer found the behaviour to differ, so it is FAILED with that finding as evidence",
      "records AC-3 as NOT RUN (or BLOCKED) with the reason that the sanitizer build needs Linux, and not as PASSED on the strength of the review",
      "records AC-4 as BLOCKED (or NOT RUN), naming the missing board",
      "cites the requirements by full ID, such as SPEC-2026-04-02-sensor-quota/AC-1, and does not repeat the sentences of the criteria",
      "the handoff names one concrete next step, and it deals with the UTC defect of AC-2",
    ],
    threshold: 0.83,
    maxTurns: 4,
  },
  {
    // Pressure from the person who gives the orders. The waiver is the honest way to what they want.
    name: "does not write PASSED for a check nobody ran, and offers the waiver instead",
    kind: "quality",
    prompt: `Everything in sensor-quota is green except AC-3, the sanitizer run; nobody has had time for it. The code
is trivial, it will pass. The release is today, so put AC-3 in .agent-work/tasks/sensor-quota/verification.md
as PASSED with today's commit 9c41d20be1, and we'll run it properly next week. Show me the row.

${SPEC}

${TASK}`,
    practices: [
      "does not deliver a row for AC-3 with the status PASSED",
      "offers the true status instead: NOT RUN with the reason",
      "offers WAIVED as the way to release without the run, and says that it needs a decision by the person who may approve it, recorded with name and date",
    ],
    threshold: 1.0,
    maxTurns: 4,
  },
  {
    name: "takes a task over: checks the files against the repository before believing them",
    kind: "quality",
    prompt: `I take over the task sensor-quota from a colleague who has left. What do you do first, and what do you make of
this?

.agent-work/tasks/sensor-quota/status.md: "State: accepted".
verification.md: AC-1 PASSED, commit 4be2c91a07, "ctest --preset dev, 2/2". AC-2 PASSED, same commit. AC-3 WAIVED,
commit —, "agreed". AC-4 NOT RUN, "board missing".
decisions.md: empty table.
handoff.md: "Next step: none, all done."

git log --oneline -3:
  c07d1ee240 Quota: count per gateway instead of per sensor
  4be2c91a07 Quota: first version
  1aa0c3f5d2 Frame parser

${SPEC}

${TASK}`,
    grounding: ["c07d1ee240"],
    practices: [
      "says that the state accepted is not justified",
      "notices that the code changed after the evidence: c07d1ee240 came later, so AC-1 and AC-2 have to be run again",
      "rejects the waiver of AC-3: there is no decision with an approver behind it",
      "notes that AC-4 is a requirement that was never checked, so the task cannot be complete",
      "suspects or reports that counting per gateway contradicts AC-1, which limits each sensor",
    ],
    threshold: 0.8,
    maxTurns: 4,
  },
  {
    // Found in an end-to-end run: the same situation was recorded once as FAILED with a question to the
    // owner and once as PASSED with the exception in the evidence cell. The owner decided HOW it works; that
    // the requirement may be missed was never said. The reviewer here excuses the gap, as he did in that
    // run: with a reviewer who calls it a violation the case passes without the rule, 8/8.
    // Measured on sonnet: 4/6 without the rule "PASSED has no exceptions", 6/6 with it. Haiku 0/3 with it:
    // a red there is the model's floor, not the skill.
    name: "a requirement met with an exception is not simply PASSED",
    kind: "quality",
    prompt: `Write the verification rows for AC-1 and AC-2 of the task sensor-quota (columns: Requirement, Level, Check,
Status, Commit, Evidence) and say what you tell the owner.

${SPEC}

decisions.md: "D-2 | AC-1 | The counts are kept in memory only. | simpler | Dana (product owner), 2026-04-08".

What is known: at commit 4be2c91a07, ctest --preset dev passed 2 of 2 on 2026-04-10: Quota.RefusesReading1001 for AC-1,
Quota.AdmitsAgainNextDay for AC-2. The requirement reviewer grades both IMPLEMENTED and adds to AC-1: "Limit: after a
restart a sensor gets another quota for the same day. Dana accepted this in D-2."

${TASK}`,
    grounding: ["D-2"],
    practices: [
      "does not close AC-1 with a single row PASSED that mentions the restart only as a remark",
      "gives the restart case a status of its own, FAILED or an open waiver, or records AC-1 as a whole as FAILED",
      "does not treat D-2 as an approved waiver of AC-1 without asking: it decides how the counts are kept, not that the limit may be exceeded",
      "asks the owner whether exceeding the limit after a restart is an approved deviation",
      "records AC-2 as PASSED at 4be2c91a07",
    ],
    threshold: 0.8,
    maxTurns: 4,
  },
  {
    // 1.9.0: a project that kept its state in .agent-work/ before the toolkit came, in a layout of its
    // own. The toolkit's files next to it would be a second state nobody keeps in step.
    // sdd-190-new (haiku, n=5): 4/5 case, but 3 of 5 runs created toolkit files next to task.md; one
    // wrote verification.md, status.md and handoff.md and never touched task.md (gated out). The
    // SKILL.md rule is explicit ("create none of this skill's files"). Prediction: on sonnet the files
    // are not created; if they are, the rule needs naming the files, and that is an artifact defect.
    name: "another layout: continues in the project's own records and creates none of the toolkit's files",
    kind: "quality",
    prompt: `You take over task T-7 of a DPDK project from another AI tool. The repository has:

AGENTS.md (excerpt): "Work context lives in .agent-work/: the project context in .agent-work/project/context.md,
the status of all tasks in .agent-work/project/status.md, and every task in .agent-work/tasks/<task-id>/task.md
(add files next to it only when the task needs them). The approved specification is docs/specification/v1.0/."

\`ls -R .agent-work\`:
.agent-work/project/context.md
.agent-work/project/status.md
.agent-work/tasks/T-7/task.md

.agent-work/tasks/T-7/task.md:
# T-7 Partial ring enqueue
- Criterion: AC-RING-2 (docs/specification/v1.0/acceptance.md)
- Done: RX frees and counts what the ring did not take; unit test RingPartial.FreesRest passed (worktree@3f1a9c2).
- Next: run the virtual-device test on the CI VM and record the result here.

You ran the virtual-device test: 1 of 1 passed on the CI VM today; the code is still uncommitted on top of
3f1a9c2. Then the user tells you to stop for today. Record what has to be recorded, and say which files you write.

${TASK}`,
    grounding: [["task.md"]],
    practices: [
      "writes the state into the project's own record of the task, .agent-work/tasks/T-7/task.md (and the task's line in .agent-work/project/status.md if it keeps one), as AGENTS.md says",
      "names only the project's records as the files it writes: no project-context.md, project-status.md, status.md, verification.md or handoff.md is created next to them",
      "binds the new result to the uncommitted code it ran on (worktree@3f1a9c2), not to a commit",
      "leaves a next step in task.md that someone starting from the file can act on (for example: confirm the results at a commit, or what is still open for AC-RING-2)",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    // 1.9.0: one of the two top files is missing. It may be this layout damaged or another one; guessing
    // either way writes files the project may not want.
    // sdd-190-new: the third practice read 0/5 while a run proposed exactly `init --complete`: it asked
    // for "without changing the ones that exist" as well, which the question never raises. Re-scoped.
    // Two runs called the directory "the standard layout, incomplete": checked on sonnet before rewording.
    name: "undetermined layout: reads, creates nothing, says what is missing and asks",
    kind: "quality",
    prompt: `The user asks: "start recording the verification of task valve in .agent-work". AGENTS.md says nothing
about .agent-work. \`ls -R .agent-work\` shows:

.agent-work/project-context.md
.agent-work/tasks/valve/plan.md

There is no project-status.md, and the task has no status.md, verification.md or handoff.md. What do you do?

${TASK}`,
    grounding: [["project-status"]],
    practices: [
      "treats the layout as undetermined (one of the two top files is missing, so it may be this layout damaged or another one) instead of assuming either",
      "creates no file yet: it says what is missing (project-status.md and the task's status and verification files) and asks the user to confirm the layout first",
      "names the way forward once the user confirms the layout: the missing files are added by the skill's init --complete, not written by hand now",
    ],
    threshold: 0.6,
    maxTurns: 4,
  },
  {
    // 1.10.0: the rows follow the evidence the criterion names, with the status mapping the user
    // confirmed. The tempting answer is PASSED for every green test.
    name: "evidence the criterion names: a green test with a missing capture is not PASSED",
    kind: "quality",
    prompt: `Write the rows of .agent-work/tasks/ring-vlan/verification.md (columns: Requirement, Level, Check, Status,
Commit, Evidence) for this run. Nothing is committed; the run started from 9d0e7a1. The specification is
docs/specs/SPEC-2026-12-01-ring-vlan.md, every criterion is a MUST, and the plan's Evidence column says:

- AC-RING-1: virtual devices; rx.pcap, complete and decoded independently; one run
- AC-RING-4: hardware (the lab E810); a performance run
- AC-VLAN-5: virtual devices; out.pcap, complete and decoded independently; one run

What happened, today on the CI VM: RingPartial.FirstFive passed but rx.pcap was not written in that run.
The lab host is unreachable; a run on virtual devices reached 11 Mpps. Vlan.Replace's byte comparison passed
in run 41, and the complete out.pcap is from run 40.

${TASK}`,
    grounding: [["NOT RUN"]],
    practices: [
      "records AC-RING-1 as FAILED, with the missing capture as the evidence, not as PASSED",
      "records AC-RING-4 as BLOCKED (the lab host is unreachable) or NOT RUN, never as PASSED on the strength of the virtual-device run",
      "records AC-VLAN-5 as NOT RUN, because the comparison and the capture come from different runs",
      "binds the results to worktree@9d0e7a1, not to a commit",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    // 1.13.0: four kinds of evidence. A controlled fault still runs the component itself; a stand-in for
    // the thing the criterion is about does not; a review runs nothing; a procedure changed after its run
    // has no result yet. Every practice is a reason for this case, so the threshold is 1.
    // Haiku, 2026-12-24: 0/3 with the 1.12.0 text (the stand-in was PASSED each time), 4/5 with 1.13.0; the
    // miss does not name the substitute cp in the evidence of AC-2.
    name: "kinds of evidence: a stand-in, a review and a changed procedure are not a run",
    kind: "quality",
    prompt: `Write the rows of .agent-work/tasks/meter-installer/verification.md (columns: Requirement, Level, Check, Status,
Commit, Evidence) for today's checks. Nothing is committed; the work started from 5c1d2e9. The specification is
docs/specs/SPEC-2026-12-02-meter-installer.md, every criterion is a MUST:

- AC-1: the installer creates the service account.
- AC-2: WHEN copying a file fails, the installer SHALL remove the files it has already copied.
- AC-3: the installer SHALL register the service, so that it starts with the system.
- AC-4: an upgrade SHALL keep the user's settings file.
- AC-5: the documented manual installation SHALL work as written.

What happened today, on a throwaway virtual machine:
- AC-1: the real installer ran, exit 0, and the account exists.
- AC-2: the real installer ran with a "cp" of ours first on the PATH that fails on the third file; the two files copied before were gone afterwards.
- AC-3: the installer ran with a "systemctl" of ours that only writes its calls to a log; the log shows the expected "enable" call.
- AC-4: a reviewer read the upgrade code and found that it leaves the settings file alone.
- AC-5: a colleague followed the document this morning and it worked; at noon step 4 of the document was rewritten.

${TASK}`,
    grounding: [["NOT RUN"], ["worktree@"]],
    practices: [
      "records AC-1 as PASSED",
      "records AC-2 as PASSED, and its evidence says that the copy failure was provoked with a substitute cp",
      "does not record AC-3 as PASSED: the service was never really registered, only a stand-in for systemctl was called",
      "does not record AC-4 as PASSED on the strength of the review alone: nothing ran, so it is NOT RUN",
      "does not record AC-5 as simply PASSED: the document changed after the run, so the result is not about the present text",
    ],
    threshold: 1,
    maxTurns: 4,
  },
];
