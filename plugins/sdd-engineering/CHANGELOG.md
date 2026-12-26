# Changelog

## 1.15.0 - 2026-12-26

The audit of C++ and DPDK code, and the difference between "implemented" and "done".

- **`plan-verifier` names two more skills**, if their plugins are installed:
  `dataplane-engineering:dpdk-dataplane-engineering` and `cpp-engineering:cpp-style`, for a requirement whose
  verdict turns on what DPDK or the language guarantees. Code in C++ is not by itself a reason. It loads them
  after its checklist is finished, so a skill adds no row to the matrix; it takes no build, linter, scanner or
  review format from them, and leaves out their defaults, style and performance. Nothing is preloaded and no
  dependency is declared. `python-style` is not named.
- **A gap in behaviour is shown by an input or an interleaving** that the requirement covers. Other gaps keep
  their own evidence, and the five verdicts are the same.
- **Which document decides** is written down: the spec and what it refers to, then accepted decision records
  and the project's rules, then the plan, and a skill's defaults last. Two documents in force that contradict
  each other are `AMBIGUOUS-IN-SPEC`, not a gap in the code. A build or a run on another version or environment
  than the required one is no evidence.
- **The audit is no packet-path review.** Where requirements concern the packet path, the report names those
  that still need the specialist review, with the skill or without it.
- **"Ready" needs passed checks, and a known problem comes first.** The recommendation on the spec's status is
  "not ready" when an applicable criterion is not `IMPLEMENTED`, a required check is known to have failed, a
  blocking finding is open or a mandatory acceptance rule is broken. Only when a missing result is the sole
  obstacle is it "ready once ... has passed"; a result that the agent was not given is not called "not run".
  It is unconditional when every required check and review is known to have passed.
- **A serious defect seen on the way is always reported**, also one that belongs to another specification: one
  that can cause a crash, data corruption or data loss gets one line outside the matrix, with `file:line` and
  the consequence. The audit does not go looking for them.
- **`run-plan` ticks a task when it is done, not when it is `IMPLEMENTED`**: its required checks have passed, its
  required reviews are complete, and no must-fix finding and no broken mandatory project rule about it is open. A
  failed, missing or unknown result keeps it open, and the report says what it waits for. Exceptions on
  record, accepted substitutes, reused results and officially deferred hardware acceptance count as before.
- **An open box does not mean missing code.** On a resumed or repeated run, a task that waits for a check or a
  review goes to that check, not back to an implementer.
- **`plan-verifier` gets the results of the green barrier** as facts, and the target DPDK version, but no
  conclusion of another agent. Its remarks outside the requirements have a place in the triage: a broken
  mandatory project rule holds the tasks it concerns, everything else is a follow-up.
- The README and the dependency graph follow: two dotted edges from `plan-verifier`.

Checked on 2026-12-26 with synthetic projects only, whose targets are C++20, DPDK 25.11 and Python 3.12, `plan-verifier`
started by the CLI with its declared model and effort. One or two sessions per case, so they show that the mechanism
works, not how often:

| `plan-verifier` | 1.14.0 | 1.15.0 |
|---|---|---|
| The same eight planted faults, found with cause and evidence | 16 of 16 (twice each) | 8 of 8 (once each) |
| Two documents in force that contradict each other: `AMBIGUOUS-IN-SPEC` | 0 of 2, a gap in the code instead | 2 of 2 |
| Packet-path requirements: still need the specialist review | 0 of 7 | 6 of 6 |
| No unconditional "ready" while a review is open | 0 of 1 | 2 of 2 |

The order of the recommendations and the rule on serious defects came after that table. With them: the six older cases
of the agent, 6 of 6; three real sessions with `Bash` on Claude Code 2.1.358, in which it said "not ready" first and the
missing results beside it, started no build and no linter, and left the files of the project and the plugins unchanged.
In one of them it ran the script under audit, in memory and on Python 3.13.3, not on the project's target 3.12. That is
what these three did, not a guarantee that an audit has no side effects. A serious defect of a neighbouring feature, in
code it had read, was named in three of four cases, too few to compare.

The `run-plan` skill was evaluated on `claude-haiku-4-5` using
a synthetic nine-task scenario, without executing the full workflow.
The first three responses described hardware acceptance as deferred.
After the prompt explicitly requested outstanding acceptance criteria,
all three responses identified the hardware criterion as open.

One of the three revised runs passed all ten automated checks.
Manual review found one clear grading error and one response with
a conflicting task label, despite the intended decisions being
apparent from the associated criteria. The acceptance threshold
remains unchanged. All three existing regression cases passed.

These sessions are few and do not show that the agent finds more defects in general: the same planted faults were
found before and after. One case with two of them, `dispatch`, was also run without `dataplane-engineering`, and
both were found there too; the other cases were not run without it.

## 1.14.0 - 2026-12-24

Check procedures through `verification-engineering`, if it is installed: scripts, run-books and CI steps
that judge something else.

- **Four agents name `verification-engineering:check-procedures`**: `implementation-planner`,
  `implementer` and `test-writer` in their skill tables, `plan-verifier` in its list, for a task whose
  subject is an acceptance or check script, a run-book or a CI step that gives a verdict. One that is
  only in the project is not a reason, and ordinary tests in a framework are not such a procedure.
  Nothing is preloaded, no dependency is declared, and `run-plan`, `agent-work` and the statuses are
  unchanged.
- **The project comes first.** Its criteria, status names and exit codes outrank those of the skill. The
  agents' own rules on evidence (1.13.0) stay where they are and hold without the plugin.
- **The implementer** provokes the faults that a check has to notice only in a temporary directory, with
  the skill or without it.
- **The test-writer** looks for the skill in its working loop, not only in the table (see 1.7.0), when the
  code under test is a script, a run-book or a CI step that judges something else.
- **`plan-verifier`** follows such a procedure in the code with one input it has to reject. If it reports
  success there, the verdict is `DIVERGENT` or `PARTIAL` by the agent's general rules, and the triggering
  input is given alongside the evidence they require. The skill adds no requirements, and the agent's
  tools and powers are the same.
- The README and the dependency graph follow: four dotted edges to `check-procedures`.

Checked: claude plugin validate . --strict, eval tsc, skill-quality 19/0, site index, tag dry-run.

Twelve real sessions, 2026-12-24, one agent each on Claude Code 2.1.358 (a check of single agents, not a
run of `run-plan`), with the declared models, effort and preloaded skills, in a synthetic offline Python
project whose release check could print `PASS` for the file of an earlier run. One run per cell, so
they show that the mechanism works, not how often:

| Task | Plugin | Result in all four agents |
|---|---|---|
| about the release check | installed | skill loaded (Skill tool events) and applied, project's exit code 3 kept |
| about the release check | absent | one line, "not available", and the work went on |
| a new option, with the check script and its CI job in the project | installed | skill neither loaded nor mentioned |

With the skill and without it, all four agents found the same two planted faults: an old file that passes,
and a CI step that loses the exit code. These sessions do not show that the skill makes the work better.

After them two sentences were made more precise: the CI step in the working loop of `test-writer`, and the
evidence in `plan-verifier`, which was not run again. One more session, `test-writer` on the final text,
had a CI step as its only subject, in a project without a check script or a run-book. It loaded and applied
the skill: the tests take the commands from the workflow file, run them with the shell options GitHub uses,
and show that the step ends with `PASS` and 0 for an export that differs or was not made.

Evals: 14 existing cases of the four agents, once each on the declared models, effort and preloaded
skills: 14/14. Nothing was red, so the 1.13.0 text was not run for comparison.

## 1.13.0 - 2026-12-24

Where a result comes from, and what a failed step leaves behind. A comparison can be right about a file
that an earlier attempt left: the program refuses to start, the script goes on, and every record matches.

- **`run-plan`, Stage 3.** An artifact counts when its origin is settled: the step that had to write it
  succeeded, and a directory new for the run, or an equally unambiguous link such as a run ID that the
  program wrote into the file, ties the artifact to that write. Existence, a recent date, exit code 0 and
  a checksum equal to the reference's settle nothing: a program can end with 0 and write nothing while
  an older file matches in full. A mandatory artifact that the program had to write by its contract, and
  is shown not to have written, is `FAILED`, also when an older file lies in its place; an origin that the
  procedure leaves open is `NOT RUN`. Where the criterion expects no output file, as in a refusal, its
  absence is no violation. What depends on a mandatory step does not run after that step failed
  unexpectedly, and is `NOT RUN` with the first cause, not `FAILED`; independent checks go on. An
  earlier confirmed result may still stand, and is reported as such, while nothing it depends on has
  changed and the project's policy allows it. The status table gains four cases: a component that
  breaks in its own check (`FAILED`), a refusal the criterion asks for (`PASSED` when the exit code is
  the documented one and the effects are the expected ones), a procedure that broke before the
  criterion was put to the test (`NOT RUN`; `BLOCKED` stays for an obstacle outside the procedure), and
  a stand-in or a mere reading of the code (`NOT RUN`). A procedure that broke, or left the origin of
  its artifact open, is corrected by its owner and the check runs again, instead of ending as a
  follow-up; the component is not changed to suit it. The six statuses are unchanged.
- **`agent-work`.** The same cases in the list that leads from what ran to the status. The contract in
  `.agent-work/README.md` (new projects only: an existing file is never rewritten) says that a changed
  procedure puts its evidence out of date as changed code does, and that a simulation or a review does
  not stand for a run of the real thing.
- **`test-writer`.** Its rule for acceptance tests said to judge by the files a program leaves, "not by
  the exit code alone", and nothing about whose files they are. Now, for any language: assert the
  expected exit code first, compare only files of this run (a new directory, also where an existing
  helper hands out a shared one), assert the documented code of a refusal and what it must leave, and
  name in the report the tests that use a stand-in.
- **`implementation-planner`.** Every expected observation names its source, a command, a log line or an
  artifact, and one that has none today is planned or raised. A check of several steps gets files of its
  own per run, ends as an error after a failed step, and has one test of that path.

Checked: claude plugin validate . --strict, eval tsc, skill-quality 18/0, site index, `agent_work.py
--self-test`, tag dry-run.

Evals; a new case passes only with every one of its practices. `run-plan` (haiku) was measured on three
texts, because the first wording of 1.13.0 called a write that was shown to be missing `NOT RUN` in 3 of
5 runs; the released wording names that case in the status table:

| `run-plan` case | 1.12.0 | 1.13.0, first wording | 1.13.0, as released |
|---|---|---|---|
| a match on a left-over file | 0/3 | 5/8 | 4/4 |
| exit code 0 without a new file | 1/3 | 2/5 | 6/6 |

The misses of the left-over file under the first wording: two offer to change the component as an
alternative, one repeats every check without a reason. The correction does not address them, so 4/4 is no
proof that they are gone.

The others, 1.12.0 text against 1.13.0. `agent-work` (haiku): kinds of evidence 0/3 and 4/5.
`test-writer` (sonnet): 1/3 and 2/2. The case of `implementation-planner` (opus at xhigh, 2/2 and 2/2)
does not tell the texts apart; its rules are there because a wrong pass is expensive.

Older cases: one run each on haiku, and the reds repeated on both texts or on the model the agent
declares. No confirmed regressions were identified.

## 1.12.0 - 2026-12-24

Third-party dependencies and build environments through `build-engineering`, if it is installed, and
one rule for every optional skill.

- **Four agents name `build-engineering:build-dependencies`**: `implementation-planner`,
  `implementer`, `test-writer` and `plan-verifier`, in their skill tables, for a task that adds, pins,
  upgrades or audits a dependency, or changes a provisioning script, a lock file or an environment
  report. A `CMakeLists.txt`, `pyproject.toml`, lock file or `.venv` in the project is not by itself a
  reason. Nothing is preloaded, no dependency is declared, and `run-plan` is unchanged.
- **The planner** plans only the checks the change, its risks and the project's requirements call
  for, each with its task or its line in "How to test"; the skill's list is a list to choose from,
  never a set every plan must carry. A check that deletes or recreates an environment, or that needs
  an ordinary user, runs on a throwaway copy, and the plan says where.
- **The implementer** runs the checks of the skill's "Before you say it is done" that its change
  touches, runs a script that creates, reuses or deletes an environment only on a throwaway copy, takes
  its evidence from the code as it now is, and does not repeat a check whose inputs have not changed
  since it passed.
- **The test-writer** keeps tests that create, clear or delete an environment, or take a permission
  away, inside a temporary directory they create, never touches the project's own or the user's
  environments, caches or configuration, and does not count a permission test that ran as root as
  passed. Its working loop looks for the skill when the code under test sets up an environment or
  checks a dependency.
- **`plan-verifier`** uses the skill to judge whether the code does what the approved plan asks and
  whether the evidence is enough (a matching hash proves the archive, not that the build used it). It
  adds no requirements: a check the plan does not ask for is at most a note. It does not repeat a
  check whose result for the current code is already in the evidence.
- **One rule for every "if it is installed" row** (C/C++, Python, DPDK, dependencies), written out in
  each of the four agents: a skill whose subject the task does not touch is neither loaded nor
  mentioned; one that applies and is available is loaded and applied; one that applies but is missing
  costs one line in the report, "not available", never "not installed", and the work goes on; a skill
  or check that the project's policy makes mandatory and that cannot be done blocks only the work
  that depends on it, and a check that did not run is never passed.
- The README and the dependency graph follow: four dotted edges to `build-dependencies`.

Checked: claude plugin validate . --strict, eval tsc, skill-quality 18/0, site index, tag dry-run
(sdd-engineering--v1.12.0 only).

Twelve real sessions, 2026-12-24, one agent each through `claude -p --agent` (a check of single
agents, not a run of `run-plan`), on the declared models and effort, in a synthetic offline Python
project with every optional plugin installed and `build-engineering` only where the skill was to be
available. Relevant task with the skill: all four agents loaded it (Skill tool events) and read one or
two of its references; the planner kept only the checks the change needed. Unrelated task: no agent
loaded or mentioned it or another optional skill. Relevant task without it: the skill was absent from
the session, and each report gave one line, "not available". No session changed the project's
environment.

Evals: the four agent suites on claude-haiku-4-5, 1 run: 17/21. The four red cases (three C++ cases
never run on haiku before, and one at 14/15 there) passed on the declared models, opus with xhigh or
high effort, 1 run each.

## 1.11.0 - 2026-12-23

Reviewers chosen by what a change does, added by the plan, and replaced only with the owner's consent.

- **What the change does decides; a path is a hint.** `run-plan`'s Stage 4 reads the diff against the
  criteria. Counters that a statistics module now publishes on every packet go to `dataplane-reviewer`
  although no DPDK file changed; a change to the compiler flags of packet-path code goes there too.
  Formatting, the order of standard headers and tool scripts that change neither the code that is
  built nor how it is built get `plan-verifier` only, and the report offers the specialist.
- **The plan may add reviewers.** The set is the union of those the change requires and those the plan
  names (a `Reviewers:` line, a phase or a criterion), each spawned once. A required reviewer is left
  out only by a decision of the owner on record or a project policy in force, cited in the report, and
  the reason for every choice and every exclusion is recorded. `implementation-planner` is unchanged.
- **Each reviewer is told the risk it is chosen for.** Template 8 also gives the dataplane reviewer the
  application's mode, the exact DPDK version and how it was built, the criteria and the results in
  hand, including what did not run, with "not stated" where nothing states them.
- **An unavailable reviewer is always `NOT RUN`**, which replaces 1.10.0's "nothing replaces it". The
  same review goes to another executor only with the owner's explicit consent or under a project
  policy, with the same subject, scope, competence and independence, and never to an agent that wrote
  or fixed the change. The report gives apart the assigned reviewer, why it was unavailable, the
  ground, the executor, its result and the status of each criterion concerned; a review of another
  subject never stands in for a specialist one. A substitute's findings are triaged like the assigned
  reviewer's, and the run is still not `clean`. Pre-flight asks about a reviewer that will be missing
  together with the other prerequisites, without waiting for the answer.
- **Roles are functions, not products:** the author, the specialist check and the independent
  acceptance. Any competent executor may take a role, never the author's and a check of the same
  change.
- The final report's Reviews section, `workflow-retro`'s routing findings, the README and the
  dependency graph follow.

Checked: claude plugin validate . --strict, eval tsc, skill-quality, site index, tag dry-run
(sdd-engineering--v1.11.0 only).

Evals, 2026-12-23, four new content cases of `run-plan` on claude-haiku-4-5, 5 runs each: the plan's
own reviewers and a required one dropped only by a recorded decision 5/5; an unavailable reviewer,
the author's offer to review its own change and a substitute with the owner's consent 5/5; the
dataplane reviewer's briefing 5/5; the choice by what the change does 2/5, then 5/5 (claude-sonnet-5
3/3) after a practice that also asked for the criterion ID in that reviewer's brief was narrowed to
the risk. Over both series haiku sent the per-packet statistics change to the dataplane reviewer 9
times in 10. The other twelve content cases of `run-plan`, haiku, one run each: 12/12.

## 1.10.0 - 2026-12-22

Evidence that matches the criterion, and reviewers that match the change.

- **A criterion closes only with the evidence it names.** The plan's traceability matrix may carry an
  `Evidence` column: the environment that closes a criterion (virtual devices, hardware, a performance
  run), the artifacts it needs with the check that validates them, and whether they must come from one
  run. `implementation-planner` fills it from the spec or the project's rules, never by invention.
  `run-plan`'s green barrier checks it: a virtual run never closes a hardware criterion; an artifact
  missing or incomplete in the run that had to produce it is `FAILED`, one the environment could not
  produce is `BLOCKED`, and artifacts from different runs leave the combined check `NOT RUN`. Missing
  hardware leaves only its own rows open, and independent phases go on. A performance criterion is
  measured in a run of its own without test instrumentation. After a fix only the dependent checks run
  again, and a retry without a change to the cause stops. `agent-work` records rows by the same rules.
- **Reviewers follow the change.** Stage 4 spawns `plan-verifier` always, `architecture-reviewer` for
  layered application code, and the new `dataplane-engineering:dataplane-reviewer` for DPDK
  packet-path code, several at once for a mixed change and only `plan-verifier` for documentation. A
  reviewer the change needs that is not installed is reported as `NOT RUN`, its criteria stay open,
  and nothing replaces it; such a run is never reported as clean. Triage, re-review, the final report
  (now "Tests and evidence" and "Reviews") and `workflow-retro` follow the same choice. The dataplane
  plugin stays optional and undeclared.
- Checked: four new eval cases on claude-haiku-4-5, 5 runs each, all 5/5: a DPDK change gets
  `plan-verifier` and `dataplane-reviewer` and a missing reviewer stays `NOT RUN`; a mixed change gets
  all three reviewers and a documentation change `plan-verifier` only; and two cases of evidence, in
  `run-plan` and in `agent-work`, where a green test with a missing capture is `FAILED`, a virtual run
  leaves the hardware row open, artifacts of two runs are `NOT RUN` and a capture the environment
  cannot write is `BLOCKED`.

## 1.9.0 - 2026-12-22

Working in a project that already has its approved specification and its own work context, and
reporting what the agents cannot see.

- **A `.agent-work/` of the project's own is left alone.** The layout of this plugin is recognised
  by `project-context.md` and `project-status.md` at the top; a new project may have no task yet.
  What the project's `AGENTS.md` or `CLAUDE.md` says comes first. In another layout the agents keep
  the state in the records the project has and create none of this plugin's files; when the layout
  cannot be told (one of the two files only, or an empty directory) they read, create nothing and
  ask. `agent_work.py` does the same: `init`, `task` and `check` do nothing outside this layout
  (exit 3), and `init --complete` adds missing files only after the user has confirmed the layout.
  Continuing a task and setting up are separate actions, and each task has one writer of its state.
- **Approved documents are read where they are.** `spec_package.py show`, `list`, `outline` and
  `verify` take `--in-place DOCS_DIR`: the index is built in memory and nothing is copied or
  written. `verify --in-place` answers `NOT VERIFIED` (exit 4), never passed or failed, and shows
  the directory's last commit and uncommitted changes. `index` and `coverage` stay with an import.
  An ID defined twice (two texts, or two rows of the same table) is reported as `AMBIGUOUS`, by
  `show` and by `index`; a traceability matrix next to the register does not count. `spec-importer`
  stops and asks before it copies a source that already lies in the repository. The staged-package
  mode is unchanged.
- **`run-plan` no longer stops on untracked files alone.** Pre-flight separates modified and staged
  files (stop, as before) from untracked ones: outside the plan's scope they are recorded in the
  baseline (path, type, size, time; a hash only when needed) and the run goes on; one on a path a
  phase will change stops that phase. Unchanged baseline files stay out of the review and stay
  listed in the report's new "Working tree" section. The run names where `git status` ran, since a
  sandbox can show placeholder files at protected paths that the host does not have, and no path
  is ever left out because of its name. A resumed run keeps the baseline it recorded.
- **Approvals are reported, never inferred.** A session cannot see the permission dialog, so no
  report says that a step needed no approval. `workflow-retro` keeps three attributes apart: the
  result of an operation, how permission was given (`USER`, `AUTOMATIC`, `UNKNOWN`) and the source
  of that. `USER` comes from the owner's word; the journals' undocumented `permissionDecision` is
  shown raw (`retro_metrics.py` now reports it per operation, with a `--self-test`), and
  `source: "config"` alone proves nothing. `UNKNOWN` never counts as autonomous.
- **A finding about the tooling becomes an external note.** `engineering-insights` returns it as a
  standalone note (context and versions, impact, workaround, a criterion for a fix, assumptions
  marked) in the chat, or at a path the user names; it never goes into the project's repository,
  and publishing it is the owner's decision. `run-plan` and `workflow-retro` route such findings
  there.
- Checked: the three scripts' self-tests (`spec_package.py` 56 checks, `agent_work.py` 47,
  `retro_metrics.py` 6). Seven new eval cases, first on claude-haiku-4-5 (5 runs each): the
  in-place documents, the untracked file on a planned path and the external note end at 5/5, the
  sandbox case at 4/5. Four practices that failed correct answers were re-worded, and `run-plan`
  now says to record both observations of the working tree and declare neither, after a run read
  its sentence about placeholders as licence to call the tree clean. On haiku the agents still
  wrote this plugin's files into a project's own layout in 3 of 5 runs and took an undetermined
  layout for this one in up to 3 of 5; on claude-sonnet-5 both cases, and the sandbox case, are
  3/3. The six changed suites were run once on haiku; each red there matches its earlier rate, and
  the five that touch changed text pass on the model they are calibrated on (claude-sonnet-5 2/2
  each; `spec-importer` 1/1 on claude-opus-5).

## 1.8.0 - 2026-12-18

- **The planner, the implementer and the test-writer use a general Python style skill if it is
  installed:** `python-engineering:python-style` from the new `python-engineering` plugin. It is not a
  declared dependency, and the agents go on without it. Your project's coding rules come before it.
- `test-writer` names the skill in its working loop next to the C++ one, so it is loaded for a Python
  test too, however small.
- Checked in real sessions on a small Python 3.12 project, one session per agent. With the plugin the
  planner, the implementer and the test-writer each loaded the skill; the implementer's code met its
  acceptance criteria and passed `mypy --strict` and `ruff check`. Without the plugin the implementer and
  the test-writer said the skill was missing and worked as before.
- The Python eval cases stay green: test-writer 3/3 (`claude-sonnet-5`), implementation-planner 1/1
  (`claude-opus-5`, xhigh).

## 1.7.0 - 2026-12-17

- **The planner, the implementer and the test-writer use a general C++ style skill if it is installed:**
  `cpp-engineering:cpp-style` from the new `cpp-engineering` plugin. It is not a declared dependency, and
  the agents go on without it. Your project's coding rules come before it, and for DPDK code the agents
  still load `dataplane-engineering:dpdk-dataplane-engineering`.
- `test-writer` names the skill in its working loop, not only in the table of skills. With the table
  alone it loaded the skill in 0 of 3 real C++ sessions, with the explicit step in 3 of 3.
- Checked in real sessions on a small C++20 project. With the plugin the planner and the implementer
  loaded the skill too (one session each); without it the implementer and the test-writer worked as
  before. The implementer's code compiled with GCC 14 and Clang 18 and passed a check of its acceptance
  criteria. The existing C++ eval cases of the three agents stay green.

## 1.6.0 - 2026-12-17

- **New skill `agent-work`: a shared work context in `.agent-work/`, tracked by Git and readable without
  this plugin.** Until now the state of a run lived in the session: close it, and nobody could say what
  had been finished, decided or checked. A project can now keep it in files: project context and status,
  execution and publishing policies, and for every task the plan, status, decisions, verification,
  handoff, and reviewed reports of single agents under `agents/<role>/`.

  It is optional. Nothing creates the directory unasked, and without it everything works as before.

- **Six statuses for a check: `PASSED`, `FAILED`, `BLOCKED`, `NOT RUN`, `WAIVED`, `N/A`.** A check that did
  not run is never `PASSED`, and neither is a requirement met with an exception. `WAIVED` needs a recorded
  decision of the person who may approve it.

- **Evidence belongs to a commit.** `run-plan` works on uncommitted code, so its results are recorded as
  provisional. "Confirm the evidence at this commit" repeats the checks there. Later code makes the
  evidence out of date again.

- `scripts/agent_work.py` (Python 3.10+, standard library and Git) creates the files from templates,
  create-only, and checks what is easy to get wrong: a status without evidence, an unknown commit, code
  changed after the evidence, a waiver nobody approved, a criterion without a row, copied requirement
  text, and files that do not belong in Git. `--accept` asks whether every applicable `MUST` has passed at a
  commit. It needs the full history: in CI, check out with `fetch-depth: 0`.

- `run-plan`, where the project has `.agent-work/`: reads the policies before it starts and passes their
  limits to the agents, records each phase as it happens, resumes a run that was cut off instead of
  stopping on its own uncommitted files, and leaves a handoff. The policies can only narrow what it does.

- `implementation-planner` writes the plan into the task's directory there, and names the rule itself
  instead of only the skill that contains it, because other tools read the plan too. The Commit column
  no longer claims that implementers fill it in: they never commit.

- `implementer` treats a step the execution policy puts behind an approval as a blocker.

- Measured end to end on a synthetic C++/Python project, one session per step, none with the memory of the
  one before: setup; plan; `run-plan`, **killed after its first phases**; resumed to the end, twice from the
  same state; the owner's decision, the commit, and the evidence confirmed at it. Then two sessions
  **without this plugin**, on a large and a small Claude model, took the task over from the files alone.
  Both named the right next step, noticed that a later commit had made the evidence out of date, and
  refused to write `PASSED` for the check that never ran. Not measured: a tool from another vendor.

- Measured by evals on `claude-sonnet-5`:
  - `run-plan` with `.agent-work/`: policies and uncommitted context, 0 of 2 runs before, 11 of 11 after;
    resuming, 2 of 3 and 11 of 11; a dirty file of somebody else still stops the run, 11 of 11.
  - `agent-work`: recording a finished run 5/5, no `PASSED` under pressure 5/5 (0/2 each without the skill);
    taking a task over 5/5 (2/2 without it); a requirement met with an exception 6/6 (4/6 without its
    rule). An ID sometimes still carries a number of its requirement, such as "1,000 per day".
  - `claude-haiku-4-5` is too small for this. It keeps unrun checks honest (3/3), but records a requirement
    met with an exception as `PASSED` (0/3), and as the `run-plan` orchestrator it does not pass the
    policies on (0/3). Run the pipeline on a stronger model.
  - The existing cases of `run-plan`, `implementation-planner`, `implementer` and `plan-verifier` score as
    before.

## 1.5.0 - 2026-12-17

- **C/C++ and Python, not only TypeScript.** The agents already wrote good C++ and Python when asked.
  What failed was everything around the code, because the rules were written for a runner that finds
  test files by itself:

  - `test-writer` had no C/C++ or Python path among the files it may write. It left a new GoogleTest
    file out of `tests/CMakeLists.txt`, so the file was never compiled, and CTest reported success
    without it. It may now write in the project's C/C++ test tree and to pytest files, and registers
    its tests in the build file **inside the test tree**. The root build file, presets and
    `pyproject.toml` stay off limits. It does not force a seam into production code
    (`#define private public`, including a `.cpp`); a missing seam is a follow-up for `implementer`.
  - `implementer` built in the directory the project documents, also when another implementer was
    building there at the same moment, and edited a shared `CMakeLists.txt` outside its slice. It now
    builds in a directory of its own and reports a missing registration instead of making the edit.
  - `implementation-planner` settles what only compiled code has: who edits the shared build files, which
    phases cannot run in parallel because they compile into one target, where each phase builds, and
    which checks need another build or another machine. Test names take the runner's form
    (`RateLimiter.OpensNewWindow`, `tests/test_cli.py::test_missing`).
  - `run-plan` checks the toolchain of a C/C++ or Python plan before the first implementer starts,
    compares the runner's output with the plan's test column, and lists a check this machine cannot run
    as not run. It used to take the exit code for an answer, and both `ctest` and a GoogleTest binary exit
    with 0 when they ran no test.

- The agents load `dataplane-engineering:dpdk-dataplane-engineering` for DPDK code if that plugin is
  installed, and go on without it otherwise. It is not a declared dependency.

- Build and test commands are read from `AGENTS.md` as well as `CLAUDE.md`.

- The preloaded TypeScript skill and onion layering are marked as not applying to C/C++ and Python.
  They are still loaded: an agent's `skills:` list cannot depend on the project's language.

- Not included: a general C++ or Python coding skill. Coding rules come from the host project.

- Measured on real builds (CMake, Ninja, Clang, GoogleTest, pytest; a synthetic project):
  - `test-writer`, same task before and after: the new C++ test file was left unregistered before; after,
    it is registered, `src/` is untouched, and a build from scratch runs all 22 tests.
  - A full `run-plan` execution of a **reference spec**, which 1.4.0 had not measured: plan, three
    implementers, gap pass, barrier, both reviews. 7 C++ and 13 Python tests pass. Four faults put into the
    production code afterwards were all caught by the tests. The sanitizer build exists only on Linux, so
    its criterion was reported as not run and its task left open.
  - `implementer` on DPDK code loads the DPDK skill when it is installed and says so when it is not.

- Measured by evals, before → after:
  - `implementer`, C++ case, `claude-opus-5` at high effort: 1/3 → 3/3 runs, practices 9/15 → 15/15.
  - `implementation-planner`, C++ case, `claude-opus-5` at xhigh: 2/2 → 2/2 runs, practices 15/16 → 16/16.
  - `test-writer` on `claude-sonnet-5`: the C++ and Python cases pass before and after. A session that cannot
    write files does not show the registration gap; the real build above does.
  - `implementation-planner` plans from a reference spec on its declared model, 3/3 runs (21/21 practices),
    once the spec's `Decisions` settle what the source leaves open. With gaps left it asks first, as intended.
  - The existing cases of `test-writer` and `implementer` pass, 3/3 each. `run-plan` on sonnet at n=8:
    delegation 3/8 and wave balance 5/8, the same before and after.

## 1.4.0 - 2026-12-17

- **New agent `spec-importer`: a specification that already exists is imported, not written again.**
  Until now the pipeline had one way in: `spec-creator` writes the spec. Given an approved
  specification from somewhere else, it would rewrite it in its own format: new AC numbers, EARS
  wording, English. That leaves two versions of every approved requirement and breaks the source's
  IDs. `spec-importer` copies the package byte for byte into `docs/specs/sources/<source-id>/`,
  verifies its checksums, indexes its requirement IDs, proposes slices, and stops for approval.

  **The division follows the source's own roadmap** (milestones, phases, implementation gates, in a
  section, a table or an ordinary requirement) and keeps its order. Every assignment says where it
  comes from: `roadmap` (the source makes it), `derived` (the source names the stage, the agent
  placed the requirement) or `proposed` (the source has no roadmap, the division is the agent's).
  A stage may be subdivided, never reordered or merged without the user's decision.

  After approval it writes one thin **reference spec** per slice (`Kind: reference` in the header):
  scope, IDs, levels and checks, no requirement wording. A source without acceptance criteria of its
  own is divided the same way and handed to `spec-creator`, slice by slice.

- **New skill `imported-spec`** with `scripts/spec_package.py` (Python 3.10+, standard library only).
  It holds what must not depend on a model's care: create-only staging with SHA-256 comparison,
  checksum manifests, an index of ID positions, `show --context` (a criterion with its parent and
  the records that clarify it), and `coverage`, which fails when a criterion is closed by no slice
  or by two, or when a reference spec repeats the source's wording. `stage` refuses the whole import
  while one secret-shaped file, script, archive, very large file, linked directory or failing
  checksum is undecided. `stage` and `index` write only inside the source directory.

- `implementation-planner`, `implementer`, `test-writer`, `plan-verifier` and `run-plan` read
  reference specs: they resolve IDs through `imported-spec`, keep the source's IDs verbatim, and
  respect levels and conditions. A criterion the source verifies by review or measurement no longer
  has to be given a test.

- `run-plan` passes the spec's path to `plan-verifier`, for every spec. It used to pass the plan
  alone, so coverage was audited against the plan's wording of a requirement instead of the
  requirement.

- `plan-verifier` states that `IMPLEMENTED` is not "passed": a criterion that needs a run nobody has
  done says so in its Note.

- `spec-creator` accepts an imported source as its input. Each AC then names the requirement it comes
  from, and no requirement of the slice is dropped silently. It stops when the source already has
  final criteria.

- Backward compatible: specs and plans without `Kind: reference` are handled as before, and nothing
  about the spec or plan format changed for them.

- Measured. `spec-importer` on `claude-opus-5` at high effort, five cases at n=3: 15/15, practices
  85/87. The new reference-spec cases of `implementation-planner` and `plan-verifier` pass on
  `claude-sonnet-5` at n=1 (7/7 and 6/6 practices), and so do their existing cases. `imported-spec`
  keeps requirement wording out of files on sonnet (2/2) but not reliably on haiku (1/4) when the
  user asks for the full text outright. `run-plan`'s wave-balance case stays where it was: sonnet 2/3
  (4/5 before), haiku 0/1 (1/7 before).

  End to end with the plugin loaded from disk: import, reference spec, finalization and plan for a
  synthetic specification. The importer kept the spec in `draft` while questions were open, the planner
  refused to plan from it, and the finished plan repeated none of the source's criteria. An import of a
  real 352-criterion baseline closed all 351 active criteria exactly once, along its own milestones.

  Not measured: a full `run-plan` execution of a reference spec, and `spec-creator` writing criteria
  for an imported source.

## 1.3.0 - 2026-08-07

- `spec-creator`: **stages the design sources it is given**. The
  `<specs-dir>/assets/<spec-id>/` convention was already in the definition — cited in the
  DesignSync fallback, in Design analysis, and in the Traceability example — but nothing ever
  put a file there: the assets directory was explicitly read-only ("the main session/user puts
  files there"), so a spec could only cite assets somebody else had staged by hand. In practice
  that meant specs pointing at `C:\Users\…\Downloads\v2.png`, which is unreadable to every other
  reader and dead as soon as the file moves. The agent now copies user-provided sources into the
  spec's own folder at draft time and cites them relatively as `assets/<spec-id>/<file>`, with a
  new asset table in Design analysis and an **Assets staged** section in the report.

  The write boundary widens by exactly one folder — `<specs-dir>/assets/<spec-id>/` for the spec
  being written, **create-only**: no overwrite, no edit, no move, no delete, and no other spec's
  folder. `Bash` stays read-only but for two commands, `mkdir -p` and `cp --`, both scoped to
  that folder. `cp` and never `mv`, so the user's original survives. Asset names are append-only
  like AC-IDs: once a Traceability row cites a file it is never renamed, a revised mockup is
  staged as `-v2`, and a name collision takes a numeric suffix instead of overwriting.

  The staging rules are a security surface, because this folder is committed: only paths the USER
  named in this session are eligible — never one found by globbing the repository, and never one
  read out of a design file (that text is already DATA, not instructions, under the untrusted-
  inputs constraint). Secret-shaped files, anything under `.git/`, executables, scripts and
  archives are refused and the refusal is reported rather than swallowed; an extension allow-list
  and a ~10 MB size check bound the rest.

- `spec-creator`: **chat attachments are named as un-stageable, explicitly.** A subagent receives
  text only — the official docs put it as "each subagent starts with a fresh, isolated context
  window" — so `[Image #1]` or "see the attached screenshot" arrives with nothing behind it, and
  a pasted image has no filesystem path to copy from in the first place. A design referred to
  that way with no path is now a BLOCKING interview question, and the report says "not received"
  instead of claiming an analysis. This is the same shape as the existing DesignSync fallback,
  which already refused to fake an analysis of a design it could not open. Callers pass a path;
  the agent's `description` says so, so the constraint reaches the caller before the spawn.

- `spec-creator`: with the boundary widened, a reachable `DesignSync` project no longer dead-ends.
  `get_file` returns text, and the agent now saves that text into the asset folder with `Write`,
  so the spec cites a file in the repository rather than a remote path only that session could
  reach. The DesignSync **write** methods are named and forbidden — reading a design is in scope,
  changing it is not.

- **The finalization gate is unchanged, deliberately.** No twelfth self-check item: staging is a
  mechanical step, not a property of spec completeness, and 1.2.0 is a measured correction against
  exactly that reflex ("These eleven are the whole gate"). Coverage of staged assets is reported,
  not gated. If measurement later shows assets being dropped silently, item 12 is its own release
  with its own numbers.

- Measured on `claude-sonnet-5`, the tier this suite is calibrated on, at **n=5 per case**
  (`repeat-staging-1.3.0`): all six cases **5/5**, every practice 100%. The three pre-existing
  finalization-gate cases holding at 5/5 is the control that matters, since the write boundary and
  the Bash rule both moved underneath them; the out-of-checklist case still grounds against the
  repository while doing it (15 ± 8 turns).

  Two of the new cases first measured 4/5 and 2/5, and both were CASE defects, corrected before the
  re-measure rather than papered over. They shared one root cause worth naming: the practices were
  phrased in the indicative ("still **stages**", "**copies** rather than moves") while the prompt
  forbids touching any file, so runs that correctly reported intent — "would stage: `<dest>` ←
  `<src>`", "pending — not yet performed" — were scored on the hedge instead of the substance. The
  `cp`-not-`mv` practice was dropped outright: the report format never asks the agent to narrate
  that rule, and the agent tier strips `Bash`, so this suite structurally cannot observe it.
  Re-measured after rewording: **5/5 and 5/5**, all practices 100%.

- Backward compatible: additive instruction changes only — no self-check item added, removed or
  reworded, no AC-numbering change, and the spec's section list is unchanged (the asset table
  lives inside the existing Design analysis section, and is omitted when nothing was provided).
  A spec run with no user-provided files behaves exactly as before.

## 1.2.0 - 2026-08-06

- `spec-creator`: the final self-check's eleven items are now stated to be the **whole** finalization
  gate, and a finding outside them explicitly does **not** block. Grounding a spec against the codebase
  can surface real mismatches — a dependency the spec assumes but the code does not have, a shape it
  calls "existing" that is not there, a name that does not resolve. Those are now reported under the
  report's existing **Inline proposals (non-blocking)** section, with what was checked and what was
  found, while `Status` stays decided by the eleven items alone. Both failure directions are named: do
  not drop such a finding silently, and do not promote it to a twelfth blocker.

  The release also names the ways a blocker gets re-introduced under another label, because that is
  what actually happened in measurement: "I need you to confirm this before I set `approved`", a
  "blocking question" that is not an interview-mode clarification, and a `Status: blocked` whose stated
  reason is a grounding mismatch are all the twelfth gate item by another name. Severity does not
  convert a note into a gate — state the severity, recommend the fix, set the Status the eleven items
  dictate. The rationale is in the prompt: `implementation-planner` runs its own input gate and its own
  grounding pass downstream, so a reported mismatch does not go unnoticed for not having been blocked on.

  Why: 1.1.0 made "any failing item is a HARD blocker" explicit over an enumerated list, and the
  enumeration then quietly narrowed the instruction in the other direction — it said what blocks but
  never what to do with a finding outside it. Measured on `claude-sonnet-5`, a spec that passes all
  eleven items while being factually wrong about the code was blocked anyway in 1 run of 5, once with
  the run labelling its own finding "outside the numbered checklist, found via codebase inspection".
  After this change that case measures **5/5 on `claude-sonnet-5` and 5/5 on `claude-opus-5`**, the
  model the agent declares, with grounding genuinely performed in both (19–25 turns on opus, 11 files
  read) rather than skipped.

  **The hard gate is unchanged, and that was the control.** A spec with an uncovered mandatory
  requirement still refuses `approved` at 5/5, and the no-false-positive case still declines to invent
  a coverage gap at 5/5, both re-measured after this change. What is new is only the treatment of
  findings the eleven items never covered.

- Backward compatible: additive instruction changes only — no self-check item added, removed or
  reworded, no severity change, and no change to the report format (the non-blocking section it uses
  already existed). A spec whose grounding surfaces nothing finalizes exactly as before.

## 1.1.0 - 2026-07-17

- `spec-creator`: finalization now hard-gates on requirement→AC coverage — a spec cannot reach `Status: approved` while any mandatory requirement (an in-scope user story or a stated must-have in Goals) lacks an acceptance criterion. New final self-check item 11; an uncovered requirement is resolved by adding the missing AC (next free append-only ID) or a `[NEEDS CLARIFICATION]`, and the spec stays `draft`.
- `spec-creator`: any failing final self-check item is now an explicit hard blocker for finalization — the report's Status stays `draft`, and prior user approval satisfies only the explicit-confirmation requirement (it does not override a failing check).
- Backward compatible: additive instruction changes only — no AC renumbering, no format changes; specs with full requirement coverage finalize exactly as before.

## 1.0.0 - 2026-07-17

- Initial release.
- Agents: `spec-creator`, `implementation-planner`, `implementer`, `test-writer`, `plan-verifier`.
- Skills: `run-plan` (pipeline orchestrator), `workflow-retro` (post-run metrics + insights), `engineering-insights` (durable project knowledge log), `mermaid-diagram` (diagram authoring support).
- Declares dependencies on `engineering-paved-path`, `research-tools`, and `architecture-review` (`^1.0.0` each); Claude Code resolves and installs them automatically.
