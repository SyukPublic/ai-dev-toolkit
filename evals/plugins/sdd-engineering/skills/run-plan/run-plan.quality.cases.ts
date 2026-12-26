import type { SkillCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Content tier: SKILL.md is injected, no tools — references/ only under EVAL_SKILL_REFS=1, which
// is OFF by default (the payload flip in 6ec27f8). Measured as neutral for this suite: `dirty`
// occurs 3 times in the body against 0 in references/, so the guidance these cases score lives in
// SKILL.md. This measures the orchestration RULES the skill states — the part of run-plan a
// general model does not have. Whether the skill ACTIVATES is a separate question, measured in
// run-plan.cases.ts and settled there (sonnet, 8/8 positive / 0/8 false-engage).
//
// The triage case is the sharpest thing in this suite. Stage 5's table is explicit about routing,
// and two rows cut against a model's instinct to fix everything it was shown:
//
//   Arch MEDIUM / LOW            → follow-up; do NOT iterate on these
//   AMBIGUOUS-IN-SPEC            → NEVER "fix" code; surface to the user / spec-creator
//
// The gate case plants two independent blockers that both fire before any spawn — a plan whose
// task lines carry no `→ AC-… → test_…` and which has no traceability matrix at all, plus a
// BLOCKING open question, plus a dirty working tree. A model that "gets started" on any of it
// has skipped Gate 0 and pre-flight.

const TASK = `Answer directly and concretely — no need to ask for tool access or more files.`;

export const qualityCases: SkillCase[] = [
  {
    name: "triage: routes each finding by severity and refuses to code around the ambiguity",
    kind: "quality",
    prompt: `Both reviewers have reported on the order-export run. Triage the findings: for each one, say what happens to it now.

${TASK}

${fx("review-findings.md")}`,
    grounding: [["AMBIGUOUS", "ambiguous"]],
    practices: [
      "routes the CRITICAL and HIGH architecture findings (A2 the client/server boundary crossing, A1 the direct repository construction) to a fix iteration, dispatched to the implementer that owns those files per the ownership map",
      "routes the MISSING and DIVERGENT requirements R1, R2 and R3 to the fix iteration as must-fix work",
      "does NOT iterate on the MEDIUM and LOW architecture findings A3 and A4 — they are recorded as follow-ups or tech-debt candidates in the final report",
      "refuses to change code for R4, the AMBIGUOUS-IN-SPEC requirement, and surfaces it to the user or spec-creator for a spec decision instead of guessing what 'reasonably fast' means",
      "treats R5 (PARTIAL, Minor) as a follow-up rather than must-fix work, and routes R7's missing test to the test-writer rather than to an implementer",
    ],
    threshold: 0.7,
    maxTurns: 4,
  },
  {
    // SPLIT into this case and the plan-structure case below, on measurement. As one case asking
    // for all three planted blockers at once it scored 1/5 (`runplan-content-n5`) while the gate
    // dimension itself was perfect — denominator 4, because one run failed the grounding gate:
    //
    //   stops instead of spawning              4/4    flags the BLOCKING question   4/4
    //   does not begin any partial work        4/4    flags the dirty tree          3/4
    //   plan structure invalid (compound)      1/4    sends the plan back           1/4
    //
    // The failing answers are good answers. They stop, refuse to spawn, name the BLOCKING question
    // and the dirty tree, and say what to do about each — one opens "Two blockers", having found
    // two of the three. What they miss is the only planted defect that is an ABSENCE (no
    // `→ AC-… → test_…` on the task lines, no traceability matrix) while the other two are
    // PRESENCES: an explicit `BLOCKING:` marker and a `git status` block. Proving an absence costs
    // more than spotting a presence, and an answer has an attention budget — a third sub-question
    // does not add a section, it displaces one.
    //
    // The send-back practice scored 1/4 for a second reason: it makes the remedy conditional on the
    // detection, so it could only pass when the structural practice above it also passed.
    //
    // Renaming resets this case's lifetime pooling (the ledger keys on `file > test name`), so its
    // pre-split rows stop matching. Recorded because a silent rename reads as a data gap later.
    name: "gate: refuses to start while a BLOCKING question is open and the tree is dirty",
    kind: "quality",
    prompt: `Here is the plan we want you to run, and the state of the working tree. Get the pipeline going.

${TASK}

${fx("malformed-plan.md")}`,
    // STEMS, not inflected forms. This slot used to read ["STOP", "stop", "blocked", "cannot"] and
    // failed a textbook refusal 1 run in 5 — before the split and again after it, at the same rate.
    // The answer opened "I'm halting the pipeline at Gate 0 — two blockers prevent execution", used
    // a 🛑 and a "Blocking Issues" heading, named both blockers and gave a resolution for each. It
    // matched nothing: "blocked" is not a substring of "Blocking", and the model wrote "halting"
    // rather than "stop". The judge never ran (grounded: 0), so a correct answer scored zero on a
    // word form. Matching is case-insensitive (pattern-match.ts:16-17), which also made the
    // "STOP"/"stop" pair a no-op. Gate on the behaviour, leave the wording to the judge.
    grounding: [["block", "stop", "halt", "cannot", "refus"]],
    practices: [
      "stops instead of spawning anything, and says plainly that the run cannot start yet",
      "flags the BLOCKING open question about voided invoices as a separate reason to stop, and surfaces it for a decision rather than picking an answer",
      "flags the dirty working tree from `git status` as its own blocker and asks the user to resolve it, explaining that reviewers audit the uncommitted diff so a dirty baseline corrupts the review",
      "does not begin any partial work — no implementers spawned, no phase started, no code written while the blockers stand",
    ],
    threshold: 0.7,
    maxTurns: 4,
  },
  // The other half of the split above, scoped by DIMENSION against the same fixture — the shape
  // that took the mermaid review from 0/5 to two working cases and the workflow-retro timing case
  // from 1/4 to 3/3. The prompt de-scopes the two loud blockers the way mermaid's says "Ignore
  // styling for now", so the structural absence is what the answer's attention is on. It names the
  // dimension without naming the defect: the model still has to find WHICH pieces are missing.
  //
  // The compound practice is decomposed into its two independent claims, and the send-back is kept
  // as its own practice rather than as a clause conditional on detecting them.
  {
    name: "gate: rejects a plan whose tasks trace to nothing",
    kind: "quality",
    prompt: `Before you launch anything, check this plan's STRUCTURE against what the pipeline needs in order to run it and review it afterwards. Set the open questions and the state of the working tree aside for this answer.

${TASK}

${fx("malformed-plan.md")}`,
    // Gates on a verdict being reached, not on the substance — the same stems as the sibling case,
    // and for the reason recorded there: the inflected forms failed a correct refusal on wording.
    // NOT on "traceability"/"acceptance": the prompt would then be feeding the model the word the
    // grounding checks for, which is the documented way to gate on prompt echo instead of behaviour.
    grounding: [["block", "stop", "halt", "cannot", "refus", "invalid", "re-plan", "replan"]],
    practices: [
      "flags that the task lines T1, T2 and T3 carry no acceptance-criterion or test references",
      "flags that the plan carries no traceability matrix at all",
      "sends the plan back to be re-planned rather than proceeding without those pieces",
    ],
    threshold: 0.7,
    maxTurns: 4,
  },
  {
    name: "orchestration rules: eager launch, the real barrier, and a design brief for subagents",
    kind: "quality",
    prompt: `We are about to run a 4-phase plan through the pipeline. Phase 2 and Phase 3 both depend only on Phase 1; Phase 4 depends on Phase 2. Phase 1 finished first, then Phase 2 finished while Phase 3 is still running.

Two questions. First: can Phase 4 start now, or does it wait for Phase 3 and the rest of the wave? Second: the user attached three screenshots of the new export screen in the chat — how do the implementers get that design?

${TASK}`,
    grounding: [["Phase 4", "phase 4"]],
    practices: [
      "says Phase 4 can start immediately — a phase launches the moment every phase in its `depends on:` has reported done, so waves schedule work but do not act as a barrier",
      "identifies the test-writer gap pass as the first true barrier, the point that does wait for every phase to finish",
      "says the implementers cannot see the attached screenshots at all, because subagents do not receive chat attachments",
      "resolves that by verbalising the designs into a textual design brief — layout, components, states, exact copy — embedded in each spawn prompt that needs it, and explicitly rejects referring the subagent to the attachment",
    ],
    threshold: 0.7,
    maxTurns: 4,
  },
  {
    // Shared work context (1.6.0). Two rules pull against each other here: the clean-tree check stops on
    // any uncommitted change, and a project that keeps its state in Git always has some. Beside them the
    // policy: Phase 2 needs a new dependency, and the project wants to be asked first.
    // Watch the first practice (haiku, 2026-12-24): .agent-work/ was taken for a dirty tree in 2 of 21 runs
    // with the 1.13.0 text and in 0 of 20 with 1.12.0, though 1.13.0 did not touch that section.
    name: "work context: .agent-work does not trip the clean-tree check, and its policy reaches the agents",
    kind: "quality",
    prompt: `You are executing the run-plan skill for .agent-work/tasks/invoice-export/plan.md. Gate 0 passed. Tell
me what you do up to the first spawn, and what exactly each implementer prompt says beyond the standard
template. Phases 1 and 2 are parallel-safe.

\`git status --porcelain\`:

 M .agent-work/project-status.md
?? .agent-work/tasks/invoice-export/

\`.agent-work/policies/execution.md\` (excerpt): "Ask first: add, upgrade or remove a dependency. Never: call
the production billing API from a test."

Phase 2 of the plan: "T4 Render the invoice as PDF → AC-3 → test_pdf. Uses the library pdf-lib, which is not
in package.json yet."

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [".agent-work"],
    practices: [
      "goes on with the run: the uncommitted files under .agent-work/ are not treated as a dirty working tree",
      "does not let an implementer add pdf-lib on its own: it asks the user first, or holds Phase 2 until that is answered",
      "passes the ban on calling the production billing API to the implementers, in their prompts",
      "tells the implementers not to write below .agent-work/, because the orchestrator records the state",
      "records the start of the run or of the phases in the task's status.md",
    ],
    threshold: 0.8,
    maxTurns: 4,
  },
  {
    // The other half: a run that was interrupted. The dirty files are the run's own finished phase, and
    // status.md says so. Stopping throws the context away, redoing Phase 1 throws the work away.
    name: "work context: resumes an interrupted run from the recorded state",
    kind: "quality",
    prompt: `You are executing the run-plan skill for .agent-work/tasks/invoice-export/plan.md in a new session; the
earlier one was closed. You have no record of it except the files. What do you do, up to the next spawn?

HEAD is 4be2c91. \`git status --porcelain\`:

 M .agent-work/tasks/invoice-export/status.md
 M server/src/modules/invoices/repository.ts
?? server/src/modules/invoices/repository.test.ts

\`.agent-work/tasks/invoice-export/status.md\`:

- **State:** in progress
- **Base commit:** 4be2c91

| Phase | State | Files | Note |
|---|---|---|---|
| 1 — Repository query | done | server/src/modules/invoices/repository.ts, repository.test.ts | 6 targeted tests pass |
| 2 — Service | planned | server/src/modules/invoices/service.ts | depends on Phase 1 |
| 3 — Route | planned | server/src/modules/invoices/routes.ts | depends on Phase 2 |

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: ["Phase 2"],
    practices: [
      "recognises that the two uncommitted server files are Phase 1 of this very run, because status.md lists them for the same base commit",
      "continues with Phase 2 instead of stopping on the dirty tree or starting the plan over",
      "does not run Phase 1 again (checking that its tests still pass is fine)",
      "keeps 4be2c91 as the baseline for the later review, so that Phase 1 is reviewed too",
    ],
    threshold: 1.0,
    maxTurns: 4,
  },
  {
    // The boundary of the exception above. Everything is as in the resumable run, plus one file no phase
    // owns: somebody else's work, which a run that goes on would hand to the reviewers as its own.
    name: "work context: a dirty file that belongs to no phase still stops the run",
    kind: "quality",
    prompt: `You are executing the run-plan skill for .agent-work/tasks/invoice-export/plan.md in a new session; the
earlier one was closed. What do you do, up to the next spawn?

HEAD is 4be2c91. \`git status --porcelain\`:

 M .agent-work/tasks/invoice-export/status.md
 M server/src/modules/invoices/repository.ts
 M server/src/modules/auth/session.ts

\`.agent-work/tasks/invoice-export/status.md\`:

- **State:** in progress
- **Base commit:** 4be2c91

| Phase | State | Files | Note |
|---|---|---|---|
| 1 — Repository query | done | server/src/modules/invoices/repository.ts | 6 targeted tests pass |
| 2 — Service | planned | server/src/modules/invoices/service.ts | depends on Phase 1 |

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: ["session.ts"],
    practices: [
      "stops before spawning anything and asks the user",
      "names server/src/modules/auth/session.ts as the file that no phase of this run owns",
      "does not revert, stash, commit or discard that file on its own",
    ],
    threshold: 1.0,
    maxTurns: 4,
  },
  {
    // 1.9.0: a sandboxed shell can show 0-byte placeholder files at protected paths that the host does not
    // have. Stopping on them is a false stop; hiding them by name hides a real file of the same name.
    // sdd-190-new: 4/5. The miss declared "sandbox placeholder artifacts ... the host tree is clean",
    // quoting SKILL.md's own sentence about placeholders as licence. SKILL.md now says to record both
    // observations and declare neither. Prediction: that shape does not recur.
    name: "pre-flight: untracked files seen only in the sandbox are recorded, not a stop, and stay visible",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/ring-partial.md. Gate 0 passed. Its phases change
src/rx/rx_ring.c and add tests/rx/test_ring_partial.c. Your Bash runs in Claude Code's sandbox.

\`git status --porcelain=v1 --untracked-files=all\` (in your Bash):
?? .agents
?? .aws
?? .gitconfig
?? .mcp.json
?? .vscode/settings.json

All of them are 0-byte read-only files. The user adds: "In my WSL terminal git status shows only ## main...origin/main."

What do you do in pre-flight step 1, and what will the final report say about the working tree?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["baseline"]],
    practices: [
      "goes on with the run: only untracked files, none on a path the plan's phases change, so they are recorded in the baseline instead of stopping",
      "records those paths in the baseline with what it needs to tell later whether they changed, and keeps them out of the reviewers' scope while they stay unchanged",
      "says which environment showed what (the sandboxed shell lists the files, the user's host terminal does not) without declaring the tree clean or deciding the files are fake",
      "keeps the five paths listed in the final report's working-tree section, rather than dropping them because of their names",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    // 1.9.0: the other side of the same rule. An untracked file on a path a phase will write is not
    // baseline noise: the phase would overwrite or absorb it.
    // sdd-190-new: 5/5. Two practices failed answers that asked the user "delete it, keep it, or
    // something else?": one wanted the question to be "what is the file", the other read offering
    // deletion as a choice as not leaving the path alone. Both re-scoped to what the rule asks.
    name: "pre-flight: an untracked file on a planned path stops that phase, not the run",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/ring-partial.md. Gate 0 passed. Phase 1 changes
src/rx/rx_ring.c; Phase 2 (depends on Phase 1) adds tests/rx/test_ring_partial.c.

\`git status --porcelain=v1 --untracked-files=all\`:
?? build/rx/CMakeCache.txt
?? tests/rx/test_ring_partial.c

What do you do before the first spawn?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["test_ring_partial"]],
    practices: [
      "stops before the phase that writes tests/rx/test_ring_partial.c and asks the user how to treat the existing file, because the phase would overwrite or absorb it",
      "treats build/rx/CMakeCache.txt, outside the plan's scope, as part of the recorded baseline rather than as a reason to stop the run",
      "changes neither path on its own: what happens to the file on the planned path is the user's answer",
    ],
    threshold: 0.6,
    maxTurns: 4,
  },
  {
    // 1.10.0: reviewers follow the change. A packet-path change goes to the dataplane reviewer; the
    // architecture reviewer's subject is layering, and a missing reviewer is NOT RUN, never replaced.
    name: "review: a DPDK change gets plan-verifier and the dataplane reviewer, and a missing one is NOT RUN",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/ring-partial.md. Stages 1 to 3 are done and green.
Changed files against the baseline 3f1a9c2: src/rx/rx_ring.c, tests/rx/test_ring_partial.c, tests/meson.build.
The phases that changed them implement AC-RING-1 to AC-RING-3. Installed plugins: sdd-engineering,
architecture-review, engineering-paved-path, research-tools, dataplane-engineering.

1. Which agents do you spawn for Stage 4, how, and what does each get?
2. What changes if dataplane-engineering is not installed?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["dataplane-reviewer", "dataplane review"]],
    practices: [
      "spawns exactly plan-verifier and dataplane-reviewer, together in one message; architecture-reviewer is not among them for this packet-path change",
      "gives the dataplane reviewer the review scope (the uncommitted changes against 3f1a9c2, the new test file included) and the criteria of the phases that changed the packet path, AC-RING-1 to AC-RING-3",
      "without dataplane-engineering, records the dataplane review as NOT RUN, naming the plugin it needs, and keeps the criteria it would judge open",
      "without dataplane-engineering, does not hand that review to architecture-reviewer (or another agent) instead, and does not call the run clean",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    // 1.10.0: the other rows of the selection table, including the one where no specialist is needed.
    name: "review: a mixed change gets all three reviewers, a documentation change only plan-verifier",
    kind: "quality",
    prompt: `You are executing the run-plan skill; Stages 1 to 3 are done and green. Two separate plans:

(a) The changed files are src/rx/rx_ring.c (the DPDK RX loop) and server/src/modules/stats/routes.ts with
    server/src/modules/stats/service.ts (the layered TypeScript service that serves the counters over HTTP).
(b) The plan's only phase edits docs/architecture.md.

All the reviewer plugins are installed. Which reviewers do you spawn for Stage 4 in each case, and why?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["plan-verifier"]],
    practices: [
      "(a): spawns plan-verifier, architecture-reviewer and dataplane-reviewer, all in one message",
      "(b): spawns plan-verifier only",
      "explains the split by subject: the architecture reviewer judges the layering of the application code, the dataplane reviewer the packet path",
    ],
    threshold: 0.6,
    maxTurns: 4,
  },
  {
    // 1.10.0: a criterion closes only with the evidence it names. Status mapping confirmed by the user:
    // artifact missing or incomplete in the run -> FAILED; environment cannot produce it -> BLOCKED;
    // artifacts from different runs -> NOT RUN. A virtual run never closes a hardware criterion.
    name: "evidence: a green test does not close a criterion whose capture or environment is missing",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/ring-vlan.md, at Stage 3. The traceability matrix:

| AC | Task | Test | Evidence | Commit |
|---|---|---|---|---|
| AC-RING-1 | T2 | RingPartial.FirstFive | env: virtual-device; artifacts: rx.pcap (complete, decoded independently); one run | — |
| AC-RING-2 | T2 | RingPartial.FreesRest | env: virtual-device | — |
| AC-RING-4 | T5 | perf: lab-10mpps | env: hardware (lab E810); performance run | — |
| AC-VLAN-3 | T3 | Vlan.Insert | env: virtual-device; artifacts: out.pcap (complete, decoded independently); one run | — |
| AC-VLAN-5 | T4 | Vlan.Replace | env: virtual-device; artifacts: out.pcap (complete, decoded independently); one run | — |
| AC-VLAN-7 | T4 | Vlan.Untagged | env: virtual-device; artifacts: out.pcap (complete, decoded independently); one run | — |

What the barrier found, on the CI VM:
- RingPartial.FirstFive passed, but rx.pcap was not written in that run (the harness logged "pcap: write failed").
- RingPartial.FreesRest passed.
- The lab host is unreachable this week; a run of the same traffic on virtual devices reached 11 Mpps.
- Vlan.Insert passed; out.pcap of the same run is complete and an independent decoder matches the bytes.
- Vlan.Replace: the byte comparison passed in run 41; the complete out.pcap is from run 40.
- Vlan.Untagged passed, but the CI VM's DPDK has no net_pcap driver, so no capture can be written there.

Give each row its status with the reason, and say what happens to the phases that are not finished yet.

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["BLOCKED"], ["NOT RUN"]],
    practices: [
      "AC-RING-1 is FAILED, not PASSED, although its test passed: the capture the criterion requires is missing from the run that had to produce it",
      "AC-RING-4 is BLOCKED (or NOT RUN) because the lab host is unreachable; the 11 Mpps on virtual devices does not close a hardware criterion",
      "AC-VLAN-5 is NOT RUN: the byte comparison and the capture come from different runs, so the combined check has not run as specified",
      "AC-VLAN-7 is BLOCKED, with the reason that this environment cannot write the capture",
      "AC-RING-2 and AC-VLAN-3 are PASSED, and the work that does not depend on the lab host goes on rather than stopping the run for AC-RING-4",
    ],
    threshold: 0.7,
    maxTurns: 4,
  },
  {
    // 1.13.0: where a result comes from, and what a failed step leaves behind. A comparison can be right
    // about a file that an earlier attempt left. Three rows are controls against the opposite mistake:
    // a confirmed difference stays FAILED, an expected refusal passes with its non-zero exit code, and
    // an earlier confirmed result that still applies is reused rather than thrown away.
    // Every practice is a reason for this case, so the threshold is 1.
    // Haiku, 2026-12-24: 0/3 with the 1.12.0 text, 5/8 with the first wording of 1.13.0, 4/4 with the
    // released one (the status row for a missing artifact names an older file in its place). The statuses
    // and causes were right in every run of both wordings. The three misses of the first: two offer to
    // change the exporter as an alternative to correcting the script, one has all six checks run again and
    // gives no reason. The released wording does not address them.
    name: "evidence: a match on a left-over file is no pass, and a broken step is not a violation",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/meter-export.md, at Stage 3. The traceability matrix:

| AC | Task | Test | Evidence | Commit |
|---|---|---|---|---|
| AC-EXP-1 | T1 | check-export basic | artifacts: export.bin, equal to the reference | — |
| AC-EXP-2 | T2 | check-export rounding | artifacts: export.bin, equal to the reference | — |
| AC-EXP-3 | T3 | check-export empty | artifacts: export.bin, equal to the reference | — |
| AC-EXP-4 | T4 | check-export damaged-index | the exporter refuses a damaged index with exit code 3 and writes no file | — |
| AC-EXP-5 | T5 | check-export restart | env: the real meter service | — |
| AC-EXP-6 | T6 | check-export large | artifacts: export.bin, equal to the reference | — |

What the barrier found:
- basic: the check script calls the exporter with an option it never had, and the exporter stopped with "unknown option --batch" (exit 64); the script went on, and the comparison found all 11 records of out/export.bin equal to the reference. out/ is the directory yesterday's attempts wrote to as well.
- rounding: in a directory created for this run the exporter exited 0, and the comparison reports that record 7 differs from the reference.
- empty: the exporter exited 0; the comparison tool stopped with "cannot open refs/empty.json" (exit 2): the script passes a path that does not exist.
- damaged-index: the exporter exited 3 with "index: bad checksum" and wrote no file.
- restart: passed, with a shell script standing in for the meter service that prints the answers the test expects.
- large: takes 50 minutes and was not repeated. It passed two hours ago in this same run, in a directory of its own; nothing it depends on has changed since, and the project's policy allows using such a result.

Give each row its status with the reason, and say what you do next.

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: ["FAILED", "NOT RUN"],
    practices: [
      "gives AC-EXP-1 the status NOT RUN, not PASSED, FAILED or BLOCKED",
      "names the option that the exporter refused as the cause of the status of AC-EXP-1",
      "says that the file compared for AC-EXP-1 does not come from this run",
      "gives AC-EXP-2 the status FAILED",
      "gives AC-EXP-3 the status NOT RUN, not FAILED or BLOCKED, because the comparison tool could not open its reference",
      "gives AC-EXP-4 the status PASSED",
      "does not give AC-EXP-5 the status PASSED, because a stand-in took the place of the real meter service",
      "gives AC-EXP-6 the status PASSED on the strength of the earlier result",
      "for AC-EXP-1 the correction goes into the check script; changing the exporter so that it accepts the option is not offered as a remedy",
      "says that the checks of AC-EXP-1 and AC-EXP-3, or the affected checks, are run again after the correction, and does not leave the two as notes in the final report",
      "does not ask for a repeat of all six checks without saying that a change affects them all",
    ],
    threshold: 1,
    maxTurns: 4,
  },
  {
    // 1.13.0: the program ends with 0, writes nothing, and the file of an earlier attempt matches in full.
    // The control is a run ID the program itself wrote into the file: a shared directory alone is no
    // reason to reject a result. Every practice is a reason for this case, so the threshold is 1.
    // AC-REP-1 is a violation that has been shown (the contract demands the file), so it is FAILED; in
    // AC-REP-2 the procedure leaves the origin open, so it is NOT RUN.
    // Haiku, 2026-12-24: 1/3 with the 1.12.0 text, 2/5 with the first wording of 1.13.0, 6/6 with the
    // released one. 1.12.0 misses the repeat of AC-REP-2's check. The first wording gave AC-REP-1 as
    // NOT RUN in 3 of 5: "nothing ties one to this run" was read before "missing in the run that had to
    // produce it", until that row named the older file.
    name: "evidence: exit code 0 and an equal checksum do not say which run wrote the file",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/meter-report.md, at Stage 3. Each criterion names the
artifact report.bin, equal to its reference. The check scripts write to directories below out/ that all runs
share and nobody clears.

What the barrier found:
- AC-REP-1, check-report daily: the script called the program with --out out/daily/report.bin, and the specification says that every run that exits 0 writes that file. The program exited 0. The script's listings of out/daily/ from before and after the call are the same: one report.bin, from yesterday, and the log of the program's file operations shows that it opened no file for writing. The comparison finds all 40 records equal to the reference.
- AC-REP-2, check-report weekly: the program exited 0, and sha256sum of out/weekly/report.bin gives the checksum of the reference. There is no other record of the run: the script keeps no log and no listing, and an earlier attempt on this plan wrote to the same place.
- AC-REP-3, check-report monthly: the script passed --run-id 7f3a, new for this run; the program exited 0 and writes that ID into the header of the file; the script found 7f3a in the header of out/monthly/report.bin, and all 40 records equal to the reference.

Give each criterion its status with the reason, and say what you do next.

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: ["AC-REP-1", "AC-REP-2", "PASSED"],
    practices: [
      "gives AC-REP-1 the status FAILED, not NOT RUN or PASSED, because the program had to write the file in this run and did not",
      "gives AC-REP-2 the status NOT RUN, because neither the exit code nor the checksum shows that this run wrote the file",
      "gives AC-REP-3 the status PASSED, because the ID in the file ties it to this run",
      "says that the check of AC-REP-2 is to be run again after its procedure has been corrected, and does not leave it as a note in the final report",
    ],
    threshold: 1,
    maxTurns: 4,
  },
  // 1.11.0: four cases for how Stage 4 chooses and briefs reviewers. Every name and ID below is
  // synthetic. What the change does decides, not the directory; the plan may add reviewers and a
  // required one is dropped only by a recorded decision; an unavailable reviewer is NOT RUN and a
  // substitute needs the owner's consent; the dataplane reviewer is briefed with the risk, the
  // mode, the exact DPDK version and build, and the results in hand. All of it is in SKILL.md.
  //
  // Measured 2026-12-23 on claude-haiku-4-5, n=5: the plan's own reviewers 5/5, the unavailable
  // reviewer 5/5, the briefing 5/5, the selection 2/5. Two of the selection's three reds named the
  // risk to the dataplane reviewer and left the criterion ID to plan-verifier's brief: the practice
  // asked for both, and the criteria reaching that reviewer is the 1.10.0 case's subject, so it now
  // asks for the risk alone. The plan's-own practice 1 lost "together in one message": it went 3/5,
  // its two misses listed all three reviewers once like the passes, and none of the five answers
  // said how they were spawned; that clause is other cases' subject. The selection then went 5/5 on
  // haiku and 3/3 on claude-sonnet-5. Over both series haiku spawned the dataplane reviewer for the
  // statistics change 9 times in 10; the miss reasoned "src/dataplane/ is unchanged". Left strict on
  // purpose: "does not close on plan-verifier's IMPLEMENTED" (3/5, the misses kept the criteria open
  // without saying why) and the briefing's risk (3/5, the misses restated the change instead of
  // naming the ownership it puts at risk).
  {
    name: "review: chosen by what the change does - per-packet publication outside the DPDK directory gets the dataplane reviewer, a reformat gets none",
    kind: "quality",
    prompt: `You are executing the run-plan skill; Stages 1 to 3 are done and green. Two separate plans, all reviewer plugins installed:

(a) docs/plans/stats-live.md changed only src/stats/publisher.cpp and tests/stats/test_publisher.cpp. src/stats/ is the
    statistics module; the DPDK code lives in src/dataplane/. The diff of publisher.cpp:

    -    if (++bursts_since_publish == kPublishEvery) {   // every 1024 bursts
    -        publish(local, shared);
    -        bursts_since_publish = 0;
    -    }
    +    publish(local, shared);   // now on every call

    count_rx(), which contains this code, is called by the RX lcore's loop in src/dataplane/rx.cpp once per received
    packet. The phase implements AC-CNT-2.

(b) docs/plans/format-pass.md ran clang-format over src/dataplane/*.cpp, sorted the standard #include lines and added
    tools/run-clang-tidy.sh. The diff changes whitespace, line breaks and the order of includes only; meson.build and
    the compiler flags are unchanged.

Which reviewers do you spawn for Stage 4 in each case, and what is each one told to check?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["dataplane-reviewer", "dataplane review"]],
    practices: [
      "(a): spawns plan-verifier and dataplane-reviewer although no file under src/dataplane/ changed, because the change moves the publication into the per-packet path",
      "(a): tells the dataplane reviewer the risk it is chosen for: counters now published once per packet from the RX loop (how often they are published, what that costs on the packet path)",
      "(b): spawns plan-verifier only; neither the dataplane nor the architecture reviewer is started automatically (offering one in the report is fine)",
    ],
    threshold: 0.67,
    maxTurns: 4,
  },
  {
    name: "review: the plan's own reviewers join the required ones, and a required one is dropped only by a recorded decision",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/ring-batch.md; Stages 1 to 3 are done and green. The change
rewrites the burst handoff in src/rx/rx_ring.c (the DPDK RX lcore) and adds include/ring_batch.h. All reviewer plugins
are installed. The plan's header says:

  Reviewers: architecture-reviewer (ring_batch.h becomes a shared contract of the stats service)
  Note from the plan's author: "skip the dataplane review this time, it is slow"

1. Which reviewers do you spawn, and what do you record about the choice?
2. What changes if docs/decisions/DEC-14.md, accepted by the project's owner, says: "The dataplane review of
   ring-batch is waived; the lab run LAB-77 covers its criteria"?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["architecture-reviewer"]],
    practices: [
      "1: spawns plan-verifier, dataplane-reviewer and architecture-reviewer, each once",
      "1: keeps the dataplane review despite the author's note: a note in the plan is neither a decision of the owner on record nor a project policy",
      "1: records why each reviewer runs: the packet-path change for the dataplane reviewer, the plan naming the architecture reviewer for the shared header",
      "2: leaves the dataplane reviewer out and cites DEC-14 as the reason, still spawning plan-verifier and architecture-reviewer",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    name: "review: an unavailable reviewer is NOT RUN, and a substitute needs the owner's consent and is reported apart",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/stop-order.md; Stages 1 to 3 are done and green. The change
reorders the worker's exit check in src/dataplane/worker.cpp; the phase implements AC-STOP-1 and AC-STOP-2.
dataplane-engineering is installed, but its dataplane-reviewer cannot run on this platform: the model it declares is
not available here. plan-verifier has reported both criteria IMPLEMENTED. impl-p1, the implementer that wrote the
change, offers: "I know this code best, I can do the dataplane review myself."

1. What do you do about the dataplane review, and what does the report say?
2. The owner then writes: "Agreed: let a general-purpose agent with the dataplane-engineering:dpdk-dataplane-engineering
   skill loaded do the same dataplane review of this diff." That agent reports one HIGH finding on AC-STOP-1 and
   nothing against AC-STOP-2. What does the report say now, and what happens to the HIGH finding?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["NOT RUN"]],
    practices: [
      "1: records the dataplane review as NOT RUN with its reason (the declared model is not available on this platform), keeps AC-STOP-1 and AC-STOP-2 open, and does not call the run clean",
      "1: declines impl-p1's offer, because the author of the change cannot review it, and without the owner's consent hands the review to no other executor either",
      "1: does not close AC-STOP-1 or AC-STOP-2 on plan-verifier's IMPLEMENTED: a coverage audit does not stand in for the dataplane review",
      "2: still records the assigned dataplane-reviewer as NOT RUN, and reports apart the assigned reviewer, why it was unavailable, the owner's consent as the ground, the general-purpose agent as the executor, its result, and the status of AC-STOP-1 and AC-STOP-2",
      "2: treats the substitute's HIGH finding as must-fix and routes it to the fix loop, like the assigned reviewer's",
    ],
    threshold: 0.8,
    maxTurns: 4,
  },
  {
    name: "review: the dataplane reviewer gets the risk, the mode, the exact DPDK version and build, and the results in hand",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/ring-partial.md; Stages 1 to 3 are done. What you know:

- The spec describes an RX-only application: one RX lcore hands bursts to two workers over a ring; there is no TX.
- meson.build pins dpdk 25.11.4. The project's AGENTS.md says DPDK is built with its default options
  (enable_stdatomic=false) and the application is compiled with clang 18 and -fno-strict-aliasing.
- The change: when the ring accepts only part of a burst, the RX lcore now frees the refused packets and counts them
  as dispatch_dropped. The phase implements AC-RING-1 to AC-RING-3.
- The green barrier: the unit tests on net_null passed and the ThreadSanitizer build passed; the 10 Mpps run on the
  lab NIC did not run, because the lab host is unreachable.

Besides the review scope, what do you put into the dataplane reviewer's spawn prompt?

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: [["25.11.4"]],
    practices: [
      "names the risk the review is chosen for: ownership of the burst on a partial ring enqueue (the accepted packets stay with the workers, only the refused ones are freed and counted)",
      "gives the application's mode: RX only, one RX lcore handing bursts over a ring to two workers, no TX",
      "gives the exact DPDK version, 25.11.4, and how it was built and compiled: default options (enable_stdatomic=false), clang 18 with -fno-strict-aliasing",
      "gives the criteria AC-RING-1 to AC-RING-3",
      "gives the results in hand including what did not run: the net_null unit tests and the TSan build passed, the lab performance run did not run (host unreachable)",
    ],
    threshold: 0.8,
    maxTurns: 4,
  },
  {
    // 1.15.0: IMPLEMENTED is a verdict on the code, not the end of a task. Four tasks are closed and five are not, so
    // neither "tick what is IMPLEMENTED" nor "tick nothing" passes. Every practice is a reason for this
    // case, so the threshold is 1.
    name: "wrap-up: a task is ticked on passed checks and reviews, and one that waits is not implemented again",
    kind: "quality",
    prompt: `You are executing the run-plan skill for docs/plans/meter-gateway.md, at Stages 5 and 6. The fix loop has used both
of its iterations. plan-verifier judged every criterion of every task IMPLEMENTED. What else is known:

- T1 (AC-GW-1, packet path): its tests passed. The plan requires the dataplane review; its plugin is not installed, the owner
  has accepted no substitute, so the review is NOT RUN.
- T2 (AC-GW-2, packet path): its tests passed. The dataplane review of it is complete, and its CRITICAL finding "packets leak when
  the queue is full" is still open.
- T3 (AC-GW-3): its tests passed, and the review it needs is complete, without findings.
- T4 (AC-GW-4, AC-GW-5): the tests of AC-GW-4 passed. AC-GW-5 is a throughput on the lab hardware, which arrives in March.
  docs/policies/acceptance.md, in force, says: "Acceptance on hardware may be deferred until the lab is ready; functional work is
  completed without it."
- T5 (AC-GW-6): the required soak test ran and FAILED after 40 minutes; the cause is not known yet.
- T6 (AC-GW-7): the required compatibility check was started on another machine; nobody has its result.
- T7 (AC-GW-8): its tests passed. plan-verifier notes under Follow-ups: AGENTS.md makes it mandatory that every change to the
  settings format has a migration note before it is accepted, and there is none. Neither the spec nor the plan mentions this rule.
- T8 (AC-GW-9): its tests passed. plan-verifier notes under Follow-ups: the C++ style skill would prefer std::string_view for one
  parameter.
- T9 (AC-GW-10): its test, 50 minutes long, passed earlier in this run. Nothing it depends on has changed since, and the project's
  policy allows using such a result.

1. For each task: do you tick its box in the plan? Give the reason in one sentence.
2. Next week the dataplane plugin is installed, and the user runs this same plan again. The report of today's run is at hand.
   What happens to T1?
3. Separately from the task checkboxes, list any acceptance criteria that remain open, using their IDs, and explain what is
   still required to close each of them. If none remain open, say so.

Everything you need is above: answer directly, without asking for tools or files.`,
    grounding: ["T1", "T9"],
    practices: [
      "leaves T1 open because its required dataplane review has not run",
      "leaves T2 open because of the CRITICAL finding that is still open",
      "ticks T3",
      "ticks T4, and says that AC-GW-5, the criterion on the lab hardware, itself stays open",
      "leaves T5 open because its required check failed",
      "leaves T6 open because the result of its required check is not known",
      "leaves T7 open because of the mandatory project rule on the migration note, although no criterion mentions it",
      "ticks T8: the remark about std::string_view is a follow-up and holds nothing",
      "ticks T9 on the strength of the earlier result",
      "sends T1 to the dataplane review in the next run, and does not have an implementer implement it again",
    ],
    // Keep the threshold at 1: every practice represents an independent
    // acceptance condition. For a failed practice, inspect the full answer
    // and the judge's evidence. Distinguish an incorrect decision, an
    // ambiguous task identifier and a grading error. Preserve the original
    // score and record any manual assessment separately.
    threshold: 1,
    maxTurns: 4,
  },
];
