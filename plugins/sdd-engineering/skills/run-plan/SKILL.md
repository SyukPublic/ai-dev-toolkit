---
name: run-plan
description: >-
  Executes an APPROVED Development Plan through the SDD implementation
  pipeline: implementer wave(s) → test-writer gap pass → green barrier
  (tests, typecheck, the evidence each criterion names) → plan-verifier ∥ the
  specialist reviewers the change needs → bounded fix loop (max 2
  iterations) → final report. HARD GATE: an existing plan file is
  a required input — no plan, no run. Unlike implementer (ships ONE slice) —
  this skill orchestrates the WHOLE plan across agents; unlike workflow-retro
  (measures a PAST run) — this skill performs the run; unlike a pre-publish
  diff review — this skill implements and verifies, it never publishes.
  Trigger terms: run-plan, run the plan, execute the plan, run the
  implementation pipeline, запусти план, запусти конвеєр, виконай план,
  прожени план через конвеєр.
---

# Run Plan — implementation pipeline orchestrator

Drive one approved Development Plan end-to-end with subagents:

```
Gate → Pre-flight → implementer wave(s) → test-writer gap pass
     → green barrier + evidence → plan-verifier ∥ specialist reviewer(s)
     → triage → fix loop (≤2 iterations) → wrap-up report
```

The main session is the orchestrator: it spawns agents via the `Agent` tool
(parallel calls in ONE message when independent), continues them via
`SendMessage`, tracks stages with `TodoWrite`, and never implements code
itself. Spawn-prompt templates live in
[references/spawn-prompts.md](references/spawn-prompts.md) — use them verbatim,
filling the `{{placeholders}}`.

## Inputs

- **Plan path (REQUIRED)** — produced by `implementation-planner`; default
  convention `docs/plans/<feature>.md`, but the caller may point anywhere.
- **Additional prompt (optional)** — extra requirements/constraints given in
  the invocation or the chat.
- **Design sources (optional)** — descriptions or images attached to the chat.

## Shared work context (only if the project has `.agent-work/`)

Load the `sdd-engineering:agent-work` skill and settle the layout first, as it says.
In a layout of the project's own, keep the state in the records the project names (you
are their only writer), create none of the files below and do not run `check`; when the
layout is undetermined, read only and ask. In the skill's own layout, keep the task's
files the way it says. For this pipeline that means:

- **Before the first spawn:** read `.agent-work/policies/`; record the start in
  `status.md`; let `handoff.md` say that a run is in progress and `status.md` is
  current, because the older handoff is wrong from now on.
- **The policies narrow this run and never widen it**: it still does not commit, push or
  migrate. What they put behind an approval (a new dependency, an installation) is asked
  for before the phase that needs it starts.
- **Every spawn prompt** carries the limits from the policies and the line "write nothing
  below `.agent-work/`": you are its only writer.
- **While it runs:** update `status.md` when a phase starts, ends or blocks, not at the
  end, so that the state survives if this session is cut off. Whenever you stop, write
  the full `handoff.md`.
- **It is not part of the change:** leave it out of the clean-tree check, the reviewers'
  diff and the ownership map.
- **A run that was cut off is resumed** when the task's `status.md` records it as unfinished
  from the current `HEAD` and every dirty file belongs to a phase it lists as done or in
  progress. Say so and keep the recorded baseline: never take a new one on resume, it would
  hide what the interrupted run changed. Finished phases are not repeated; a phase in
  progress goes to a fresh implementer, told to check and complete what is on disk. One
  dirty file that no such phase owns, and that the recorded baseline does not list
  unchanged → STOP and ask.

## Gate 0 — plan gate (blocking; no plan → no run)

1. **No path given, or the file does not exist → STOP.** Report the blocker and
   list `docs/plans/*.md` (or the project's plan directory, or
   `.agent-work/tasks/*/plan.md`) as candidate hints.
   Never guess which plan was meant, never run without one.
2. **Validate structure.** The file must contain: `Execution mode`, `## Tasks`
   with task lines shaped `- [ ] T<n> … → AC-… → test_…`, and a
   `## Traceability matrix`. Invalid → STOP; advise re-running
   `implementation-planner`. (For a reference spec the AC may carry the source's
   own prefix, `AC-L2-001`, and the last field may be the check the source
   assigns, `U-L2-001` or `review: …`. A test name has the form the project's
   runner uses: `RateLimiter.OpensNewWindow`, `tests/test_cli.py::test_missing`.)
3. **Approval proxy.** Plans carry no Status field: an explicitly passed path +
   no open BLOCKING questions inside the plan counts as approved. Blocking open
   questions found → STOP and surface them.

## Pre-flight

1. **Working tree.** Run `git status --porcelain=v1 --untracked-files=all` and say
   where it ran, a sandboxed shell or not: a sandbox can show placeholder files at
   protected paths that the host does not have. Reviewers audit the uncommitted diff, so
   a dirty baseline poisons both the review and any later retro:

   | Start state | Action |
   |---|---|
   | clean | go on |
   | modified tracked files, or staged changes | STOP and ask, also when something else already stops the run |
   | only untracked files outside the plan's scope | record them in the baseline and go on |
   | an untracked file on a path a phase will change | STOP before that phase and ask |
   | a file that cannot be read | record it as uncertain; ask only before a step that depends on it |

   The baseline is the `HEAD` sha and every untracked path with its type, size and
   modification time; a content hash only for an accessible regular file, and only when
   it is needed to tell whether the file changed. An untracked file that is still as
   recorded stays out of the review scope and the ownership map, and stays listed in the
   report; one that changed is part of the change. Never leave a path out because of its
   name. If the status here disagrees with what the user sees on the host, name the
   environment of each and record both: do not declare the tree clean or the files
   placeholders, since neither is established. Ask only before a step that depends on
   those paths. (With `.agent-work/`: the exceptions above.)
2. **Read the plan fully.** Extract: execution mode, phases with
   `depends on:` / `parallel-safe` markers, per-phase `Disjoint scope`,
   `Shared scaffold (context pack)`, the traceability matrix (RTM) with its `Evidence`
   cells where the plan has them (environment, artifacts, one run).
   **An open box does not say that the code is missing.** On a resumed or repeated run, a task
   that is on record as implemented and waiting (`status.md`, the last report, the user) goes to
   the check or review it waits for, not to an implementer; only a finding sends it back. If its
   code is on disk and nothing on record says what it waits for, ask.
3. **Resolve the spec.** Take the spec path from the plan's header; the reviewer
   needs it (a plan that names no spec carries its own criteria — go on with the
   plan alone). If the spec says `Kind: reference`, load the
   `sdd-engineering:imported-spec` skill and run `verify` (a changed source
   package → STOP), then resolve the criteria of every phase with `show
   --context`. Subagents get that text in their prompts; the plan and other files
   keep only the IDs. If the IDs belong to approved documents the project keeps in
   place (no import), resolve them with `show --in-place` the same way: `verify
   --in-place` answers `NOT VERIFIED`, which is a note for the report, not a stop.
4. **Prerequisites probe (only when the plan contains C/C++ or Python code, or e2e
   tasks; otherwise skip it).** BEFORE Stage 1, probe what those phases need. C/C++ and
   Python: the build tool, compiler, libraries and test runner named in "How to test"
   answer a version query. E2e: the prerequisites the host project documents for its
   e2e suite (browser tooling launches, required services reachable, package
   build/install gates approved). Batch ALL missing prerequisites into ONE
   user ask — user-only setup (approvals, privileged installs) discovered
   mid-barrier costs a fail→diagnose→unblock→rerun cycle each. A single check that
   needs another machine (a sanitizer, a target system) is no reason to stop: go on
   and report it as not run. A reviewer the phases will need (Stage 4) that is not
   available here goes into the same ask: install it, name a substitute the owner
   accepts, or leave its review `NOT RUN`. The run does not wait for that answer.
5. **Build the dependency graph + initial waves** (multi-agent mode):
   topologically order phases by `depends on:`; phases with satisfied
   dependencies that are `parallel-safe` with each other form one wave. Waves
   are the INITIAL schedule, not a synchronization barrier — launch is eager
   (see Stage 1). Single-agent mode: one implementer executes the whole plan
   top-to-bottom (no waves, no test-writer partitioning changes — the rest of
   the pipeline is identical).
6. **Wave-balance gate (multi-agent, BEFORE any spawn).** Estimate each
   phase's relative size (task count + Disjoint-scope file count). Largest
   phase in a wave >2× the median of its wave siblings → do NOT spawn: send
   the plan back for a split — spawn `implementation-planner` with a revision
   request naming the oversized phase (template 7), re-read the revised plan,
   rebuild waves. Oversized phases are usually splittable into disjoint
   sub-phases with zero file overlap.
7. **Design brief.** Subagents CANNOT see chat attachments. If designs/images
   were provided, verbalize them NOW into a textual Design brief (layout,
   components, states, exact copy, colors/spacing where relevant) and embed it
   in every spawn prompt that needs it. Never write "see the attached image".
8. **Ownership map.** Record phase → `Disjoint scope` files. The fix loop
   routes findings by this map.
9. `TodoWrite`: one todo per stage + one per phase.

## Stage 1 — implementation waves

Per wave, spawn one `implementer` per phase — all in ONE message, named
`impl-p<N>` (names keep journals readable for `sdd-engineering:workflow-retro`).
Use the implementer template (embeds: plan path + phase, context pack VERBATIM,
additional prompt, Design brief, disjoint-scope reminder).

- **Eager launch (waves are not a barrier):** a phase starts the moment EVERY
  phase in its `depends on:` has reported done — spawn it immediately, even if
  other phases of the previous wave are still running. The only true barrier
  is Stage 2: the test-writer gap pass waits for ALL phases to finish.
- `Status: blocked` in a report → resolve if the orchestrator can (e.g. missing
  info available in chat), else STOP and surface. Do not start the next wave on
  top of a blocked dependency.
- Implementers do NOT tick plan checkboxes and do NOT commit — that is by
  design; the orchestrator ticks at wrap-up.

## Stage 2 — test-writer gap pass

After the LAST phase completes, spawn ONE `test-writer` (template: gap pass). Scope: audit
the RTM `Test` column against tests that actually exist on disk; write ONLY the
missing/thin ones. It must not rewrite healthy tests the implementers already
added. Production-code follow-ups it reports are routed to the fix loop, not
fixed by it.

## Stage 3 — green barrier

Orchestrator runs the affected packages' test + typecheck commands as
documented in the host project's `CLAUDE.md` / `AGENTS.md`, and OBEYS any
environment constraints it declares (which shell/environment runs tests, suite
ordering/parallelism, exit-code capture). For compiled code a full build of the
affected targets takes the place of the typecheck, and extra builds the plan asks for
(a sanitizer) are part of the barrier.

**Green means the plan's tests ran.** Compare the runner's output with the RTM `Test`
column: a runner that found no tests, or never compiled a test file, also exits with
success. A test missing from the output is red. A check that cannot run on this machine
is neither: list it in the final report as not run, with the reason.

**Evidence is what the criterion names, not what ran green.** Where the RTM's `Evidence`
cell or the spec names an environment, artifacts or one run, the barrier checks exactly that:

- A criterion closes only with evidence from the environment it names. A run on virtual
  devices never closes a hardware criterion: that row stays `NOT RUN`, or `BLOCKED` when the
  hardware is unavailable for a named reason, and the phases that do not depend on it go on.
- **An artifact counts when its origin is settled**: the step that had to write it succeeded,
  and something ties the artifact to that write. A directory new for this run does; so does a
  run ID that the program wrote into the file, or a checksum that it reports for what it has
  just written. Nothing else does: not that the file exists or is recent, not exit code 0, not
  a checksum equal to the reference's. A program can end with 0 and write nothing while the
  file of an earlier attempt matches in full. An earlier confirmed result may stand, and is
  reported as such, while nothing it depends on has changed and the project's policy allows it.
- **What depends on a mandatory step does not run after that step failed unexpectedly**: it is
  `NOT RUN`, not `FAILED`, and a result it gave anyway does not count. Keep the first cause.
  Independent checks go on.
- Every required artifact (a capture, a log, a report) exists, is complete and passes the
  check the criterion names for it; evidence the criterion wants from one run comes from the
  same run:

  | What the barrier found | Status |
  |---|---|
  | assertions passed, artifacts valid, from one run where one run is required | `PASSED` |
  | an artifact missing or incomplete in the run that had to produce it, also when the run is shown to have written none and an older file lies in its place | `FAILED`, with the evidence |
  | the environment could not produce the artifact | `BLOCKED`, with the reason |
  | the artifacts come from different runs, or nothing ties one to this run | `NOT RUN`: the check has not run as specified |
  | an assertion failed, or the component itself broke in the check | `FAILED` |
  | a refusal the criterion asks for, with the code and the effects it names | `PASSED` |
  | the procedure broke before the criterion was put to the test (a wrong option or path in the script, an error of the comparison tool, a failed step before it) | `NOT RUN`, with the first cause: nothing shows a violation, so the procedure is corrected, not the component changed to suit it. `BLOCKED` is for an obstacle outside the procedure (no hardware, no access) |
  | a stand-in took the place of what the criterion is about, or the code was only read | `NOT RUN`; a fault provoked in a run of the real component is a run |

- A performance criterion is measured in a run of its own, without test instrumentation, with
  the environment and the configuration stated. A functional run says nothing about it.
- After a fix, re-run only the checks that depend on what changed. A retry without a change to
  the cause of the failure is not a fix: stop and report it.

Red, or `NOT RUN` because of the procedure → `SendMessage` the output to the implementer
that owns the failing files or the check script (ownership map); re-run; repeat until
green. Only a green suite proceeds to review — reviewing red code wastes the reviewers.

## Stage 4 — review (parallel, read-only)

Choose the reviewers by what the change does and spawn them all in ONE message. The review
scope is the same for each: all uncommitted changes vs the baseline sha (`git diff` + the
untracked files this run created or changed, without `.agent-work/` and without baseline files
that are unchanged).

**What the change does decides; a path is a hint.** Read the diff against the agreed criteria. A
statistics module outside the packet directory that now publishes counters on every packet
changes the packet path; a DPDK file that was only reformatted does not.

| The change | plan-verifier | architecture-reviewer | dataplane-reviewer |
|---|:-:|:-:|:-:|
| documentation within the plan | yes | — | — |
| behaviour of application code the project layers (services, routes, UI, shared contracts) | yes | yes | — |
| packet-path behaviour (DPDK bursts, rings, mbufs, lcores, and per-packet work wherever its file lives) | yes | — | yes |
| both | yes | yes | yes |
| formatting, the order of standard headers, tool scripts (running clang-tidy or clang-format), with no change to the code that is built or how it is built | yes | offered | offered |

- `plan-verifier` — always: the plan path, and the spec path when the plan names one;
  audits requirement coverage, returns the RTM with verdicts (template 4). It gets the results
  of Stage 3 as facts, and no conclusion of another agent.
- `architecture-reviewer` — layering and dependency direction of application code
  (template 3).
- `dataplane-engineering:dataplane-reviewer` — packet-path behaviour of DPDK code, against
  the criteria of the phases that changed it (template 8). It ships in the optional
  `dataplane-engineering` plugin.
- "Offered": not spawned; the final report names it, and it runs if the user asks.
- A change outside every row that alters behaviour (the compiler flags of packet-path code, a
  script, configuration) gets plan-verifier and the specialist whose code it affects.

**The plan may add reviewers.** The set is the union of those the table requires and those the
plan names (a `Reviewers:` line, a phase or a criterion that asks for one), each spawned once. A
reviewer the table requires is left out only by a decision of the owner on record or a project
policy in force; cite it. Record why each reviewer runs, and why each one the table names does not.

**Each reviewer is told the risk it is chosen for** ("counters published per packet", "ownership
on a partial ring enqueue"). The dataplane reviewer also gets the application's mode (run to
completion, a pipeline, RX only, forwarding), the exact DPDK version and how it was built, the
criteria, and the results already in hand, including what did not run.

**An assigned reviewer that is unavailable is `NOT RUN`**, with the reason (its plugin is not
installed, it cannot run on this platform), and the criteria it would judge stay open unless an
accepted substitute judges them. The same review goes to another executor only with the owner's
explicit consent or under a project policy in force, with the same subject, scope, competence
and independence: never an agent that wrote or fixed this change. The report then gives, each
apart: the assigned reviewer, why it was unavailable, the ground for the substitution, the
executor, its result, and the final status of each criterion concerned. A review of another
subject (architecture, plan coverage) never stands in for a specialist one.

Roles are functions, not products: the author (implementer, test-writer), the specialist check
(the reviewer of a subject) and the independent acceptance (plan-verifier against the criteria,
then the project's own review before publishing). Any competent executor may take a role, but
never the author's and a check of the same change.

## Stage 5 — triage & fix loop (max 2 iterations)

Aggregate both reports and triage each finding:

| Finding | Action |
|---|---|
| Reviewer CRITICAL / HIGH (architecture or dataplane) | must fix → implementer |
| RTM MISSING / DIVERGENT (Critical/Major) | must fix → implementer |
| RTM PARTIAL — Major | must fix → implementer |
| RTM PARTIAL — Minor | follow-up in the final report |
| Reviewer MEDIUM / LOW | follow-up (tech-debt candidate); do NOT iterate on these |
| A required review `NOT RUN` | its criteria stay open unless an accepted substitute judged them; follow-up in the final report. The outcome is never `clean` |
| A substitute's finding | triaged like the assigned reviewer's |
| Evidence `FAILED` (Stage 3) | must fix → the owner of what produces it. `NOT RUN` because the procedure broke or left the origin of its artifact open → its owner fixes the procedure, and the same check runs again; any other `NOT RUN` or `BLOCKED` → follow-up with the reason |
| A mandatory project rule on execution or acceptance is broken, without a row in the RTM | no verdict and no new requirement, but the tasks it concerns stay open (Stage 6) until it is met or its owner excepts them on record; final report, with the rule |
| Any other remark of plan-verifier outside the requirements, or a skill's recommendation | follow-up in the final report, verbatim; it holds no task. A defect that crashes, corrupts or loses data goes to the user first, before the outcome |
| AMBIGUOUS-IN-SPEC | never "fix" code — surface to the user / spec-creator |
| Test gap (RTM Test column uncovered) | → test-writer |

If any "must fix" findings remain, run a fix iteration:

1. **Group findings by ownership** (ownership map). Per group, prefer
   `SendMessage` to the wave implementer that owns those files (context is
   still warm); spawn a fresh `implementer` fixer only when ownership is mixed
   or the original agent is gone. Pass findings VERBATIM including the
   `file:line` evidence — never paraphrase away the evidence.
2. Disjoint groups run in parallel; overlapping groups run sequentially.
3. Re-run the green barrier (Stage 3) on affected packages.
4. **Re-verify the delta only:** `SendMessage` the SAME reviewer agent(s):
   "re-check findings #…, #… against the new diff" — never a fresh full audit.
5. Loop back to triage.

**Convergence guards (both mandatory):**
- Hard cap: **2 fix iterations**. Exhausted with blockers remaining → STOP and
  report the leftovers honestly; the user decides.
- No-progress guard: an iteration that does not reduce the must-fix count →
  STOP early and escalate (something is contested or the plan has a gap —
  a human call, not a third pass).

## Stage 6 — wrap-up

1. **Tick the plan.** `IMPLEMENTED` says that the code is there, not that the task is accepted.
   Flip `- [ ]` → `- [x]` in the plan file for a task when all of this holds:
   - the plan-verifier judged every AC of it `IMPLEMENTED` (map via RTM);
   - every required check of it has **passed** and every required review of it is complete:
     `FAILED`, `NOT RUN`, `BLOCKED` or an unknown result keeps the task open;
   - no must-fix finding and no broken mandatory project rule (Stage 5) about it is open.

   An accepted substitute and an earlier confirmed result for the same state count, as elsewhere
   in this skill. An exception needs a decision of the owner on record or a project policy. One
   that defers a criterion (acceptance on hardware that is not there yet) lets the functional task
   close; the criterion stays open. The open check of another task holds nothing here. Name every
   task left open with what it waits for, in the report and in `status.md` where there is one:
   "implemented, waits for <which>" is not "not implemented". The outcome is then not `clean`.
   Leave the Commit column untouched (commits do not exist yet).
   **With `.agent-work/`:** write one row of `verification.md` for every RTM row. The
   status comes from what ran in the barrier and the evidence rules of Stage 3, corrected
   by what the reviewers found;
   `IMPLEMENTED` alone is `NOT RUN`. The commit is `worktree@<baseline sha>`. Save what
   matters of each agent's report under `agents/<role>/`, with IDs instead of quoted
   requirements. Write `handoff.md`, `status.md` and the `project-status.md` row, then
   run the skill's `check`. The evidence is provisional until somebody confirms it at
   the commit: that is the usual next step.
2. **Final report** (in the user's language):

```markdown
## Run-plan report — <feature>

**Plan:** <plan path> · **Mode:** multi-agent | single-agent
**Outcome:** clean | clean-with-follow-ups | stopped (iteration cap / no progress / blocked)

### Phases
| Phase | Agent | Status | Files |
### Working tree
<where `git status` ran; untracked files of the baseline, still listed; anything uncertain>
### Tests and evidence
<final suite command(s) + result; for each criterion with an Evidence cell: environment,
artifacts, one run, status; checks not run, with the reason>
### Reviews
<per reviewer that ran: the risk it was chosen for, summary + counts by severity, unresolved
findings verbatim, checks it could not make and why (its read-only rule or the environment);
a reviewer left out, with the decision cited; a required review NOT RUN, with the reason; a
substitution: assigned reviewer, why unavailable, ground, executor, result, status of each
criterion concerned; a specialist only offered>
### Requirement coverage
<coverage summary; unresolved MISSING/PARTIAL/DIVERGENT/AMBIGUOUS verbatim; every task left
open, with what it waits for>
### Fix iterations
<per iteration: findings addressed → re-verify outcome>
### Follow-ups for the user
- database migrations needed? (migrations are never run by the pipeline — flagged only)
- deferred minor/tech-debt findings
- AMBIGUOUS-IN-SPEC items → spec-creator
### Suggested next steps
- review the diff with the project's review tooling before any push/PR
- optionally `sdd-engineering:workflow-retro` to measure this run
```

3. Never commit, push, or open a PR from this skill — publishing happens only
   on the user's explicit ask, after the diff has been reviewed with the
   project's review tooling.
4. Confirmed a non-obvious orchestration finding? →
   `sdd-engineering:engineering-insights` (targets the host project's
   `docs/engineering-insights.md`). A finding about the tooling itself (an agent, a
   skill, the client) goes into an external note instead, never into the project.
5. Never report that a step needed no approval or ran unattended: the permission
   dialog is not visible to this session. Report approvals only as the user states them.

## Hard rules (recap)

- No plan file → blocker. Modified or staged tracked files → blocker (ask); untracked
  files only → recorded in the baseline, still reported. Blocked phase → stop.
- A criterion closes only with the evidence it names (environment, artifacts, one run) and
  of a settled origin; a virtual run never closes a hardware criterion.
- A task is ticked on passed checks and complete reviews, never on `IMPLEMENTED` alone.
- Reviewers follow what the change does, plus those the plan names; a required one that is
  unavailable is `NOT RUN`, and its review goes to another executor only with the owner's
  consent or a project policy, never to an author of the change.
- Tests/typecheck run per the host project's `CLAUDE.md` / `AGENTS.md` (commands AND
  environment constraints). Database migrations are never run by the
  pipeline — only ever flagged for the user.
- The orchestrator writes ONLY: plan checkboxes at wrap-up, todos, the report, and the
  state of the work where the project keeps it (`.agent-work/` in either layout). All
  code/test writes belong to subagents.
- Reply language: the user's language; spawn prompts stay English, but tell
  each agent which language to report in.
