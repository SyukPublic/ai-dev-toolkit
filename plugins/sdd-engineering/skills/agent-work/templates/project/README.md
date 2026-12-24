# Shared work context

This directory holds the state of the work on this project, so that a person or any AI tool can take a
task over without the chat it was done in. It is tracked by Git like the code. The rules for agents are
in `AGENTS.md` at the project root; start there, then read:

1. [project-context.md](project-context.md): what is being built, and which documents decide
2. [project-status.md](project-status.md): which tasks exist and where they stand
3. the `handoff.md` of the task you take over, then its `status.md` and plan

```
.agent-work/
├── project-context.md      purpose, scope, where the requirements are
├── project-status.md       one row per task
├── policies/
│   ├── execution.md        what may be run or changed without asking
│   └── publishing.md       commits, pushes, releases, and what may enter Git
└── tasks/<task-id>/
    ├── plan.md             what will be done; tasks with requirement IDs
    ├── status.md           what has been done
    ├── decisions.md        what was decided on the way, by whom
    ├── verification.md     every check, its result, and the commit it is about
    ├── handoff.md          the next step, for someone who starts from zero
    └── agents/<role>/      reviewed reports of single agents, when a task has several
```

## Rules

1. **Requirements live in the specification.** Cite the ID (`<spec or source>/AC-3`), never copy or
   rephrase the text. A name of a few words may stand beside it ("AC-3, daily limit"), its numbers and
   conditions may not. An agreed requirement changes only with its owner's approval.
2. **Write what happened.** A plan or an expectation is not a result.
3. **Every check has one of six statuses:**

   | Status | Means | Needs |
   |---|---|---|
   | `PASSED` | it ran, and the result is what the requirement asks for, without exceptions | commit and evidence |
   | `FAILED` | it ran, and the result is not | commit and evidence |
   | `BLOCKED` | it cannot run until something named is solved | who or what is needed |
   | `NOT RUN` | it applies and has not been run | the reason |
   | `WAIVED` | an approved deviation, never a pass | a decision `D-n` with approver and date |
   | `N/A` | the condition of the requirement does not hold here | the reason |

4. **Evidence belongs to a commit.** Write the commit the check ran on. Until the work is committed write
   `worktree@<base commit>`: such a result is provisional and is repeated at the commit. When the code,
   or the procedure that was followed, changes afterwards, the evidence is out of date. A simulation or a
   review is named as such and does not stand for a run of the real thing.
5. **Only reviewed text.** No chat logs, raw output, captures, build products, secrets or personal paths.
   Summarize, and link to where the full output is kept.
6. **Leave a handoff.** Whoever stops writes the next step, also when the work is blocked.
