# sdd-engineering

Spec-driven development (SDD) workflow for Claude Code: spec → plan → implement → verify → retro. The plugin ships the workflow agents and the orchestration/retro skills; stack-specific engineering skills and the read-only review/research agents come from its dependency plugins.

## The SDD pipeline

```mermaid
flowchart LR
    X[external specification] --> S[spec-importer]
    S -->|reference spec per slice| B
    S -.->|source without acceptance criteria| A
    A[spec-creator] -->|docs/specs/SPEC-*.md| B[implementation-planner]
    B -->|docs/plans/*.md| C[run-plan orchestration]
    subgraph C_[run-plan]
        C --> D[implementer waves]
        D --> E[test-writer gap pass]
        E --> F[green barrier: tests + typecheck]
        F --> G[plan-verifier ∥ reviewers the change needs]
        G --> H[triage + bounded fix loop]
    end
    H --> I[final report]
    I -.-> J[workflow-retro]
```

1. **`spec-creator`** turns a feature request into a reviewable spec (default convention: `docs/specs/SPEC-<feature>.md`). **If a specification already exists** — another system produced it, or it was handed over for execution — start with **`spec-importer`** instead: see [Starting from an existing specification](#starting-from-an-existing-specification).
2. **`implementation-planner`** turns an approved spec into a phased Development Plan with a traceability matrix (default convention: `docs/plans/<feature>.md`).
3. **`run-plan`** (skill) executes an approved plan end-to-end: parallel `implementer` waves per phase → one `test-writer` gap pass → a green barrier (tests + typecheck must pass, and each criterion gets the evidence it names) → parallel read-only review by `plan-verifier` and the specialists the change needs (`architecture-reviewer` for layered application code, `dataplane-reviewer` for changes to packet-path behaviour, plus any the plan names) → a bounded fix loop (max 2 iterations) → a final report. It never commits, pushes, or opens PRs.
4. **`workflow-retro`** (skill) measures how the run actually went — true token/tool/duration/parallelism metrics from session journals — and turns findings into concrete optimization actions.

## Quick start — one feature end to end

With this plugin and its three dependencies installed:

1. **Spec.** Ask for a spec; answer the interview questions (or front-load the decisions to skip the round-trip):

   > Create a spec for CSV export of the orders table. Decisions: async export with email link, max 100k rows, admin-only.

   `spec-creator` writes `docs/specs/SPEC-<date>-csv-export.md` and stops while open questions remain — a final spec has zero.

   Design sources go in **by path**: `spec-creator` copies every file you name into the spec's own folder, `docs/specs/assets/<spec-id>/`, and cites it from there, so the spec stays readable after the original moves. It cannot see images pasted or dropped into the chat — a subagent receives text only — so give it a path for anything that must land in the repository, and verbalize the rest.

2. **Plan.** Point the planner at the approved spec and state the execution mode up front:

   > Plan the feature from docs/specs/SPEC-2026-07-17-csv-export.md, multi-agent execution.

   `implementation-planner` writes `docs/plans/csv-export.md` — phased, with disjoint scopes and a traceability matrix.

3. **Run.** Start with no uncommitted changes to tracked files (the skill stops on them; untracked files outside the plan are recorded and listed in the report instead), then:

   ```
   /sdd-engineering:run-plan docs/plans/csv-export.md
   ```

   The orchestrator spawns implementer waves, the test gap pass, the green barrier, the parallel review, and the bounded fix loop, then reports. It never commits — review the diff and commit/PR yourself.

4. **Retro (optional).** After the run, in the same project:

   ```
   /sdd-engineering:workflow-retro
   ```

   You get real token/duration/parallelism metrics per agent plus concrete optimization actions; confirmed non-obvious findings go to `docs/engineering-insights.md` via `engineering-insights`.

Steps 1–2 are also useful standalone: a spec for alignment, a plan for a human implementer. And `run-plan` accepts any plan file that matches its structure gate, wherever it lives.

## Starting from an existing specification

An approved specification should be executed, not written again. `spec-importer` brings it in unchanged and gives the pipeline short specs that cite it.

1. **Import.** Give the path of the package, a file or a directory:

   > Import the specification in ../handover/payments-baseline-v2 and propose how to divide it.

   The agent copies it byte for byte into `docs/specs/sources/<source-id>/package/`, checks its checksums, indexes its requirement IDs, and proposes slices. The division follows the source's **own roadmap** — milestones, phases, implementation gates — and keeps its order. Where the roadmap leaves requirements unassigned, the agent places them by content and marks them as inferred. Only a source without a roadmap gets a division of the agent's own. Then it stops.

2. **Approve** the division, or change it, and ask for the next slice:

   > The division is approved. Write the spec for slice M2.

   You get a **reference spec**: scope, requirement IDs, levels and checks, but no requirement wording. That stays in the package, so there is never a second version to keep in step.

3. **Plan and run** as usual. The planner, `run-plan` and `plan-verifier` resolve the IDs to the source text through the `imported-spec` skill.

Good to know:

- Every criterion of the source is closed by exactly one slice. A script checks this, so none is lost between milestones.
- A source with requirements but no acceptance criteria is divided the same way; `spec-creator` then writes the criteria slice by slice and cites the source.
- The package is meant to be committed. Make sure its text may live in your repository. Files that look like secrets are refused, and scripts, archives and very large files need your decision.
- Markdown and text are indexed. PDF and Word files are kept but not parsed: provide an export if normative text lives only there.
- **Already keep the approved specification in your repository** (say `docs/specification/v1.0/`)? Then nothing needs importing: the readers resolve its IDs where it is (`--in-place`), and nothing is copied or written. The limit: without an import there is nothing to compare with, so whether the documents are still the approved version is answered `NOT VERIFIED`, with what Git knows; your tag or commit of the approved version settles it. `spec-importer` stops and asks before it copies a source that is already in the repository.
- An ID defined twice in the source (two texts, or two rows of one table) is reported as ambiguous, and the agents ask instead of choosing.

## Languages

The pipeline is the same for every language. What differs is how much the agents bring along:

| Code | Coding guidance | Tests |
|---|---|---|
| TypeScript (React, Next.js, Fastify, Node) | skills of `engineering-paved-path` | Vitest, React Testing Library, the project's e2e suite |
| C/C++ | your project's rules, then the [`cpp-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/cpp-engineering) plugin for C++ style and [`dataplane-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/dataplane-engineering) for DPDK code, both optional and **installed separately** | the project's framework, usually GoogleTest through CTest |
| Python | your project's rules, then the [`python-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/python-engineering) plugin for Python style, optional and **installed separately** | pytest |

For C/C++ the pipeline also handles what only compiled code has:

- **Registration.** A test file that no `CMakeLists.txt` lists is never compiled, and CTest still reports success. `test-writer` registers its files in the test tree's build file, the planner gives the registration to a task, and `run-plan` checks that the plan's tests appear in the output.
- **Parallel work.** Implementers that run at the same time build in separate directories, and phases that compile into one target do not run in parallel.
- **Evidence beyond a passing test.** A criterion can name the environment that closes it (virtual devices, hardware, a performance run), the artifacts it needs (a capture and how it is checked) and whether they must come from one run. A virtual run never closes a hardware criterion; a capture that is missing or incomplete fails the check even when the bytes compared equal; the missing hardware leaves only its own rows open.
- **Review of packet-path code.** With [`dataplane-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/dataplane-engineering) installed, `run-plan` asks its `dataplane-reviewer` to review changes to packet-path behaviour instead of the architecture reviewer, whose subject is layering. What the change does decides, not where the file lives: counters published on every packet from a statistics module count, a reformatted DPDK file does not. A plan can name more reviewers; one the change requires is left out only by the owner's recorded decision. Without the plugin that review is reported as not run, and another executor takes it over only with the owner's consent or a project policy, never an author of the change.
- **Checks this machine cannot run**, such as a sanitizer build that exists only on Linux, are reported as not run. They are never counted as passed.

Put the configure, build and test commands into your project's `CLAUDE.md` or `AGENTS.md`: the agents take them from there. Write your coding rules down there too: `python-engineering` and `cpp-engineering` only fill the gaps your own rules leave.

**Results you can trust, in any language.** A result counts when it is known which run produced it and every step it needed succeeded. A file left by an earlier attempt is not evidence, whatever it compares equal to; `run-plan` and `agent-work` record such a check as not run, with the first cause, and not as failed. The planner names a source for every observation a check expects, `test-writer` gives each run a directory of its own, and a stand-in, a simulation or a review is never recorded as a run of the real thing. Earlier confirmed results are still used where nothing they depend on has changed and your project's policy allows it.

**Dependencies and build environments.** With [`build-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/build-engineering) installed, the planner, the implementer, the test-writer and `plan-verifier` use it when a task adds, pins or upgrades a third-party dependency, or changes a provisioning script, a lock file or an environment report. A `CMakeLists.txt` or `pyproject.toml` in your project is not by itself a reason. The planner takes only the checks the change calls for, a script that creates or deletes an environment is run and tested on a throwaway copy, never on yours, and `plan-verifier` judges the evidence against the approved plan without adding requirements.

**Scripts and run-books that check something.** With [`verification-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/verification-engineering) installed, the same four agents use it when a task is about an acceptance or check script, a run-book or a CI step that gives a verdict. One that is only in your project is not a reason. Your criteria, status names and exit codes come first, and the rules on evidence above hold without the plugin. `plan-verifier` follows such a procedure with one input it has to reject: if it reports success there, the requirement is not met.

**The audit of C++ and DPDK code.** `plan-verifier` uses [`dataplane-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/dataplane-engineering) and [`cpp-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/cpp-engineering), if they are installed, for requirements whose verdict turns on what DPDK or the language guarantees. It does so after it has listed the requirements, so a skill adds none. Its audit is no packet-path review: it says so and names the requirements that still need one. When two documents in force contradict each other, it reports the contradiction and does not choose. A defect it comes across that can crash the program, or corrupt or lose data, gets one line in the report, also when it belongs to another specification; it does not look for them.

**`IMPLEMENTED` is not "done".** `plan-verifier` says whether the implementation is there. `run-plan` ticks a task only when its required checks have passed and its required reviews are complete, with no blocking finding and no broken mandatory project rule left. A failed, missing or unknown result keeps the task open, and the report says what it waits for; on the next run it goes to that check, not back to an implementer. Exceptions on record, accepted substitutes and reused results count as before. A task can be done while its hardware acceptance is officially deferred; the hardware criterion stays open.

**When an optional skill is missing**, the agent that needed it says so in one line ("not available") and goes on with your rules; a skill that does not apply to the task is not mentioned at all. A skill or check that your project's policy makes mandatory blocks only the work that depends on it.

## Shared work context: `.agent-work/`

Optional. By default the state of a run lives in the session, and it is gone when the session is. If several people or several AI tools work on a project, ask for a shared work context:

> Set up .agent-work for this project.

```
.agent-work/
├── README.md               the rules, for any tool or person
├── project-context.md      purpose, scope, which documents decide
├── project-status.md       one row per task
├── policies/               what may be run, and what may be published
└── tasks/<task-id>/
    ├── plan.md  status.md  decisions.md  verification.md  handoff.md
    └── agents/<role>/      reviewed reports of single agents
```

Once it exists, the pipeline uses it on its own: the planner writes the plan there, and `run-plan` reads the policies, records every phase as it happens, and leaves a handoff. If a session breaks off, start `run-plan` with the same plan again: it continues with the first unfinished phase.

**Already have a `.agent-work/` of your own?** The layout above is recognised by `project-context.md` and `project-status.md` at its top. A directory in another layout is yours: what your `AGENTS.md` or `CLAUDE.md` says about it comes first, the agents keep the state in the records it already has, and they create none of the files above. When the layout cannot be told (one of the two files only, or an empty directory) they read, create nothing and ask.

What to expect:

- **A check has one of six statuses**: `PASSED`, `FAILED`, `BLOCKED`, `NOT RUN`, `WAIVED`, `N/A`. A check that did not run is never `PASSED`, and `WAIVED` needs a recorded decision of the person who may approve it.
- **Evidence belongs to a commit.** `run-plan` works on uncommitted code, so its results are provisional. After you have committed, ask: *"Confirm the evidence for the task at this commit."* Later code changes make it out of date again.
- **Requirements are cited, not copied.** The files carry IDs such as `SPEC-2026-04-02-quota/AC-3`.
- **The policies are yours.** They can restrict what the pipeline does. They cannot allow what it never does: commit, push, migrate.
- A bundled script checks all this. It needs Python 3.10+ and the full Git history (in CI: `fetch-depth: 0`).

The directory is meant to be committed. In a public repository it is public.

## Components

### Agents (6)

| Agent | Role |
|---|---|
| `spec-importer` | Imports an existing external specification unchanged, divides it into slices along its roadmap, and writes reference specs that cite its requirement IDs |
| `spec-creator` | Produces the feature spec from a request; stages user-provided design sources into `<specs-dir>/assets/<spec-id>/`; preloads `sdd-engineering:mermaid-diagram` for diagrams |
| `implementation-planner` | Produces the phased Development Plan + traceability matrix from a spec |
| `implementer` | Implements one plan phase (code + targeted tests) inside its disjoint scope |
| `test-writer` | Post-implementation gap pass: writes only the missing/thin tests from the traceability matrix (TypeScript, C/C++, Python) |
| `plan-verifier` | Read-only audit of the implementation against the plan; returns the RTM with verdicts |

### Skills (6)

| Skill | Purpose |
|---|---|
| `run-plan` | Orchestrates the whole pipeline over one approved plan (hard gate: plan file required) |
| `workflow-retro` | Post-run retrospective: journal-based metrics, insights, trend ledger |
| `imported-spec` | Resolves requirement IDs of an imported specification to their source text; verifies the package and the coverage of its slices |
| `agent-work` | Keeps the shared work context in `.agent-work/`: project context, policies, and per task status, decisions, verification at a commit, and handoff |
| `engineering-insights` | Captures durable, non-obvious engineering knowledge into the host project's insights file |
| `mermaid-diagram` | Mermaid diagram authoring guide + templates (supporting skill) |

## Dependencies

Claude Code resolves the `dependencies` field in `plugin.json` and installs all three for you, listing what it added at the end of the install output. One command is enough:

```
/plugin install sdd-engineering@ai-dev-toolkit
```

| Dependency | Provides | Used by |
|---|---|---|
| `engineering-paved-path` (`^1.0.0`) | Stack skills: React/Next/Fastify best practices, onion architecture, testing, security, TypeScript | `implementer`, `architecture-reviewer`, spawn prompts |
| `research-tools` (`^1.0.0`) | `researcher` agent (read-only codebase/web research) | planning and spec stages |
| `architecture-review` (`^1.0.0`) | `architecture-reviewer` agent | `run-plan` Stage 4 review |

Without them, `run-plan` cannot spawn `architecture-reviewer`/`researcher`, and the implementer agents lose their paved-path skills.

## Required inputs

- **`run-plan` requires an existing, approved plan file** — this is a hard gate: no plan, no run. Produce one with `implementation-planner` first and pass its path explicitly.
- `workflow-retro` needs session journals on the machine where the run happened (deep mode); otherwise it falls back to labeled lower-bound in-context estimates.

## Path conventions (defaults — every one overridable by the caller)

| Artifact | Default convention |
|---|---|
| Specs | `docs/specs/SPEC-<feature>.md` |
| Imported specifications | `docs/specs/sources/<source-id>/` |
| Plans | `docs/plans/<feature>.md`, or `.agent-work/tasks/<task-id>/plan.md` where that directory exists |
| Retro reports + ledger | `docs/retros/` |
| Engineering insights log | `docs/engineering-insights.md` |

These are conventions of the skills, not hard requirements: pass an explicit path (spec path, plan path, retro dir, insights file) in the invocation to override any of them. Build, test and typecheck commands and environment constraints always come from the host project's `CLAUDE.md` / `AGENTS.md`.

## What this plugin executes

- `run-plan` spawns subagents (write access within the plan's scope) and runs the host project's test/typecheck commands. It never commits, pushes, publishes, or runs database migrations — migrations are only ever flagged for the user.
- `workflow-retro` runs a bundled read-only Python script (`skills/workflow-retro/scripts/retro_metrics.py`, stdlib only) that parses Claude Code session journals under `~/.claude/projects/` and prints JSON metrics, including the journals' undocumented permission records as they are; `--self-test` checks the parser on a synthetic journal. The skill writes reports only under the retro directory.
- `imported-spec` ships a Python script (`skills/imported-spec/scripts/spec_package.py`, Python 3.10+, stdlib only, no network). Its reading commands (`show`, `list`, `outline`, `verify`, `coverage`) change nothing, also with `--in-place`, where they read approved documents where they are and `verify` calls `git log` and `git status` on that directory. Two commands write, and only inside `docs/specs/sources/<source-id>/`: `stage` copies the package you name and never overwrites or deletes, `index` writes `index.json`. `stage` calls `git check-ignore` to warn about ignored files. `--self-test` runs built-in checks in a temporary directory.
- `agent-work` ships a Python script (`skills/agent-work/scripts/agent_work.py`, Python 3.10+, stdlib only, no network). `init` and `task` create files below `.agent-work/` and never change an existing one, and do nothing in a layout of the project's own; `check` only reads, and calls `git` to look at commits and status. `--self-test` runs built-in checks in a temporary directory.
- `engineering-insights` writes only to the host project's insights file.
- `mermaid-diagram` executes nothing; it optionally suggests the `mmdc` CLI if you have it.

## Versioning

SemVer per [RELEASES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/RELEASES.md); release notes in [CHANGELOG.md](CHANGELOG.md). The dependency and runtime-composition graph for the whole plugin set: [docs/DEPENDENCIES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/DEPENDENCIES.md).
