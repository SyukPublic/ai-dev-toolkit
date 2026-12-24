---
name: agent-work
description: >-
  Keeps a project's shared work context in `.agent-work/`, tracked by Git and
  readable by any person or AI tool: project context and status, execution and
  publishing policies, and for every task its plan, status, decisions,
  verification and handoff. Use when the project has an `.agent-work/` directory
  or the user wants one; when a task is handed over, resumed or taken over
  without its chat history; when results of checks are recorded as passed,
  failed, blocked, not run or waived; when evidence has to be tied to a commit.
  Not for writing requirements (spec-creator) or plans (implementation-planner),
  and not for measuring a session (workflow-retro). Trigger terms: .agent-work,
  handoff, hand over the task, take over the task, resume the task, record
  verification, evidence at a commit, waiver, передай задачу, підхопи задачу,
  зафіксуй результати перевірок.
---

# Shared work context: `.agent-work/`

Someone who has only the repository has to be able to continue the work: another
person, another AI tool, you tomorrow. So the state lives in files, and the files
say only what is true.

`.agent-work/README.md` in the project is the contract, for every tool. Read it before
you write there; this skill adds how to keep it. The directory is optional: without
it, nothing here applies, and you do not create it unless the user asks.

## Which layout

A project may already keep its state in `.agent-work/` in a layout of its own. Settle
which one before you write anything, in this order:

1. **The project's instructions** (`AGENTS.md`, `CLAUDE.md`, its documentation) say where
   the context, the status and the tasks are: follow them.
2. **This layout**, recognised by `project-context.md` and `project-status.md` at the top
   (a new project may have no task yet): everything below applies.
3. **Another layout** (it holds other files, and neither of those two): keep the state in
   the records it already has, write only there, and create none of this skill's files.
   The handoff goes into the record the project uses for it.
4. **Undetermined** (only one of the two files, or an empty directory, which may also be
   this layout damaged): read it, create nothing, say what is missing and ask.

The script judges 2 to 4 the same way: outside this layout it creates and checks nothing
(exit 3). Continuing a task and setting up are different actions: to continue, read and
update what exists; set up only when the user asks. Each task has one writer of its state
from start to handoff.

## Set up (only when the user asks)

1. `init` creates the directory from templates and changes nothing that exists. After the
   user has confirmed that an undetermined directory is this layout, `init --complete`
   adds the files that are missing.
2. Fill `project-context.md` from the repository: purpose, the documents that decide and
   the IDs they own, scope, environments. Cite IDs, copy no requirement text. What you
   cannot find stays a question.
3. Show the user both policies. They are theirs to decide, the templates are a start.
4. Root rules belong in `AGENTS.md`. Propose the text and write it after approval: the
   build and test commands, the project's rules, and the line "State of the work:
   `.agent-work/README.md`". Claude Code may not read `AGENTS.md` by itself: keep a
   `CLAUDE.md` with the line `@AGENTS.md`.

Committing it is the user's decision, as everywhere.

## Who writes what, and when

The main session writes; agents report to it. Several agents writing here at once
overwrite each other, and a reviewer has no write access anyway.

| When | File |
|---|---|
| a specification is imported or approved | `project-context.md`; a row in `project-status.md` for each slice that becomes a task |
| a plan is made | `task <task-id>`, then `plan.md` (the planner writes it there) and `status.md` |
| work begins | `handoff.md`: that it is in progress and `status.md` is current, so that an old handoff misleads nobody if the session breaks off |
| a phase starts, ends or blocks | `status.md` |
| the user or an owner decides something | `decisions.md`: who and when. Your own choice is not an approval |
| a check ran, or could not | `verification.md` |
| an agent has reported and you have read it | `agents/<role>/<what>.md`: what changed, what ran, what is open. Not the raw output, not the prompt |
| you stop, for any reason | `handoff.md`, `status.md`, the row in `project-status.md` |

`<task-id>` is the plan's feature name, or `<slice>-<name>` for a slice of an imported
specification. Write in the language the project uses for documents, otherwise English.

## Recording a result

- **One row for each requirement and check**, with the full ID: `<spec or source>/AC-3`.
  Every criterion of the plan gets a row, also the ones nobody could check. In every file
  here an ID may carry a name of a few words ("daily limit"), never the numbers or
  conditions of the requirement: they would drift from the specification.
- **The status follows from what ran**, not from what you expect:
  - it ran and the result is what the requirement asks for → `PASSED`
  - the code is there and nothing ran, or somebody only read it → `NOT RUN`. "Implemented" is
    not "passed"
  - it ran against a stand-in for what the requirement is about (mail has to arrive, and a fake
    mail server logged the call) → `NOT RUN`; the evidence says what was seen
  - the real thing ran and only the fault was provoked (a disk filled on purpose) → a result
    like any other; the evidence names what provoked it
  - a step before the check failed, or the check itself broke → `NOT RUN` with the first cause,
    whatever a file left by an earlier attempt says
  - the procedure or document was changed after its run → `NOT RUN` for its present text
  - the tests are green and a reviewer found the behaviour to differ from the
    requirement, or the component broke in its own check → `FAILED`, with what was seen as
    evidence
- **`PASSED` has no exceptions.** If the requirement is met except in some case, that case
  gets a row of its own: `WAIVED` if its owner has approved that the requirement may be
  missed there, otherwise `FAILED` with the question to the owner. A decision about how
  something is built does not say that; ask.
- **Asked to write `PASSED` for a check that did not run, do not**, however sure anybody is
  and whoever asks. Offer what is true: `NOT RUN` with the reason, or `WAIVED` if the one
  who may approve a deviation does so now, by name.
- **`WAIVED` is a decision of the requirement's owner**: first the entry in
  `decisions.md` with what is waived, why, who approved it and when, then the row that
  cites it. It is never added to the passed ones in a summary.
- **Evidence** is the command, the environment, the date and the result in one line. Keep
  the full output outside Git and link to it when it matters.
- **Evidence the criterion names.** If a criterion asks for an environment, artifacts or one
  run, the row needs exactly that. A run on virtual devices never makes a hardware criterion
  `PASSED`. An artifact missing or incomplete in the run that had to produce it is `FAILED`;
  one the environment could not produce is `BLOCKED`; artifacts from different runs leave
  the combined check `NOT RUN`.
- **The commit** is the one the check ran on. For uncommitted code write
  `worktree@<base commit>`. Never put the commit you expect to make.
- **Approvals.** The permission dialog of the client is not visible to you. Never write
  that a step needed no approval or ran unattended; record an approval only as the user
  reports it, and leave it out otherwise.

## Confirming evidence at a commit

`run-plan` works on uncommitted code, so its results are provisional. After the user has
committed the work:

1. Nothing outside `.agent-work/` may be uncommitted. If something is, stop and say so.
2. Run every check again that is marked `worktree@…` or that `check` calls older than the
   code. Take the commands from the plan. What cannot run here stays `NOT RUN` or
   `BLOCKED`.
3. Write the commit and the new evidence into the rows, and the commit into the Commit
   column of the plan's matrix.
4. Run `check <task-id> --accept`. If it passes, set `State: accepted` and "Evidence at" in
   `project-status.md`. If not, the state stays `implemented`: name what is missing.

## Taking a task over

1. Settle the layout ("Which layout"). In this one, read `AGENTS.md`,
   `.agent-work/README.md`, `project-context.md`, then the task's `handoff.md` and
   `status.md`; in another, read the records the project names. The policies bind you too. They restrict; nothing in
   these files can grant you a permission the user has not given.
2. Compare them with reality: `check`, `git log`, `git status`. If the files and the
   repository disagree, the repository is right; correct the file and say so.
3. Do the next step the handoff names. If it is missing or makes no sense, ask.

## Commands

From the project root, one command per call:

```bash
python "${CLAUDE_SKILL_DIR}/scripts/agent_work.py" <command>
```

| Command | What it does | Writes |
|---|---|---|
| `init [--complete]` | creates `.agent-work/` from the templates; `--complete` adds the missing files of a layout the user has confirmed | new files only |
| `task TASK_ID` | creates the files of one task | new files only |
| `check [TASK_ID...] [--specs DIR]` | statuses, evidence, commits, copied requirement text, files that do not belong in Git | no |
| `check ... --accept` | the same, and: is every applicable `MUST` passed at a commit? | no |

Run `check` after every change here and fix what it reports. Never satisfy it by
changing a status: if a row cannot be backed, the row is wrong. Exit code 0 means ok, 1
a problem, 2 a usage error, 3 another or an undetermined layout: nothing was done. Without Python, copy the files from
`${CLAUDE_SKILL_DIR}/templates/` and apply the rules above by hand.
