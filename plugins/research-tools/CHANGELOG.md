# Changelog

## 1.2.0 - 2026-12-17

- `brainstormer` saves the summary of a discussion to the path you name anywhere inside the project, not only in the docs tree. The old text allowed a different path and forbade everything outside the docs tree in the next sentence; the agent already wrote to a named path (3 of 3 runs), so this settles the contradiction rather than adding an ability. Without a path, the default is still `docs/discussions/<topic>.md`.
- Asked to keep the discussion with a task of `.agent-work/`, it writes `.agent-work/tasks/<task-id>/agents/brainstormer/<topic>.md` and follows the rules in `.agent-work/README.md`.
- It changes no file you did not name. Before, "save it with the task" also rewrote the task's `handoff.md` (3 of 3 runs); now it returns the text for that file and leaves it to whoever leads the task (3 of 3 runs).
- Unchanged: it writes only when asked, never outside the project, and never code, configs, `CLAUDE.md`, `AGENTS.md`, the insights file or an accepted decision record. If that is the path you gave, you get the document in chat with a note that it is not saved.

## 1.1.0 - 2026-08-07

- New `brainstormer` agent: pre-decision discussion and option exploration. Each round establishes verified ground truth first (fanning broad fact-finding out to up to ~5 parallel `researcher` subagents), then argues every genuinely distinct option through an advocate and a red-team pass, and maintains a ranked decision matrix. It never picks a winner — the choice stays with the caller — and it can hand back an ADR-ready draft once the caller has decided.
- Facts and judgement are kept apart by construction: every factual claim carries a `file:line`, a URL, or a research-report reference, and every ungrounded judgement is tagged `Hypothesis — to verify:` together with the check that would settle it. Estimates count as judgement — arithmetic over inputs nobody measured is a hypothesis however sound the arithmetic is, and the tag has to travel with the number rather than living only in a summary section.
- Interview discipline runs in both directions. A prompt with a subject but no decision ("let's talk about the export stuff") comes back as at most four questions, each carrying its own default so the caller can confirm in one word. A prompt that names the decision, names the options, or states a decision already made and asks for the ADR is **not** an interview — the agent proceeds, and states its assumptions inline instead of stopping. Ask-versus-proceed is settled before the first tool call, so a discussion never spends its fact-finding and then asks anyway.
- Surface skills (`engineering-paved-path:*`, `sdd-engineering:mermaid-diagram`, `sdd-engineering:engineering-insights`) are invoked on demand through the `Skill` tool and **not** declared as dependencies: the plugin stays installable on its own, and a missing skill degrades the grounding for that surface instead of blocking the discussion.
- The plugin is no longer read-only at the plugin level. `researcher` is unchanged and still carries no write tools; `brainstormer` adds `Write`, bounded to the host project's docs tree (default convention `docs/discussions/<topic>.md`) and used only when the caller explicitly asks for a durable summary. The read-only guarantee is now documented per agent — see [README.md](README.md).
- Plugin description and keywords widened from "read-only research agent" to research **and** decision support.

## 1.0.0 - 2026-07-17

- Initial release.
- `researcher` agent: read-only investigation of the project (code, config, docs, git history) and the web, with strictly structured PROJECT/WEB reports, mandatory "Not found" section, source citations, and an interview mode for ambiguous requests.
