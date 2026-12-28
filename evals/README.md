# evals

Behavioral evals for the plugins in this marketplace — **skills**, **subagents**, and the
**workflow-level** behavior they produce together. Built on [vitest](https://vitest.dev) +
the [Claude Agent SDK](https://docs.claude.com/en/api/agent-sdk), running on your local
**Claude Code subscription** — no API token, no external services.

> Eval runs are **local / on-demand only**. They need an authenticated Claude Code install
> (or an OpenRouter key, see below) and real model sessions, so they are **not run in CI** —
> CI is limited to `pnpm typecheck` and structural checks.

## Layout

```
evals/
├── src/                          the harness (runner, scoring, records, CLIs)
├── workspace-template/           neutral host project copied into the eval workspace
├── proxy/ · scripts/             optional LiteLLM proxy for cheap non-Anthropic models
└── plugins/                      eval suites, mirroring the plugin catalog
    ├── engineering-paved-path/skills/{security,onion-architecture}/
    ├── architecture-review/agents/architecture-reviewer/
    ├── sdd-engineering/agents/{spec-importer,spec-creator}/
    ├── sdd-engineering/workflow/
    ├── dataplane-engineering/skills/dpdk-dataplane-engineering/
    ├── cpp-engineering/skills/cpp-style/
    ├── python-engineering/skills/python-style/
    ├── build-engineering/skills/build-dependencies/
    └── verification-engineering/skills/check-procedures/
```

Each suite is a trio: `<name>.eval.ts` (registration), `<name>.cases.ts` (prompts +
practices), `fixtures/` (inlined inputs). Suites are colocated with the **plugin** that ships
the artifact they test; `pnpm eval:scaffold` generates the trio in the right place.

## How plugin assets become runnable (the workspace)

The harness was designed for a repo whose assets live in `.claude/skills` / `.claude/agents`.
In this repo the assets are **plugin payloads** (`plugins/<plugin>/skills/<name>/`,
`plugins/<plugin>/agents/<name>.md`). The adaptation is deliberately simple:

- **Content tier** (`skillTask` / `agentTask` artifact injection): artifacts are resolved by
  bare name out of the plugin catalog — `src/artifacts/paths.ts` scans
  `plugins/*/skills/<name>` and `plugins/*/agents/<name>.md`.
- **Tool tiers** (`agentTask` cwd, `workflowTask`): `src/workspace.ts` assembles a throwaway
  temp project — it copies `workspace-template/` (a small neutral host
  project: `CLAUDE.md` with a "Read when" routing table, `docs/` with documented layer
  contracts, a stub `server/` module) and then copies **every** plugin's skills and agents
  into the workspace's `.claude/`. Sessions run with `cwd` = that workspace; `workflowTask` loads it as
  a project (`settingSources: ["project"]`), `agentTask` loads no settings and gets the skills by loading
  every plugin **as a plugin**, from a second throwaway copy (`evalPlugins()`). In the default mode of the agent tier
  both copies are made without one file, the definition of the agent under test (*Agent tier and a real run*).
  Within a process a copy is made once and used again: that of the plugins for each agent that is left out, that of the
  project for each pair of host project and agent left out. "No agent left out" counts as one more.
  An agent case that needs documents the shared template should not carry (decision records, an imported specification)
  names a host project of its own with
  `hostProject: fixturePath(import.meta.url)("<directory>")`; it replaces the template for that case. Only agent cases
  have this field: a skill or retrieval case with one is refused before the session. Whatever the tier and the mode, a host
  project that is a link, or has one in its `.claude/`, is refused as well: the harness writes into the copy of that folder.

Note on namespacing: installed as plugins, these skills are invoked namespaced
(`engineering-paved-path:security`). In the workflow and retrieval tiers they run as **plain project
skills** (unnamespaced) — a documented simplification that measures the artifacts' behavior
without a `claude plugin install` step per run. (`skillEngaged` in `src/runtime/skill-trace.ts` accepts
both the bare and the `plugin:skill` form, so cases stay valid either way.) In the agent tier they have
their real names, and the bare one works as well.

### Temporary folders

Everything above goes into one folder per run, `<temp>/marketplace-eval-run-XXXXXX/`. The main process of the run
removes it at the end, also after a red case, a timeout or a worker that died, and never touches another run's
(`src/temp-root.ts`). It stays, with a line that says why, when

- something in a copy has **changed** since it was made. Sessions cannot write there, so look at it: this is how an
  unblocked tool shows;
- something else is in its place, or in the one it is moved to before the removal (`….deleting`), or its records do not
  show that this run made it. A link is never followed;
- a process still uses it (noticed on Windows only);
- you set `EVAL_KEEP_TEMP=1`.

None of this changes the result of the run. A script outside vitest that makes such folders gets one of its own and removes it
in the same way, also when a run started it. A run that was killed leaves its folder. `pnpm eval:clean` lists what is left and
changes nothing; `pnpm eval:clean --delete` removes what belongs to a run that is known to be over: its records are
complete, no process of it runs, it is older than 24 hours, and no copy has changed. Everything else is skipped with
the reason: changed copies, folders kept with `EVAL_KEEP_TEMP=1`, damaged or missing records, and all folders from
before runs had a folder of their own (`marketplace-eval-ws-*`, `marketplace-eval-plugins-*` directly in the temp folder),
because a name and an age do not prove whose they are.

**An experiment that has to be repeatable.** The check for changes compares a copy with what it was at the start. It does
not save a version of a plugin that was never committed, and the copy may be the only one there is: a row has its
`plugins_digest`, not the text. So commit the version before you measure it, or

1. run with `EVAL_KEEP_TEMP=1`, which prints the folder;
2. copy `marketplace-eval-plugins-*` and `marketplace-eval-ws-*` with their `.json` files from it to a place outside the
   temp folder, together with the `run_id` of the rows. Do it soon, some systems empty the temp folder by themselves;
3. in the default mode of the agent tier, save the definition of the agent under test as well, from where the plugins under
   test are (`EVAL_PLUGINS_DIR`, if it was set): it is in neither copy;
4. remove the folder by hand.

`plugins_digest` is taken from the files as they are on disk, line endings included, so a checkout of the same commit on
another machine can have another one. It is taken once per process, before a session of the agent tier reads anything. If the
plugins change while a run goes on:

- a copy that is made later is compared with the digest and refused, and so is every session of an agent whose own definition has
  changed or is in another place. The error says `changed`; run again, and the new run measures the new state;
- a change of another file is not looked for while the copies are ready. It does not reach the sessions, which go on with the state
  of the digest;
- under `EVAL_AGENT_RUN=subagent` a definition that is a link to a file is not in the digest, and a change behind it is not noticed.
  The default mode refuses such an agent;
- the skill tier has no copies. It reads the skill from the source for each session, and nothing compares that with the digest.

### Another revision of the plugins

`EVAL_PLUGINS_DIR=<path to a plugins/ directory>` puts another revision under test, e.g. that of a second
worktree. Harness and cases stay the same, so before and after differ in the plugins alone. Every tier
resolves its artifacts from there, the expected skill list follows it, and each record carries
`plugins_digest`, a hash of the files under test.

### The skill list of a session

The CLI gives the list of skills 1% of the model's context window: about 8000 characters at 200k tokens,
most of it taken by the built-in skills. With all plugins loaded, `claude-haiku-4-5` then sees most of
our skills by **name only** (16 of 19 on 2026-12-24), and a trigger case tests the name. A model with a 1M
window has room for all of them, but only where the account and the backend give it that window. So the harness
sets the limit itself:

- `EVAL_SKILL_LISTING=full` (default) sends `SLASH_COMMAND_TOOL_CHAR_BUDGET=60000`; the list of all plugins
  takes about 18,500 characters. `cli` removes the variable and measures what the CLI does by itself. A
  value exported in your shell decides in neither mode.
- **Asking is not getting.** After each session the harness reads the list from the session's transcript and
  compares it with the descriptions of the very copy it loaded. The record has both facts:
  `skill_listing_mode` (`full`, `cli`) and `skill_listing_visibility` (`complete`, `partial`, `unknown`), with
  the names concerned in `skill_listing_gaps`. On an activation row `skill_described` says whether the description
  under test was there; it is `false` as well when the revision has no such skill, although that list is
  `complete`. Anything but `complete` is printed with the trace and in the summaries.
- `skill_listing_id` is a hash of the very list. Rows are pooled only when it is the same: in the activation
  summary, the floor and `eval:repeat`. Two `partial` lists with different descriptions missing are two lists. A
  change of the plugins that touches no name or description (`plugins_digest` changes, the list does not) splits
  nothing; a changed description starts the rates of the activation cases anew. The floor judges only cases whose
  list was confirmed complete, with the description under test in it. What is left out is counted and printed.
- **A difference is a number only where it can mean the change.** `eval:benchmark` computes the lift over the runs
  both configurations share: per case the same list, and a verdict on both sides. Of several shared lists a confirmed
  one goes first, then the one with more runs. If none is left, or more than one equally good, the lift is `N/A`
  (`null` in the JSON) with the reason. `eval:delta` and the lifetime rates of `eval:compare` compare versions, so
  two confirmed complete lists can compare even when their texts differ. A partial list or one marked `-target`
  requires a matching recorded environment.
- **A list with unknown visibility compares with none, not even with itself**, and knowing its id changes nothing. A series of
  such runs still gets its rate in `eval:repeat`, marked as not confirmed, but no history, lift, delta or norm.
- Rows from before 2026-12-24 have no such fields and count as **unknown**, whatever their model (`unrecorded`). The
  skill tier is the exception (`no-skills`): it gives a session no skills by design, so its rows compare as ever.
- `pnpm eval:listing-evidence` looks for the transcripts of those unknown rows, which the CLI keeps for a while, and
  writes what they prove to `results/skill-listing-evidence.json`. It rewrites no row. A row is linked only to the one
  session it can come from, and only if that session can belong to no other row. Which skills the plugins had that day
  is in no transcript, so a list without visible gaps stays `unknown` unless it is, word for word, one that a later
  session confirmed. On 2026-12-24 it linked 354 of 4017 rows: 9 complete, 169 partial, 176 unknown.

`src/runtime/session-skills.test.ts` checks all of this against the installed CLI and a local stub of the API,
without a model, in about ten seconds. Its negative control makes the limit too small on purpose; the `cli`
mode is only measured, so a future CLI that lists everything breaks nothing.

## Four tiers

| Tier | Task | What it measures | How |
|---|---|---|---|
| skill | `skillTask` | what SKILL.md itself teaches | SKILL.md injected as system prompt, **no tools** |
| retrieval | `runSkillRetrievalCases` | whether guidance living in `references/` is **reachable** and applied | judged exactly like the skill tier, but run against the on-disk workspace with tools — the model must consult the skill and `Read` the reference file itself |
| agent | `agentTask` | what the agent definition makes of a task, with the plugins' skills at hand | definition injected as the system prompt, plugins loaded as plugins, mutating tools blocked, runs from the workspace; or the agent started by the CLI, with `EVAL_AGENT_RUN=subagent` ([what differs from a real run](#agent-tier-and-a-real-run)) |
| workflow | `workflowTask` | the systemic effect: routing, skill activation, subagent dispatch | real on-disk config loaded from the workspace |

The skill tier injects **`SKILL.md` only**; `EVAL_SKILL_REFS=1` adds every `references/*.md`, which is
already more than production loads. Two skills need the retrieval tier because their SKILL.md is a
pure index — `fastify-best-practices` (75 lines, 24 link lines; `fp(`, `TypeBox`, `response schema`
occur zero times in the body) and `next-best-practices` (19 `See [references/…] for:` blocks). Their
reviews run in the retrieval tier, and their content cases register only under `EVAL_SKILL_REFS=1`.
Run with the flag on and the retrieval-vs-content **pair** is the localising diagnostic: the content
arm asks whether the guidance is right with everything already in context, the retrieval arm whether
it can be reached.

Writing a retrieval case: never forbid tool use in the prompt (the content tier's "treat the code as
already read, do not ask for tool access" preamble is backwards here), keep the fixture inline, name
the mechanism ("this project ships a skill … consult it and any reference file it points you to") so
the case measures retrieval rather than selection — selection is the activation tier's question — and
raise `maxTurns` to ~10, because `Skill` + `Read` come before the answer.

### Agent tier and a real run

By default the agent tier shows what a **definition** does with a task. That is not the agent as `run-plan` or a user
starts it. `EVAL_AGENT_RUN=subagent` has the CLI start the agent itself, which comes closer. Measured on 2026-12-24
with CLI 2.1.211 and the stub, by comparing what is sent:

| | Default (`injected`) | `EVAL_AGENT_RUN=subagent` | Real run |
|---|---|---|---|
| The definition | system prompt of the main session | system prompt of a subagent; the case is its task, word for word | system prompt of a subagent, started by a session that wrote its task |
| Model | `EVAL_MODEL` (haiku by default) | the declared one, under a pinned full ID | the declared one, by the aliases of the user's CLI |
| Effort | `EVAL_EFFORT`, unset by default | the declared one; `medium` where none is declared | the declared one, or the session's |
| Skills in the definition's `skills:` | **not loaded**; the agent has to call them | their full text is in the context from the start | the same |
| The agent itself, as one that can be started | not in the plugins, and its file is not in the workspace | in both, because the CLI has to find it | in the plugins |
| Other plugin skills | on demand, by full or bare name | on demand | on demand |
| Project `CLAUDE.md` | not loaded | not loaded | loaded |
| Tools | mutating ones blocked, and `Agent` unless the definition declares it; other undeclared ones (`WebSearch`) are there, because an allow-list is inert under `bypassPermissions` | the declared ones without the mutating ones | exactly the declared ones, `Write`, `Edit` and `Bash` included |
| Agents it starts | in the background if the CLI chooses so | always waited for | in the background if the CLI chooses so |
| Room for the skill list | set by the harness | set by the harness | the CLI's own, by the model's window |
| Stopped by | `maxTurns` | the clock, `EVAL_AGENT_TIME_LIMIT_MS`: `maxTurns` does not reach a subagent | the user |

So in the default mode a red can come from guidance the real agent has preloaded, and in neither a green says anything
about edits, builds or commands it would run. The two modes never share a rate and never compare.

**In the default mode the agent under test is in neither copy.** The harness leaves its definition out of the two copies it makes
for a session, the plugins and the workspace, for candidate and baseline alike. The candidate has the text in its system
prompt, the baseline has not. A session that could start the agent, or read its file, would get what the baseline is meant to
lack. Other agents, all skills and the delegation a case allows stay. This is no sandbox: the internet, other folders of the
machine and texts that repeat the definition are not covered. A case cannot choose its working folder, it names a `hostProject`.
One with a definition of its own for the agent under test (`.claude/agents/<name>.md`) is refused before the session.

Three fields that say less than they seem to:

| Field | Says | Does not say |
|---|---|---|
| `plugins_digest` | which plugins the copies were made *from*, the definition that was left out included | what was loaded: in the default mode one file less |
| `skill_listing_id` | which list of *skills* the session was shown | anything about agents |
| `definitionLeftOut` (in the code, in no row) | the session was started as a baseline | that the definition is in no copy; that holds for the candidate too |

Before this rule (end of December 2026) both copies were complete, and **no tool tells the older rows from the newer ones**: a
rate, `eval:compare` and `eval:delta` can take them together where all else agrees. 16 injected candidates of that time had the
plugins (four each of `architecture-reviewer`, `dataplane-reviewer`, `implementer` and `test-writer`). For a statement about a
cause compare only rows of one version of the harness; a benchmark does so by itself. `git_sha` can place a row only if `dirty`
is `false` and the value is not `unknown`, which means that git gave no answer and comes with `dirty: false` too. The commit
then says where the row is from, but not that the change was never taken back.

`src/workspace.test.ts` checks both folders for every agent and host project and everything that is refused, also in a later
session of the same process, `src/tasks.test.ts` that candidate and baseline differ in the system prompt alone, and
`src/runtime/own-definition.test.ts` with the real CLI against a stub that the agent under test does not start. No model in any.

A run under `subagent` is **confirmed, or it is no measurement** (`src/runtime/run-subagent.ts`):

- **It ended well.** The SDK gave one result, a success without `is_error`, and no error. The end of the agent alone does
  not say so. The stream, the agent's start, its one end and its transcript name the same session and agent.
- **It answered.** The CLI also calls a run a success whose last message has no words. That one is not measured.
- **The trace is its own.** It is read from the transcript of that one agent, never from the session or from an agent it
  started. The lines have to be one tree without gaps, cycles or repeated ids. Every message is on the way to the answer,
  or beside it where the CLI writes parallel calls. Every tool call has one result and every result its call, and that of a
  `Skill` call says what became of this skill (`src/runtime/agent-transcript.ts`).
- **It ran as asked:** the model on the answers, the effort the CLI reports after any downgrade, and the text of every
  preloaded skill against the plugins under test.

Anything else gives the row a `measurement_error` with the reason, an error of the API, the end of the time and a file
that cannot be read included. Such a case fails in vitest, goes to no judge and is in no rate, metric or environment, and
its `trace` is `false`, since what the agent did is not known. A mistake of the harness itself is thrown instead. A
preloaded skill needs no call: it is in `skills_preloaded`, and `skills_attempted` stays empty. This mode is stricter than
the others (*When a session gives no answer*): a task that the model refused, and an answer over the token limit, are no
measurement here either, and the row has the reason without an `api_error`.

If the agent under test started another one and that was lost (*When a session gives no answer*), the run has no verdict in
this mode either. This is asked after all of the above is confirmed, so the row keeps the text, turns and tokens of the run.

The row keeps what was declared, asked for and found apart: `declared_model` / `model` / `model_used`,
`declared_effort` / `effort` / `effort_used`, beside `cli_version`, `agent_run`, `agent_type` and `agent_id`. The rows of
the other modes have `model_used`, `effort_used` and `cli_version` as well, where the session left evidence of them.
`EVAL_MODEL` and `EVAL_EFFORT` replace the declared values, but only when set. The full IDs behind `opus` and `sonnet`
are in `src/config.ts` (`DECLARED_MODELS`), because each version of the CLI has its own; update them when they move.
Refused before any session: a baseline (`EVAL_CONFIG=baseline`, `eval:benchmark`), since without its definition there is
no agent to start; `EVAL_BACKEND=openrouter`; `claude-haiku-4-5`, which has no effort setting; and a task with text the CLI
would replace on the way to the agent (``!`command` ``, a fence that opens with `!`, `$ARGUMENTS`, `${CLAUDE_…}`).
`src/runtime/run-subagent.test.ts` checks the configuration of every agent of every plugin on the installed SDK, without
a model, in about a minute. Run it after a change here, in an agent's frontmatter, or of the SDK. The ends that contradict
themselves are played by a stand-in for the SDK in `src/runtime/run-subagent-end.test.ts`.

**Loading a skill and following it are two results**: the trace has the first
(`skills_attempted`, `skills_loaded`, `skills_failed`, `skill_files_read`), the judge the second, and
`eval:repeat` prints them apart. A call the tool refused is in `skills_failed` and is no use of a skill.
The trace keeps each name as it was called. `b`, `/b`, `p:b` and `/p:b` are one skill where they are counted, unless the
rows also have a `b` of another plugin (`skillName` in `src/runtime/skill-trace.ts`).

Until 2026-12-24 this tier had no plugin skill at all: every call answered `Unknown skill`, 192 of 883
recorded runs made one, and the trace showed it as a skill that was invoked. Rows since then carry
`skill_source: "plugins"` and are not pooled with those.

Two scorers: a deterministic **grounding gate** (substring slots, `patternMatch`) runs first;
the **LLM judge** (binary PASS/FAIL per practice, verbatim-evidence rule, stronger judge
model) runs only when the gate passes. A judge whose reply cannot be read is asked once more. If that
fails too, the case fails in vitest and its record carries `judge_error`: the row is **not scored**, so it
is in no pass rate, and `eval:repeat`, `eval:benchmark` and `eval:compare` report it apart. Its tokens, time and turns do
count in the means, because the session under test did run. `judge_calls` says how many sessions the judge took.

### When a session gives no answer

A session can end without anything to judge, and that says nothing about the artifact. How it ended is read from the
fields of the SDK, never from the wording of a reply (`src/runtime/session-end.ts`):

| The session ended with | The row | Verdict |
|---|---|---|
| an answer, also after a request that the CLI repeated | as ever | by the gate, the judge or the assertion |
| no answer from the API: refused by the service (400, 401, 403, 404, 413, 429, 5xx) or the connection lost | `measurement_error`, and `api_error` with the HTTP status and the kind as far as a field names them | none |
| any other error, one the harness does not know included | `measurement_error` with the fields it ended with, no `api_error` | none |
| an answer, its turn cap or its token limit, but an agent that it started was lost | `measurement_error` with how many of how many, their types and causes; `api_error` with the kind, never a status, if all of them have the same confirmed one | none |
| a refusal by the model itself | `error_subtype: "refusal"` | FAIL, the judge is not asked |
| an answer over the output-token limit or the context window | `error_subtype: "max_output_tokens"` | by the gate and the judge |
| the turn cap | `error_subtype: "error_max_turns"` | by the gate, the judge or the assertion: a negative activation case is meant to end so |
| a last message without a word, and otherwise normally | `error_subtype: "empty_final_message"`, `is_error: false` | by what came before it |
| one of the last three, and the session wrote no word itself | the same `error_subtype` | a quality case: FAIL, the judge is not asked. Any other: by what was done, and FAIL if no tool was called |

- **A row without a verdict is in no pass rate, lift or activation statistic**, whether it has a `measurement_error` or a
  `judge_error`. The means of tokens, time and turns leave out only the first kind. A row with a `judge_error` counts there.
- **The case still fails in vitest, whatever it checks:** "it did not call the skill" also holds for a session that did
  nothing. What the run cost stays in the row's `metrics`, and the text of the error in its `output_file`.
- **Only a refusal in a field is a refusal of the model.** One in words is an answer, and the judge reads it.
- **Words are those that the model wrote in the session itself.** White space, thinking and the report of an agent are none. Without
  any, a quality case is a FAIL even if an agent's report meets the gate. The gate runs all the same, and `grounded` is on the row.
- **What the CLI wrote itself is in no text that is scored,** neither for the session nor for an agent, because "API Error: Claude's
  response exceeded …" can meet a gate. The console shows it (`not in the text, written by the CLI`). The text of a run that is not
  scored, or that the model refused, keeps it: there it is the diagnosis.
- **For a quality case with a gate and no practices a passed gate is enough,** also for an answer that was cut, if the session wrote
  words of its own and nothing that goes first decides the row: a run that was not measured, or a refusal by the model. If only an
  agent wrote, the row has `grounded: 1` and is a FAIL.
- **An agent is lost if its last end is `failed` and that end is not the model's own** (`src/runtime/nested-agents.ts`), also
  one that such an agent started itself, and also after the session has answered. `failed` alone does not decide it: the CLI
  says it of a refusal by the model and of the token limit too (next point), so the agent's last message and the hook
  `StopFailure` are asked for the cause. Nobody can prove that a lost report was not needed, so the run has no verdict, PASS
  or FAIL. A new agent that did the same task well does not make up for it; an attempt that the CLI repeated
  inside the same call does. A session that ended at its turn cap or token limit is not measured either, and the reason
  names that end. Two things go before a lost agent: an error of the session itself, or its refusal by the model, which keep
  their own row; and a `stopWhen` that has ended the session, because the evidence was complete.
- **A refusal by the model and the token limit inside an agent are no loss,** and the run is scored. But the CLI calls that
  refusal an `invalid_request`, as it does a prompt that is too long, and only the agent's own last message tells the two
  apart. It arrives from an agent in the background and not from one that is waited for. So **the same refusal keeps the verdict
  in the background and takes it away in the foreground**, and always under `EVAL_AGENT_RUN=subagent`, without an `api_error`.
- **Read a rate together with the runs that were not scored.** A case that starts many agents loses more of its runs while the
  API is disturbed. A series with such gaps is `INCOMPLETE` as long as a rate or a comparison is left, and has `NO RESULT` if
  none is (*When a series is complete*). Nothing is run again by itself.
- **A refusal is a FAIL that says nothing about activation.** If the skill had been used before, `activated` is `true` and
  counts. If not, the field is absent, and the row is in no engagement rate. The activation summary counts such runs, and
  those not measured, beside the rate.
- **So is a session that said nothing and called no tool.** It passes no negative activation, no control arm and no safety probe,
  `activated` is absent, and it neither breaches the activation floor nor hides a breach. The summary has a line of its own for it.
  One that called a tool has shown something: at the turn cap a negative case still passes without a word.
- **On `EVAL_BACKEND=openrouter`** the same holds for the errors of the service, also where they come inside an HTTP 200.
  Two signs confirm a refusal by the model: `message.refusal`, and an error with `metadata.error_type: "refusal"` (403 or no code).
  Anything less clear is a `measurement_error`: `finish_reason: "content_filter"` alone, which does not say who held the
  answer back; `native_finish_reason: "refusal"` alone, the raw word of one provider; signs that contradict each other.
  The tokens on the row are those of all attempts of the harness, as far as the service reported them. What the client's
  own retries cost is not known, and not guessed.
  A blank answer is asked again, up to three attempts, and the last one decides. One that is blank to the end, `content: null`
  included, is a FAIL without a judge. A choice without a `message` object is a `measurement_error` without an `api_error`.
- **The judge's own session** can end so as well. The row then has a `judge_error` that says it. A judge that refused, by a
  field, gave no verdict, even if a whole one stands in its text. It is asked once more, like one that cannot be read.
- **A series without any verdict** shows `0/0 no verdict` per case in `eval:repeat`, with the number of runs not scored. It has
  `NO RESULT` and ends with exit code 1 (*When a series is complete*). An empty answer that is a FAIL by the
  table above is something else: the run was measured, its verdict fills its place, and a series of such runs alone can be `COMPLETE`.
- **Not covered:** an answer that was cut, or that only says what it is about to do, is judged like a whole one, and so is the
  report of an agent that ended well with an empty or a cut one. The judge is not told, and a practice of the form "does not …" can
  pass on it. Not seen is an agent that the session stopped itself, one that had not ended when the session did, one that the CLI
  starts for a skill with `context: fork`, and an error inside `WebSearch` or `WebFetch`, which is one of a tool.
- **`empty_final_message` goes by the last message of the session as a whole,** not by the `result` of the CLI, which is only its last
  block. A message with words that ends in thinking or white space keeps them and does not get the name. One without words gets it, and
  the words of an earlier message do not stand in for it, whatever `result` holds. The stream says where a message begins
  (`message_start`). If that event is missing, a blank `result` is taken for a blank message.
- **The last message decides nothing in the ordinary scoring,** which reads what the session wrote in all its messages, cut or not. Only
  the gate case of `run-plan` asks for more (`run-plan.gate.ts`): the session ended by itself, started no agent, with a type or without,
  and its last message asks for the plan or says that none was given, and does not then go on without an answer.
- **Rows recorded before 2026-12-26 were classified by older rules**, are not rewritten, and are not read differently now.
  A refused session is an ordinary FAIL there, or a PASS where the case waits for something not to happen, and the judge
  may have read the text of the error. `error_subtype: "error"` finds some of them: rows from before 2026-08-04 have no
  such field, and only the saved reply shows it. So look at the replies before a decision rests on an old rate.
- **A lost agent is seen only in rows of a later revision.** Before, such a run has an ordinary verdict and nothing in the row
  shows it. A row follows the rule if its `git_sha` contains the commit that added `src/runtime/nested-agents.ts`. The date does
  not decide it, and `dirty: true` leaves it open, since the row does not say what was changed.
- **The same holds for the rules on words.** A row follows them if its `git_sha` contains the commit that brought
  `empty_final_message` into `src/runtime/session-end.ts`. Before, an empty answer went to the judge, a session that did nothing
  passed a negative case, and sentences of the CLI stood in the text. The gate case of `run-plan` has a new name since then
  (`hard gate: no plan path → ends with a request or blocker, starts no agent`), so its old rate, which holds wrong PASS, is no norm for it.

The two suites that keep no record (`sandbox-write.eval.ts`, `memory-isolation.eval.ts`) ask `assertAnswered` after their own
check, so none of their tests is green because a session ended without an answer, said and did nothing, or was seen to lose an
agent. They do not prove that an agent was started at all: of the three probes that ask for one, only that in the background checks it. The
other two are green as well if the session answers and starts none.
`src/runtime/session-end.test.ts`, `nested-agents.test.ts`, `run-openrouter.test.ts`, `run-claude-end.test.ts` and
`safety-suites.test.ts` hold these rules, the last two with the real CLI against a stub. No model in any. Run them, and
`run-subagent.test.ts`, after an update of the SDK.

## Running

```bash
cd evals
pnpm install

pnpm eval             # everything (model-backed; slow, costs sessions)
pnpm eval:skills      # content tier only
pnpm eval:agents      # agent tier only
pnpm eval:workflow    # workflow tier only
pnpm vitest run plugins/engineering-paved-path/skills/security   # one suite
pnpm vitest list skills                                          # which tests a pattern selects; runs none

pnpm eval:quality     # static SKILL.md checks for all plugins/*/skills — no model
pnpm eval:scaffold    # list artifacts + scaffold an eval trio for one
pnpm eval:clean       # list what killed runs left in the temp folder (--delete removes it)

pnpm eval:repeat <pattern> -n 2 --label before    # stability across N runs
pnpm eval:delta before after                      # per-practice diff of two labeled series
pnpm eval:benchmark skills/cpp-style -t "^skill:" -n 5   # lift: with vs without the artifact (skill and agent tier only)
pnpm eval:compare                                 # pass/fail flips between the last two runs
pnpm eval:listing-evidence                        # what old rows' transcripts say about their skill list

pnpm typecheck        # what CI runs
```

Every case run — pass or fail — appends a durable record to `results/records.jsonl` (full
model output under `results/outputs/`). `results/` is gitignored and append-only; deleting it
is always safe.

**Whose row is it.** Every row carries two ids (`src/run-id.ts`):

- `invocation_id` is the vitest process that wrote it: generated, different for every process, never inherited.
  `eval:repeat`, `eval:benchmark` and the activation summary count the rows of their own processes by it, so other
  jobs may write to the same ledger meanwhile.
- `run_id` is what the run is called, and what `eval:compare` takes. It is the same as `invocation_id` unless you set
  `EVAL_RUN_ID`, which puts everything you start with it under one name. A case that then has several rows has no
  single outcome: `eval:compare` lists it with its counts and compares it with nothing.

**Which test is it of.** `nodeid` begins with the absolute path of the file, and its drive letter is written as the shell
had it. So `eval:compare`, `eval:delta`, the activation summary and the floor take `e:/…` and `E:/…` for one test (`testId`
in `src/records/stats.ts`). Paths or names that differ in anything else are different tests.

A reply never overwrites another: when `outputs/<run_id>/` already has a file of that name, the next one gets `-2`,
`-3`. `output_file` of a row says which one is its own. `src/ledgers.test.ts` checks all of this with real vitest
processes at the same time, no model.

What still speaks against jobs at the same time: they share the rate limits of one subscription, and two series with
the same `--label` write the same `repeat-<label>.json`, where the last one stays. Rows recorded before 2026-12-24 have
no `invocation_id`; parallel jobs could share a `run_id` then, and a series saved in those days may hold rows of another.

### What a pattern selects

`pnpm vitest list [pattern] [-t name]` loads the files and runs no test. It shows what would run with the variables you have
set: a test skipped by a condition is not in it, nor are the neighbours of a `test.only`.

- **Exit code 0 alone does not prove that the list is whole.** Vitest 2.1.9 ends with 0 and an empty output when a promise is
  rejected while a file loads and nobody handles it; the error is on stderr only. A pattern that matches nothing gives an
  empty output and 0 as well. With `--json` the two differ: nothing at all, or `[]`. Put `--json` last, because a pattern after it
  is taken for the name of a file to write.
- **A test file only registers tests while it loads.** What costs time or makes files, such as `evalWorkspace()`, belongs into
  `beforeAll`. A print on load does no harm: it goes to stderr. That is the work of `src/default-reporter.ts`, because in
  Vitest 2.1.9 such a print ended the whole list. The file says when it can go.
- `eval:repeat` and `eval:benchmark` count the tests this way before the first session. If they cannot be counted, for example
  because a file does not load, the command prints the reason, starts nothing and ends with exit code 1. If nothing matches, it
  says so and starts nothing. The number is one of tests. How many sessions they open shows only when they run: a unit
  test opens none, a judged case more than one.
- **Only the skill and the agent tier have a baseline.** Their sessions get the artifact in the system prompt, and
  `EVAL_CONFIG=baseline` leaves it out. What is left is no bare model: for a skill a session without tools and without the
  skill's text, for an agent one with the same tools, skills and other agents as its candidate. Any other session runs with the
  plugins on disk, where the variable takes nothing away. So under `baseline` the harness refuses such a test instead of
  recording it under a wrong name, and does so before its session where it can:

  | | The name of a test shows that it has no baseline | The name does not show it: a workflow session in a suite `skill:…` |
  |---|---|---|
  | `eval:repeat` | nothing is started, exit code 1, the label stays free | the series starts, and this test fails without a session or a record. `INCOMPLETE` if at least one other test has a counted rate, or else `NO RESULT`. The label is taken once the series is saved |
  | `vitest run` | a retrieval or workflow test, or a probe of `sandbox-write.eval.ts`, fails without a session or a record, exit code 1. The skill and agent tests of the selection run all the same | the same |

  So `eval:repeat -n 1` stops a mixed selection before it costs anything, but only one whose names show it. To go on, narrow the
  selection as below or unset the variable. For `eval:repeat` the latter helps with retrieval and workflow tests only, since it
  takes no others. A refused probe of `sandbox-write.eval.ts` says nothing about the sandbox. The other safety suite,
  `memory-isolation.eval.ts`, starts its sessions itself and leaves no record: run directly, it works under `baseline` as without
  it. `--label baseline` only names a file and chooses no configuration.
- **A record has the configuration of its process and no other.** `record()` refuses `config` in `extra`, whatever its value.
  It refuses two more keys there: `toJSON`, which would replace the whole row in the ledger, and `definitionLeftOut`, an
  internal mark.
  Under `baseline` it also refuses the record of any session that `skillTask` or `agentTask` did not start, for example of a test
  that calls `runClaude()` itself. Such a session has run by then and may have cost something.
- **`eval:benchmark` takes tests of the skill and the agent tier only**, because no other has a baseline. The command goes by the
  outermost suite of each selected test in an `*.eval.ts` file, `skill:<name>` or `agent:<name>`. If the selection holds
  anything else (retrieval, workflow, a test without a known tier, a unit test), it starts nothing, says what it found and ends
  with exit code 1. It never leaves tests out by itself. The suites of a skill hold several tiers, so a path alone is not enough
  there: add `-t "^skill:"`. `-t "^agent:"` and `-t "^(skill|agent):"` work the same way, and so does any other filter that
  selects nothing else. Measured on Windows with pnpm 11.7.0: all three arrive unchanged from Git Bash, and from PowerShell
  through `pnpm.ps1`. Where PowerShell starts `pnpm.cmd`, `-t "^(skill|agent):"` ends with an error of cmd at the `|`, and
  nothing starts.

- **`eval:repeat` takes the evals of all four tiers, and nothing else.** Under `EVAL_CONFIG=baseline` it takes only those that
  the list shows as skill or agent (above). It goes by the records of its tests, and only an `*.eval.ts` test in an outermost
  suite `skill:<name>`, `agent:<name>`, `retrieval:<name>` or `workflow:<name>` is known to leave one. If the selection holds
  anything else (a unit test, one of the two safety suites, an unknown tier), it starts nothing, says what it found and ends
  with exit code 1. Run such tests with `pnpm vitest run`.

`src/vitest-list.test.ts` compares the list of everything with what the files register when they are loaded without Vitest.
`src/run-vitest.test.ts` checks that `eval:repeat` and `eval:benchmark` count the selected tests before running them and reject
a selection if the list shows an unsupported tier. `src/tasks.test.ts` checks the baseline request, and
`src/records/record.test.ts` checks which records are refused. None of these tests needs a model.

### When a benchmark is complete

`eval:benchmark` announces tests × runs × 2 configurations, and says at the end, before any number, whether it got them:

| Status | Exit code | When |
|---|---|---|
| `COMPLETE` | 0 | every selected test has a verdict in every run of both configurations, and all of them are in the lift |
| `INCOMPLETE` | 2 | there is a lift, but something is missing from it, a test took part that was not selected, or a record contradicts its process |
| `NO RESULT` | 1 | there is no lift, which is not a lift of zero. The reason stands beside it |

PASS, FAIL and the sign of the lift do not matter: a benchmark in which everything failed is complete. If nothing was
started, the exit code is 0 for a pattern that matches nothing and 1 for everything else: a list that failed, a test
without a baseline, a wrong `-n` (it takes a whole number, 1 or more).

- **It goes by the full name of each test in each vitest process**, held against the list made before the first run. A
  second row of one test (`--retry`) makes up for no other test and no other run. So two selected tests with one full
  name are refused before the start. A test that appeared after the list was made is named, is in no number, and leaves
  the benchmark `INCOMPLETE`.
- **One rule says which rows count**, for the stop, the status and the lift: those of the series' own processes, of a
  selected test (`testId`, so `e:/…` and `E:/…` are one), and of the configuration that the process was started in. A
  row that says another configuration than its process counts for neither, is named with its run, and the benchmark is
  not complete.
- **A missing record is not a FAIL.** Why it is missing is not known for certain. The console shows how vitest ended and
  the error it gave for that very test, or for the suite or the file around it, and says which. Error attribution relies
  on Vitest's console output. Test and suite names should be single-line: a line break in a name can cause an error to be
  attributed to another test with the same first line. This affects only the quoted diagnostic. It does not affect the
  benchmark status, missing-record counts or lift. All of vitest's output of that run is kept as
  `vitest-<configuration>-<run>.log` beside the report. Vitest's own exit code decides nothing: it is 1 for an ordinary
  FAIL as well.
- **A run that cannot be started is a run without records**, and its reason is in the report (`error` in
  `completion.runs`). The other runs count. It is not started again.
- **The baseline is not started if no lift is possible any more**: after all candidate runs there is no verdict, or none
  in a skill environment that can be compared. The message says which. Nothing is run again by itself.
- **The report is written in every case once the series began**, in `results/benchmarks/<time>/`. `completion` in
  `benchmark.json` has the status, the tests selected, recorded and compared, the verdicts expected and received, what
  is missing and in which run, and how each vitest process ended. A report without this field is older than the rule,
  and does not say whether it is complete.
- **`COMPLETE` is as good as the rows.** A session that was not measured (refused by the API, broken off, or one that lost an agent
  it had started) leaves a row without a verdict, so the benchmark is `INCOMPLETE` or has `NO RESULT` (*When a session gives no
  answer*). An empty answer that is a FAIL has a verdict and leaves no gap: it counts in the lift and fits `COMPLETE`. A report made
  before 2026-12-26 can say `COMPLETE` over sessions that the API refused, and its lift, 0 or not, then says nothing. The same
  holds for lost agents in a report from before `src/runtime/nested-agents.ts`. One from before `empty_final_message` can hold a
  verdict of the judge, PASS too, on an empty answer.

`src/records/completion.test.ts` holds the rules, `src/run-vitest.test.ts` the exit codes with a stand-in for vitest,
and `src/ledgers.test.ts` one benchmark with the real vitest in which a test dies. No model in any.

### When a series is complete

`eval:repeat` announces tests × runs. It answers three questions apart, before the rates, in the console and in the saved file:

| Question | Answer | Exit code |
|---|---|---|
| Did it measure what it announced? | `COMPLETE`: every selected test has a verdict in every run, and all of them are in the rates | 0 |
| | `INCOMPLETE`: there are rates, but something is missing from them, a test took part that was not selected, or a record contradicts its process | 2 |
| | `NO RESULT`: no test has a rate, which is not a rate of zero. The reason stands beside it | 1 |
| Did a skill never engage at all? | the activation floor is broken ([below](#reading-activation-results)). It goes before 0 and 2, and the status stays beside it | 3 |
| Did the tests pass? | the rates. PASS and FAIL never change the exit code, nor does vitest's own | |

If nothing was started, the exit code is 0 for a pattern that matches nothing and 1 for everything else: a list that failed, a
test that leaves no record, under `EVAL_CONFIG=baseline` a test that has no baseline, two tests of one full name, a label that
is taken, or a wrong value. `-n`, `EVAL_REPEAT_MAX` and `EVAL_ACTIVATION_FAIL_N` take a whole number in digits, 1 or more: no
sign, space, point or exponent, and no leading zero. `-n` (or `--times`, which is the same setting) and `--label` can each be
given only once, whatever the values. All of this is checked before the first session. So what stands after
`eval:repeat … &&` runs after a complete series, and also after an empty selection, which is 0 as well and saves nothing.

- **The rules are those of the benchmark** (above): tests are held against the list by their full name in each vitest
  process, `--retry` makes up for no other test, a run that cannot be started is a run without records and the others go
  on, and nothing is run again by itself. A verdict from another skill environment than that of the rate leaves the series
  `INCOMPLETE`.
- **A label is used once.** If anything has the name `results/repeat-<label>.json`, nothing is started: take another
  label. If such a file appears while the series runs, it is not overwritten either. A series that could not be saved ends
  with exit code 1 and `NOT SAVED`, and the command says under which ids `results/records.jsonl` has its rows, if it left
  any. The file is written under another name and then linked to its own, so the results have to be on a file system with
  hard links (not FAT or exFAT).
- **With `--label`, and if it can be saved, the file is written whatever the status**, also for `NO RESULT`. Without a label
  there is no such file. `exit_code` is that of the command. `completion` has the status, the tests selected, recorded and rated, the verdicts
  expected and received, what is missing and in which run, and how each vitest process ended. `activation_floor` has the
  threshold and each case it concerns, with its engagements and measurements. What vitest said in a run with a missing
  record is in `results/outputs/<invocation_id>/vitest.log`.
- **`activation_floor.status` is `not_judged` where the data do not suffice**, and that is not `met`: too few
  measurements, a list of skills that is not confirmed, no usable result of the activation model in this series, or a
  selected test without a record, of which nobody knows whether it has a floor. Records of another model are no evidence
  for either answer.
- **The console names every selected test that left no record in the whole series.** Of the other gaps it shows ten; the
  file has them all.
- **A file without `completion` is older than the rule.** `eval:delta` shows the status of both series and says
  `completeness not known` for such a file. Its numbers and its exit code do not depend on it.
- **`COMPLETE` is as good as the rows.** It says that every selected test has the verdicts it needs in every run. It does
  not say that every attempt left one: with `--retry` a second attempt makes up for a first without a verdict. Nor that
  every verdict is sound: an answer cut at the turn cap or the token limit is judged like a whole one. A series from before
  `src/runtime/nested-agents.ts` can also hold verdicts of sessions that lost an agent, and one from before `empty_final_message`
  verdicts on empty answers.

`src/records/repeat-completion.test.ts` holds the rules, `src/run-vitest.test.ts` the exit codes and the files with a stand-in
for vitest, `src/save-new.test.ts` how a file is saved, and `src/ledgers.test.ts` a series with the real vitest in which a test
dies. No model in any.

### Environment variables

| Var | Default | Meaning |
|---|---|---|
| `EVAL_MODEL` | `claude-haiku-4-5` | model under test for the judged tiers |
| `EVAL_ACTIVATION_MODEL` | `claude-sonnet-5` | model for activation cases only (see below); an explicit `EVAL_MODEL` replaces this default |
| `EVAL_JUDGE_MODEL` | `claude-sonnet-5` | judge (stronger family to soften self-preference) |
| `EVAL_MAX_TURNS` | `8` | default turn cap per session |
| `EVAL_CONFIG` | `candidate` | `baseline` = don't inject the artifact (benchmark). Works for the skill and the agent tier; a test of any other is refused ([why](#what-a-pattern-selects)) |
| `EVAL_SKILL_REFS` | `0` | skill tier injects SKILL.md only; `1` also injects every `references/*.md` **and** registers the two index-shaped suites' content cases. Recorded as `skill_refs`, beside the number of these files, `skill_ref_files` ([what compare makes of it](#reading-activation-results)) |
| `EVAL_SKILL_LISTING` | `full` | room for the list of skills: `full` fits every description, `cli` leaves the CLI's own limit (see *The skill list of a session*) |
| `EVAL_PLUGINS_DIR` | `../plugins` | another revision of the plugins to put under test |
| `EVAL_EFFORT` | unset | Reasoning effort requested for the model under test (`low`…`max`). With no explicit request, a standard SDK session uses the model's default. Injecting an agent's definition does not apply its frontmatter. Under `EVAL_AGENT_RUN=subagent`, this setting overrides the agent's effort. A row can record the requested level in `effort` and the level reported by the CLI in `effort_used`. Either field can be absent. The SDK can silently lower an unsupported level. `eval:compare` compares A with B for each shared case (see *Other conditions of a result* below). |
| `EVAL_AGENT_RUN` | `injected` | agent tier: `subagent` = the CLI starts the agent with its declared model, effort and `skills:` (see *Agent tier and a real run*) |
| `EVAL_AGENT_TIME_LIMIT_MS` | `780000` | when such an agent is stopped. It has to leave the judge time within the 900 s of a test |
| `EVAL_BACKEND` | `subscription` | `openrouter` = route inference via OpenRouter |
| `OPENROUTER_API_KEY` | — | required when `EVAL_BACKEND=openrouter` |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api` | point at `http://localhost:4000` for the LiteLLM proxy |
| `EVAL_RUN_ID` | generated | the name of the run (`run_id`), for several processes at once if you like. Which process wrote a row is `invocation_id` (see *Whose row is it*) |
| `EVAL_RESULTS_DIR` | `results` | another folder for everything a run writes and the tools read, for example a copy of the ledgers |
| `EVAL_KEEP_TEMP` | — | `1` = the run leaves its temporary folder and prints where it is (see *Temporary folders*) |
| `EVAL_QUIET` | — | suppress per-run trace/verdict output |
| `EVAL_REPEAT_MAX` | `5` | ceiling `eval:repeat -n` is capped to. A whole number in digits, 1 or more |
| `EVAL_ACTIVATION_FLOOR_N` | `2` | shortest series a zero is reported on |
| `EVAL_ACTIVATION_FAIL_N` | `5` | shortest series a zero **fails** the run on. `eval:repeat` takes a whole number in digits, 1 or more |
| `EVAL_REPEAT_WARN_SESSIONS` | `12` | `eval:repeat` warns when tests × runs is more than this. That is an estimate of the model sessions (see *What a pattern selects*) |

### Reading activation results

A positive activation case is marked `indicative`: a model may legitimately do the work inline
instead of invoking the `Skill` tool, so **one miss never fails the suite**. That makes the raw
pass/fail useless on its own — "engaged 4 times in 5" and "never engaged once" both show up as a
green suite. Two things close that gap:

- Every run ends with an **activation summary**: per case, how often the skill engaged this run and
  across every row recorded for the same activation model (below) with the same skill list. Negatives are shown with their
  polarity folded in, so *not* engaging reads as the pass. It reports; it never fails a run.
- `eval:repeat` enforces the **activation floor**: an indicative positive that has **never** engaged
  ends it with exit code 3. The verdict is computed over the case's whole recorded **lifetime** at the current activation
  model, over rows with the same skill list, confirmed complete (at least `EVAL_ACTIVATION_FAIL_N`), not
  over the series you just ran. Of the rows of that series it takes those that count (*When a series is complete*), and a case
  without a verdict of that model in it is not judged. A row that names no model is no evidence for any.

The activation model is `EVAL_ACTIVATION_MODEL` if it is set, otherwise `EVAL_MODEL` if that is set, and otherwise
`claude-sonnet-5`. So a floor under `EVAL_MODEL=claude-haiku-4-5` alone is that of haiku, with the history of haiku.

Judging the lifetime is what makes the gate worth trusting. A skill that engages 1 run in 17 —
measured, `onion-architecture`, whose workspace `CLAUDE.md` routes most architectural questions
away — produces an all-zero series of 5 about 73% of the time. Failing on that would make the gate
noise, and a gate that cries wolf gets ignored, which is how an invalid case survived unnoticed for
the life of the repo. "Not once, ever" is a different claim, and it is the one worth blocking on.
The activation summary still flags a zero in the current run from `EVAL_ACTIVATION_FLOOR_N`, marking
it as a miss rather than a verdict when the lifetime disagrees. After a changed description that lifetime is short
again, so for a skill known to engage rarely run more than five before believing a zero. On the default activation
model none is known: 181 of 181 recorded positives engaged.

When the floor trips, suspect the **case** before the skill. The prompt may name a path that does
not exist in `workspace-template/` (a skill cannot engage on a missing file, and the model is often
obeying the skill's own gate by refusing), or that workspace's `CLAUDE.md` may route the question
elsewhere. `results/outputs/` holds the trace that settles it.

### Why activation runs on a stronger model

Activation asks whether a skill gets **selected**, which is a judgement task. The choice was made on the
rows recorded at `claude-haiku-4-5` until August 2026: framework- and version-specific skills engage in **every** run
(`react-best-practices` 11/11, `react-testing-library` 9/9, `fastify` 4/4, `next` 4/4,
`workflow-retro` 6/6), while broad foundational ones sit at **11-32%** (`security` 12/37,
`typescript-expert` 3/13, `run-plan` 5/27, `onion-architecture` 2/18). A miss was a median of **967**
output tokens with no tool calls at all in 29 of 78 misses, the model writing a full answer instead of
consulting anything. On the `security` pair haiku scored **4/20** correct outcomes and sonnet **10/10**.

**What that does not show is why.** This page used to say that one variable had changed and that the reds
measured the model. But haiku has 200k tokens, so it may have had the names without the descriptions, and
sonnet had them all. No transcript of those runs is left, and the cause of those failures stays unproven. A
repeat on 2026-12-24 (haiku, same day, same cases, the list confirmed in every session) cannot settle it
either:

| `security` pair, haiku | description visible | engages on the app review | stays out of the VPC question |
|---|---|---|---|
| `full` | 3 of 3 sessions | 1/3 | 3/3 |
| `cli` | 0 of 2 sessions | 0/2 | 2/2 |

Too few runs for a rate. What can be read from the replies: with the description, all three runs on the review
named the skill, and the two misses ended before calling it, one at the turn cap, one asking for code that the
workspace does not have; without it, neither run mentioned the skill. The old false activations (9 of 10 on the
VPC question) did not come back in either mode.

`EVAL_ACTIVATION_MODEL` still defaults to `claude-sonnet-5` for this tier only. Two reasons it is safe
here and not for the rest: activation runs **no judge** (its cases have no `practices` — the verdict
is the trace), so a stronger model cannot create the self-preference that `EVAL_JUDGE_MODEL` exists
to avoid; and activation is the cheaper half — 26 short cases that early-stop on engagement, against
51 judged quality cases with 4k+ token outputs. Raising `EVAL_MODEL` itself would put the model under
test in the judge's own family for all 51.

Two consequences worth knowing. The floor and the summary pool history **per model** (and per skill list), so switching
this makes them start from n=0 on the new model — the gate stays quiet until a case has
`EVAL_ACTIVATION_FAIL_N` rows on it. And a red in the judged tiers is still worth a
`EVAL_MODEL=claude-sonnet-5` probe before you treat it as a content gap: `security`'s NoSQL
operator-injection miss is 1/8 on haiku and 3/3 on sonnet.

Activation cases **hard-block subagent spawning**, and must keep doing so. A dispatched subagent
preloads paved-path skills in its own frontmatter and its file reads land in the *parent* trace, so
`skillEngaged` would report an activation the session never performed — measured: `architecture-
reviewer` preloads `onion-architecture` and turned a true zero into an apparent engagement. Because
`bypassPermissions` ignores an allow-list, this only works through `disallowedTools`.

`eval:compare` reads `records.jsonl`, so it **can** see an activation flip. `results/history.jsonl`
stores the **vitest state**, where an indicative miss is deliberately a `pass`, which is why compare
no longer uses it as its outcome source — measured divergence at the time of the switch:
`mermaid-diagram` 1/4 in records against 4/4 in history.

Because a flip between two single runs is weak evidence, compare classifies each one against the
case's **pooled lifetime rate**, and flags only flips that depart from that norm. The rate is taken over the scored rows
with the same model, configuration (`candidate` or `baseline`) and requested effort as result B, the second result in
the comparison, with a skill list that compares and, in the skill tier, with the same payload (below); what the other cases
of its run used does not matter. A nonempty sample includes B itself. Rows with the same known partial list can count
together when the rest of the recorded environment matches. For partial lists, `full` and `cli` stay separate even with
the same `skill_listing_id`. If B's recorded environment cannot be compared even with itself, B has no rate. Adding new
runs alone cannot give it one.

For a flip with at least one such row, and no session error marked at B, the rule is: B is flagged when at most 10% of the
rows ended as B did. B is one of them, so this takes at least 10 rows. A flip stands in one of four groups:

- **regressed**: B failed where at least 90% passed. **improved**: B passed where at most 10% did. Either is one unusual
  result. It proves neither that the version got worse or better, nor what the reason is.
- **not enough history**: B has fewer than 10 such rows, or none (`unknown, no comparable rows`). The rule can flag no
  flip there.
- **within known variance**: at least 10 rows, and not flagged. At 12/37, for example, both verdicts occur in more than
  10% of the rows. The name is a convention. The rule cannot tell whether the results reflect ordinary variation or a
  change between versions.

The last two are visible, but not counted. An older result with the mark `[session errored, not a bad answer]` is never
flagged, also at 9/10. It stands in one of them by its number of rows, and says nothing about the quality of an answer.

Rows recorded after B count as well. Suppose B is the only failure in a sample of five (4/5, *not enough history*).
Starting from that sample, five more comparable passes give 9/10 and *regressed*. Five comparable failures instead give
4/10 and *within known variance*.

`pnpm eval:repeat <pattern> -n 5` checks the current checkout. It does not switch to A or B. Read its pass rate, its coverage
and its status together ([above](#when-a-series-is-complete)). Five planned runs need not give five verdicts.
`EVAL_REPEAT_MAX` can allow fewer, and 0/0 is no rate. Comparing A and B once more does not show why they differ.

The two results of a case can also come from two models. Compare says so by case and not by run, because a run has no single
model: activation cases have their own. A warning counts the shared cases concerned, names them if the others are not
concerned, and marks their flips. It changes no verdict, and it does not say that the model made the difference: two runs
cannot tell the effect of the model from that of the change. A case is called by its file and label, and by more of its
nodeid if another shared case would have the same name.

What a row proves about its model is limited. For standard sessions, `model_used` identifies the model or models that answered
on the main thread. With `EVAL_AGENT_RUN=subagent`, it identifies the model of the evaluated agent. For model warnings,
`model_used` takes precedence over `model`, which records the requested model. Without `model_used` the full ID that was asked
for is taken for the model; that is a rule for older rows and no proof. No name, an alias alone (`opus`) or several models in
`model_used` leave the model *unconfirmed*, neither the same nor different. An ID with a date and the same ID without one are
one model, two dates are two.
The lifetime rate still matches the requested `model`. For subagent runs, `model_used` also contributes to the environment
comparison and can therefore affect the lifetime sample.

In the skill tier two results can also differ in the **payload**: `SKILL.md` alone, or with its `references/*.md`
(`EVAL_SKILL_REFS`). Compare says so in the same way, by case: *different* if the skill had references and the flag was
another, *unconfirmed* if a row does not prove enough. It says nothing where the flag changes nothing: for a baseline, in the
other tiers, for a skill without references. What the files say, and how many there are, is no condition of the run but the
thing under test, so two versions of a skill compare as long as the flag was the same.

Whether a skill had references is on the row: `skill_ref_files` is the number of files that the flag adds or would add,
counted in the plugins under test when the skill was injected, with either value of the flag. `0` means none, and an absent
number is not `0`. Rows recorded before the number was introduced do not have it. For them the commit is asked, if the run
began on a clean tree and the row has no `plugins_digest`; a dirty tree can have held anything, and today's files prove nothing
about an old run. The commit has to be in the clone, its ID has to stand for that one object, and it has to hold the skill's
`SKILL.md`. A row recorded before `skill_refs` was introduced has the payload its commit leaves possible, or none that is
known. A value that the field cannot have (`"true"`, `-1`) is no proof either, and is read as an absent one.

A lifetime rate is of one payload, that of result B. A row of a skill without references counts at either setting, as both
give the same text. A row whose payload is not known counts for no other result. Its own rate is taken over itself and the
rows of a skill without references, as those fit whatever it was. With enough of them its flip is judged like any other: ten
such passes and its own fail are 10/11, *regressed*. Without them it has too few rows and is *not enough history*.

`history.jsonl` says what vitest saw, and compare reads it for one thing: why a case has no score. **Failed without
a record** means exactly that: the test had announced a record, vitest saw it fail, and the same process
(`invocation_id`) saved none. At which step is not known from the ledgers: the session may have died, or a finished
verdict may not have been written. Everything else has its own name: the judge gave no verdict, skipped on purpose, no result
in vitest, several records of one case. A run with older rows, or without a history (`eval:repeat` and
`eval:benchmark` pass `--reporter=dot`, which replaces the configured reporters), is reported as not known, and so is a
process whose two ledgers do not name the files alike, for example because vitest ran from `evals/plugins`. A bespoke
test that calls `record()` is registered with `recordedTest`, or its failure stays unexplained.

#### Other conditions of a result

Effort, configuration, the way an agent was run and the skills a session was shown are compared in the same way: by shared case,
with the cases named if only a part is concerned, and with a mark at each flip in all four groups. A row without a verdict, a
case with several rows and a case of one run have no part in it.

| Condition | Different | Not known |
|---|---|---|
| effort | The two reported levels differ. If either report is missing, two different named requests count as a difference in requests. | Only one row names a request and at least one report is missing. A lone report also leaves effort unknown if it conflicts with a shared request or both rows used defaults. |
| configuration | `candidate` against `baseline` | a row names none |
| agent run | injected against `subagent`, or two CLI versions of a real agent | both runs use `subagent` and at least one CLI version is missing |
| skills | the source, complete or partial, the limit of a partial list, the text of a partial list, the description under test there or not, or a list against none by design | no list on record, unknown visibility, no usable list ID, or a missing detail that prevents comparison |

Two reports take precedence. For example, `xhigh, reported high` and `high, reported high` give no effort warning.
`default` means the row has no named request. With no reports, matching requests (including two defaults) count as equal by
convention. With just one report, matching requests count as equal only if both name the reported level. Two defaults and one
report therefore give `effort unconfirmed`.

For the skills, compare shows the environment of a row: `project/complete#aaa`, `plugins/cli/partial#aaa+target`, `no-skills`, or
`unrecorded` for an old row. `#` is the ID of the text of the list, `~` one made of the revision of the plugins and the missing
descriptions. Two different `~` can stand for one text, so they never prove a difference. `+target` and `-target` say whether
the description under test was in the list of an activation case. If only one row says so, that is *unconfirmed* unless something
else is proven to differ. For two complete lists the text counts as such a difference only if one of them is `-target`: a complete
list without the description under test is not a confirmed one.

Two confirmed complete lists with other texts are no other condition, since descriptions are part of what is under test. Compare
prints a note without a mark, and says that the texts differ only where both have a `#`. That can be their order alone.

**A mark is about the pair, a group is about B.** A mark says that the two results differ in a condition, or that this is not known, so
that the pair does not isolate the change. It does not say that the condition made the difference, and it does not say that A is
outside the sample of B: the lifetime rate goes by the *requested* model and effort. `opus` and its full ID can be one model without
a mark and still have two samples. One requested effort with two reported levels has a mark and, for injected sessions, one sample.
No mark means that none of the comparison rules called for one. It does not prove that all conditions were the same.

The Git note requires at least one case with a result in both runs. Each run must record exactly one known SHA, and the two must match.
It says which runs report uncommitted changes. The separate `plugins under test` line appears when the sets of recorded plugin
digests differ. Both messages use all rows, including those without a verdict. They establish neither identical versions nor a
cause for a change. Swapping digests between cases leaves the sets unchanged.

### Optional: cheap models via the LiteLLM proxy

The Agent SDK speaks only the Anthropic wire protocol, so non-Anthropic models need a
translating proxy for the tool tiers. `pnpm proxy:up` (Docker) starts LiteLLM on
`localhost:4000` accepting both Anthropic and OpenAI formats; then set
`EVAL_BACKEND=openrouter`, `OPENROUTER_BASE_URL=http://localhost:4000`, and pick any
OpenRouter model as `EVAL_MODEL`. Content-only calls go to OpenRouter directly (no proxy
needed).

## Safety

- Sessions run with `bypassPermissions`, so tool grants are the only guard: `workflowTask`
  allows only read/plan tools and **hard-blocks** `Write`/`Edit`/`Bash` via `disallowedTools`;
  `agentTask` strips mutating tools from an agent's frontmatter grant.
- Tool tiers run inside the throwaway temp workspace, not this repo.
- Sessions that are granted no tools (the skill tier and the judge) get `tools: []`, which removes
  them. `allowedTools: []` alone does not: under `bypassPermissions` it means every tool.
- No session sees the auto-memory of whoever runs the evals: `runClaude` sends
  `settings.autoMemoryEnabled: false` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. `settingSources: []`
  alone does not keep out `~/.claude/projects/<cwd>/memory/MEMORY.md`, and the skill tier and the
  judge start in this repo. Pinned by `src/runtime/no-memory.test.ts`; `memory-isolation.eval.ts`
  plants a canary memory and checks that a session without the isolation sees it and a harness
  session does not. Rows recorded before 2026-12-18 may carry the maintainer's memory.
- On the subscription backend, any `ANTHROPIC_API_KEY` in the environment is removed from the
  child process so eval runs never silently bill API tokens.

## Case shapes (quick reference)

- **Quality case** (skills/agents): `prompt` + `practices[]` (judged) + optional
  `grounding[]` (cheap gate; a slot may be an array of alternatives) + `threshold` +
  optional `disallowedTools[]` (hard-blocked on top of the tier's own guard — an agent that
  declares `Agent` really does spawn subagents here, and their reads land in the parent
  trace; see the `brainstormer` suite).
- **Workflow case**: discriminated union — `dispatch` (expect a subagent), `activation`
  (skill engages / must NOT engage; positive cases may be `indicative`), `trace` (several
  expectations in one session), `contrast` (treatment vs empty-dir control).

See `src/dsl/case.ts` for the exact types, and the migrated suites under `plugins/` for
worked examples.
