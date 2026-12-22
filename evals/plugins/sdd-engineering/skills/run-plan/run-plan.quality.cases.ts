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
];
