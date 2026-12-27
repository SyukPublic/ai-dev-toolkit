# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Identity

**AI Agentic Development Toolkit** — a Claude Code plugin marketplace, ported from the
`dev-digest-ai-marketplace` repository and rebranded. The content, eval harness, and
authoring rules carry over unchanged; only the naming differs.

The marketplace `name` is `ai-dev-toolkit`, deliberately identical to the GitHub repo slug so
`add` and `install` read consistently:

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
/plugin install <plugin-name>@ai-dev-toolkit
```

"AI Agentic Development Toolkit" is a **display name only** — it appears in `README.md`, the
site chrome (`site/src/layouts/Base.astro`), and page titles, never as the manifest `name`.
Renaming `name` after a public release breaks existing installs and requires a `renames`
entry (see `docs/RELEASES.md`).

Nothing named `dev-digest` should reappear anywhere. If you port further material from the
old repo, rewrite `dev-digest-ai-marketplace` → `ai-dev-toolkit` and
`Dev Digest AI Marketplace` → `AI Agentic Development Toolkit` before committing.

## What this repository is

A [plugin marketplace](https://code.claude.com/docs/en/plugin-marketplaces), not an
application. There is no root package manifest and no root build — `evals/` and `site/` are
independent Node projects, and `plugins/` is content (Markdown + JSON) consumed by Claude
Code, not compiled by anything.

```
.claude-plugin/marketplace.json   catalog: name, owner, metadata.pluginRoot, plugins[]
plugins/<plugin-name>/            the shipped product (one trust unit per plugin)
evals/                            behavioral eval harness (vitest + Claude Agent SDK)
site/                             Astro catalog site → GitHub Pages
scripts/                          release automation (prepare-release, tag-releases, rollback)
docs/                             PLUGIN-GUIDELINES, RELEASES, SECURITY, DEPENDENCIES, COMPATIBILITY
```

### The nine plugins and how they compose

`engineering-paved-path` (8 stack skills) and `research-tools` (`researcher` +
`brainstormer` agents) are leaves. `architecture-review` (`architecture-reviewer` agent)
depends on the paved path.
`sdd-engineering` depends on all three and is the workflow layer: agents `spec-creator` →
`implementation-planner` → `implementer` / `test-writer` / `plan-verifier`, orchestrated by
the `run-plan` skill, with `workflow-retro`, `engineering-insights`, and `mermaid-diagram`
alongside. `spec-importer` is the second way in: it takes an EXISTING external specification,
keeps it byte for byte under `docs/specs/sources/<source-id>/`, divides it along the source's own
roadmap, and writes *reference specs* (`Kind: reference`) that cite requirement IDs and never
restate them. Everyone who reads such a spec resolves the IDs through the `imported-spec` skill,
whose `scripts/spec_package.py` is the deterministic half (staging, checksums, ID index,
coverage). Change that script only together with its `--self-test`.
The `agent-work` skill keeps the state of the work in the host project's `.agent-work/` (context,
policies, and per task plan, status, decisions, verification, handoff), so that another person or
another AI tool can continue without the chat. It is **optional**: nothing creates the directory
unasked, and every component behaves as before without it. Its `templates/project/README.md` is the
contract other tools read, so it must not name this plugin, its skills or Claude Code.
`scripts/agent_work.py` (also with a `--self-test`) creates files and checks that no status claims
more than was done; it imports the ID parser of `imported-spec`.
`dataplane-engineering` (`dpdk-dataplane-engineering` skill, `dataplane-reviewer` agent) is a
standalone leaf for a different stack — C/C++ packet processing with DPDK. Nothing declares a
dependency on it and it depends on nothing; `implementation-planner`, `implementer` and
`test-writer` load its skill by name for DPDK code **if it is installed**, and go on without it
otherwise; `plan-verifier` does so for requirements whose verdict turns on what DPDK guarantees, after its
checklist is finished, and its audit never replaces the packet-path review. `run-plan` spawns its read-only `dataplane-reviewer` (which preloads only that skill) for
changes to packet-path behaviour the same way (what the change does decides, not the file's path), and
reports the review as not run when the plugin is missing; another executor takes it over only with the
owner's consent or a project policy. It ships four read-only
helper scripts under `skills/<name>/scripts/`, invoked through `${CLAUDE_SKILL_DIR}`, and no hooks
or MCP servers. It supports DPDK 25.11 (the baseline) and 26.11; `scripts/dpdk_versions.py` is the
one machine-readable record of how they differ (the scanner and the calculator import it, its
`--self-test` checks `references/versions/compatibility-matrix.md` against it), and it resolves the
target version, stopping on any conflict between the sources. Every `c` / `cpp` block in its
`references/` must compile against both installs, and `tests/run.sh --prefix <install>` (compile
checks, vdev tests, negative compiles with controls, ThreadSanitizer tests that must report the
expected race and only it) must pass on both, with GCC 14 and with Clang 18: the WSL distro has them
in `~/dpdk/25.11` and `~/dpdk/26.11`. A third install, `~/dpdk/25.11-stdatomic` (25.11.4 built with
`enable_stdatomic=true`), must pass too; there C++ that fails only on `rte_stdatomic.h` is reported
N/A behind a checked fact, never as passed.
`cpp-engineering` (`cpp-style` skill) is the other standalone leaf: general C++ style, targeting C++20,
used by the same three agents in the same optional way, and by `plan-verifier` for requirements whose verdict
turns on what C++ guarantees. The name carries no standard on purpose: moving
to C++23 must not rename the skill. The host project's rules outrank its defaults, and on a packet path
the DPDK skill outranks it. Every `cpp` block in its `references/` must compile with
`-std=c++20 -Wall -Wextra -Wpedantic -pedantic-errors` (GCC and Clang, all blocks of one file as one
translation unit) unless it is marked `BAD`, and cited rule IDs must exist in the C++ Core Guidelines.
Its tooling samples target LLVM 18 and must pass `--dump-config` / `--verify-config` there. It ships one
read-only helper, `skills/cpp-style/scripts/tidy_check.py` (clang-tidy on the project's own translation
units; exit 0 passed, 1 violations, 2 not run, never a pass): change it only together with its
`--self-test`, and run `--self-test --e2e --clang-tidy clang-tidy-18` in WSL after any change.
`python-engineering` (`python-style` skill) is the third standalone leaf: general Python style for
Python 3.12 and newer, used by the same three agents in the same optional way. `plan-verifier` does not name
it: that waits for the first real `run-plan` on a DPDK project (decided 2026-12-26). Its defaults are the
user's choices, partly against the sources (88 columns, not PEP 8's 79; name imports allowed, unlike
Google's guide). Every `python` block in its `references/`, saved as a file of its own under `tests/`
(where `tooling.md`'s per-file entry turns off `D` and `S101`), must run on 3.12 and 3.15 with
assertions on and pass `mypy --strict` and `ruff check` with the configuration of its `tooling.md`,
unless it starts with `# BAD`; every "newer than 3.12" claim must fail on the version before the one
named. An example of a failure path must also show that the failure arrives: a block can pass every
tool and still lose an exception.
`build-engineering` (`build-dependencies` skill) is the fourth standalone leaf: reproducible third-party
dependencies and build environments for CMake 3.28+ and Python 3.12+ (pinned sources and the check of
the target actually built, a dependency's options, venv provisioning that refuses what it cannot
identify, lock files and wheels per interpreter, environment reports with ABSENT / VALID / INVALID /
UNKNOWN). `cpp-style` and `python-style` point to it for dependency and environment tasks, if it is
installed (one line each, no requirement). `implementation-planner`, `implementer`, `test-writer` and
`plan-verifier` load it in the same optional way when the task's subject is a dependency or an
environment, never because a `CMakeLists.txt`, `pyproject.toml`, lock file or `.venv` is in the project.
Every "if it is installed" row of those agents follows one rule, written out in each: a skill that does
not apply is neither loaded nor mentioned; one that applies but is missing costs one line ("not
available", never "not installed"); only a project policy that makes it mandatory blocks the work that
depends on it. Every `cmake`, `python` and `bash` block in its `references/` starts with
`# file: <name>` (extracted and run by `skills/build-dependencies/tests/run.sh`) or `# fragment` /
`# BAD`; `run.sh` fails extraction otherwise. Run it in WSL after any change, with CMake 3.28.3 and
4.5.1 (`uvx --from cmake==<v>`; pass the binary path), CPython 3.12 to 3.15, `g++-14`, uv and
pkg-config: exit 0 passed, 1 failed, 2 not run. Its Python blocks pass `mypy --strict` and
`ruff check` (E,F,W,B,UP,SIM,I,S without S603/S607, 100 columns); its Bash blocks pass `shellcheck -s
bash`. Its examples and fixtures are synthetic and offline (local archives, `--no-index`, `--offline`):
no network URL in a fixture, and no claim about TLS from a `file://` test.
`verification-engineering` (`check-procedures` skill) is the fifth standalone leaf: scripts, run-books and
CI steps that judge something else, and what makes their PASS believable. `implementation-planner`,
`implementer`, `test-writer` and `plan-verifier` load it in the same optional way when the task's subject is
such a procedure, never because one is in the project; `python-style` and the DPDK skill point to it (one
line each, no requirement). SDD's own rules on evidence stay in `sdd-engineering` and work without it, so none of
them moves into the skill. The skill names no other plugin. It speaks of met / violated / no verdict; the names of statuses stay with the project and with
`sdd-engineering`, exit codes in Python with `python-style`, environments with `build-dependencies`.
Every `sh` and `bash` block in its `references/` starts with `# BAD: <name>`, `# GOOD: <name>` or
`# fragment`. BAD and GOOD of one name are a pair: `skills/check-procedures/tests/run.sh` runs both on the
same input, and the BAD one must give exactly the wrong verdict the text warns of. Its plan of named
checks is compared with the names that gave a result, and it checks its own summing-up first (a list that
was not made must never look like an empty one), so a new example needs its rows and its `setup_<name>`, and a new claim about a tool needs a row among the facts. Run it in WSL after any change
(exit 0 passed, 1 failed, 2 not run), then break one example and see it fail. A claim about a shell or a
tool names the version it was measured on; macOS was not measured.

Two composition mechanisms that are easy to miss when editing agent definitions:

- **Preloaded vs on-demand skills.** An agent's `skills:` frontmatter preloads a *core* tier
  always-on (`onion-architecture`, `typescript-expert`, `security`). The *surface* tier
  (React / Next.js / Fastify / testing) is loaded at runtime through the `Skill` tool only
  when the agent touches that surface. Moving a surface skill into `skills:` inflates every
  spawn's context — that split is intentional.
- **Cross-plugin skills are namespaced**: `engineering-paved-path:security`.

`docs/DEPENDENCIES.md` holds both graphs (declared dependencies + runtime composition) as
Mermaid. Claude Code resolves and installs declared dependencies automatically, so
`/plugin install sdd-engineering@ai-dev-toolkit` pulls in the other three. Two things this
depends on, both easy to break:

- Each `dependencies` entry must be a bare name string or `{ "name", "version" }`. The
  `"name@range"` string form is not supported and silently resolves as a plugin literally
  named `name@range`. The validator does not catch it.
- Ranges resolve against git tags named `<plugin-name>--v<version>` (**two** hyphens). The
  tag name is produced by `releaseTag()` in `scripts/lib/release-utils.mjs` — the single
  source of truth for both `tag-releases.mjs` and `rollback.mjs`. A single-hyphen tag is
  invisible to dependency resolution and disables the dependent plugin with
  `no-matching-tag`.

## Commands

Marketplace validation — the only thing CI enforces repo-wide:

```bash
claude plugin validate . --strict   # what .github/workflows/validate.yml runs
```

`--strict` promotes warnings to errors. Without it, a misspelled or misplaced manifest field
exits 0 and the plugin loads with that field silently ignored — so always run the strict form
locally too.

**This command needs Claude Code >= 2.1.222 to pass.** Every manifest carries
`metadata.minClaudeCodeVersion`, and `metadata` was only recognised in 2.1.222 — before that it
is an unrecognized field, which `--strict` turns into an error (measured on 2.1.220: one warning
per manifest, exit 1). That is an authoring-side floor only; a pre-2.1.222 CLI ignores the field
and loads the plugin normally. CI installs the CLI unpinned, so it is always above it.
`docs/COMPATIBILITY.md` holds the full matrix — user floor 2.1.143, contributor floor 2.1.196 for
the local-folder check — and the rule that a floor must name the feature that binds it.

Local end-to-end check of a plugin, from the repo root in a Claude Code session:

```
/plugin marketplace add ./
/plugin install <plugin-name>@ai-dev-toolkit
```

Release (see `docs/RELEASES.md` — merging to `main` **is** the release):

```bash
node scripts/prepare-release.mjs <plugin> <major|minor|patch>   # bump + changelog stub
node scripts/tag-releases.mjs --dry-run                         # manual fallback; CI tags automatically
node scripts/rollback.mjs <plugin> [--to <version>]             # roll forward past a bad release
```

Site (npm, `site/`):

```bash
cd site
npm ci
npm test        # test-index.mjs (index builder against test-fixtures/), test-links.mjs (links)
npm run dev     # rebuilds the index, then astro dev
npm run build   # rebuilds the index, astro build, then check-links.mjs on dist/
```

`npm run index` regenerates `src/data/index.json` by scanning `plugins/` and
`.claude-plugin/marketplace.json`. It **exits non-zero** on missing descriptions/versions or
duplicate ids, so a degraded catalog fails CI before deploy. It derives `lastModified` from
`git log`, so the Pages workflows check out with `fetch-depth: 0`.

The site shows README, CHANGELOG, SKILL.md, agents and commands, not `references/` or `docs/`. Links in them stay
written for the repository and for Claude Code (`CHANGELOG.md`, `${CLAUDE_SKILL_DIR}/references/x.md`): never change a
plugin's document for the site. `src/lib/markdown.js` turns each into a link to the page that shows its target, or to
the file on GitHub. A relative link or `#heading` without a target stops `npm run index`, and a dead internal link in
the built pages stops `npm run build`. GitHub has only what git tracks: `git add` a new file before a document links to it.

**Never regenerate `site/package-lock.json` with a plain `npm install` on Windows.** npm
resolves optional dependencies against the current platform and drops the Linux-only ones —
here the top-level `@emnapi/core` and `@emnapi/runtime`. Everything passes locally and then
CI dies on `npm ci` with `Missing: @emnapi/... from lock file`. Force the target platform
instead, and delete `node_modules` first so npm resolves from registry metadata rather than
from the installed tree:

```bash
cd site && rm -rf node_modules package-lock.json
npm install --package-lock-only --os=linux --cpu=x64 --libc=glibc
npm ci   # confirm it still installs on this machine
```

Evals (pnpm, `evals/`) — model-backed, **local/on-demand only, never in CI**:

```bash
cd evals
pnpm install

pnpm eval                 # everything (slow, consumes real sessions)
pnpm eval:skills          # content tier
pnpm eval:agents          # agent tier
pnpm eval:workflow        # workflow tier
pnpm vitest run plugins/engineering-paved-path/skills/security   # a single suite

pnpm eval:quality         # static SKILL.md checks, no model
pnpm eval:scaffold        # list artifacts / scaffold an eval trio
pnpm eval:repeat <pattern> -n 2 --label before   # stability across runs
pnpm eval:delta before after                     # per-practice diff of two labeled series
pnpm eval:benchmark <pattern> -n 5               # lift: with vs without the artifact
pnpm eval:compare                                # flips between the last two runs, vs each case's lifetime rate

pnpm typecheck            # the only eval-side check CI would run
```

Key env vars: `EVAL_MODEL` (default `claude-haiku-4-5`), `EVAL_JUDGE_MODEL` (default
`claude-sonnet-5` — a stronger family, to soften self-preference), `EVAL_CONFIG=baseline`
(skip artifact injection, for benchmarks), `EVAL_SKILL_LISTING=cli` (the CLI's own limit for the skill
list instead of one that fits every description), `EVAL_PLUGINS_DIR` (another revision of the plugins
under test), `EVAL_SKILL_REFS=1` (skill tier also injects
`references/*.md`, and registers the two index-shaped suites' content cases — off by default),
`EVAL_EFFORT` (reasoning effort, unset = the SDK default), `EVAL_AGENT_RUN=subagent` (agent tier: the real agent
instead of its injected definition), `EVAL_BACKEND=openrouter`,
`EVAL_MAX_TURNS`. Full table in `evals/README.md`.

**Every agent declares `model:`, most of them `effort:` and `skills:`, and the agent tier honours none of it by
default** — `agentTask` injects the definition as a system prompt, so that frontmatter is prose to the
session. Measure a red on the agent as it is declared before believing it: `EVAL_AGENT_RUN=subagent` has the CLI start
it, with the declared model, effort and preloaded skills, each confirmed per run. A run that cannot be confirmed, or
that ran out of time, is a `measurement_error`, never "did not use the skill"; there is no baseline in this mode. After
a change of an agent's frontmatter, of the SDK or here, run `pnpm vitest run src/runtime/run-subagent.test.ts` (the
real CLI against a stub, no model). Two `brainstormer` practices sat at 0/5 and 12/15
across five haiku series and three rule revisions, and both went ~perfect at the declared model
with no further wording change. Budget for it — that suite costs ~3x the tokens and 3-6x the wall
clock of a haiku run.

## Eval harness architecture

Four tiers, each isolating a different failure mode:

| Tier | Task | Measures | Mechanism |
| ---- | ---- | -------- | --------- |
| skill | `skillTask` | what `SKILL.md` itself teaches | `SKILL.md` injected as system prompt, **no tools** |
| retrieval | `runSkillRetrievalCases` | whether guidance in `references/` is **reachable** and applied | judged like the skill tier, but run against the on-disk workspace with tools, so the model must consult the skill and `Read` the reference itself |
| agent | `agentTask` | what the agent definition makes of a task | definition injected as system prompt (or the agent started by the CLI: `EVAL_AGENT_RUN=subagent`), plugins loaded as plugins, mutating tools blocked, runs from the workspace |
| workflow | `workflowTask` | routing, skill activation, subagent dispatch | real on-disk config loaded from the workspace |

The skill tier injects **`SKILL.md` only** — `EVAL_SKILL_REFS=1` adds every `references/*.md`, which
is more than production ever loads. That default matters because two skills ship a SKILL.md that is a
pure index (`fastify-best-practices`: 75 lines, 24 of them links, and `fp(` / `TypeBox` /
`response schema` occur **zero** times in the body; `next-best-practices`: 19 `See [references/…]
for:` blocks). Their reviews therefore live in the **retrieval** tier, and their content cases are
registered only under `EVAL_SKILL_REFS=1` — with the flag on, a retrieval-vs-content gap localises a
failure to retrieval rather than to the guidance. A retrieval prompt must never forbid tool use, and
needs a turn cap sized for `Skill` + `Read` (10, not the content tier's 4).

Scoring is two-stage: a deterministic **grounding gate** (`patternMatch`, substring slots)
runs first; the **LLM judge** (binary PASS/FAIL per practice, verbatim-evidence rule) runs
only if the gate passes. Cheap failures stay cheap. A session that ended without an answer (refused by the API, broken off,
or in a way the harness does not know) leaves a `measurement_error` and no verdict, while a refusal by the model itself is a
FAIL without a judge. So is a quality case whose session said nothing itself, and any other case whose session said nothing and
called no tool. What the CLI wrote itself is no part of a scored text (`src/runtime/session-end.ts`, table in `evals/README.md`).

A suite is a trio colocated with the plugin that ships the artifact:
`<name>.eval.ts` (registration) + `<name>.cases.ts` (prompts and practices) + `fixtures/`.
`pnpm eval:scaffold` puts them in the right place — mirror `plugins/` exactly. A skill that also
carries retrieval cases adds a fourth file, `<name>.retrieval.cases.ts`.

Two adaptations worth knowing before debugging a surprising result:

- The harness was designed for repos with `.claude/skills` / `.claude/agents`. Here artifacts
  are plugin payloads, so `src/artifacts/paths.ts` resolves them **by bare name** across
  `plugins/*/skills/<name>` and `plugins/*/agents/<name>.md`. Duplicate bare names across
  plugins are therefore ambiguous.
- Tool tiers run in a throwaway temp workspace assembled once per process by
  `src/workspace.ts`: it copies `workspace-template/` (a neutral host project) and then every
  plugin's skills and agents into that workspace's `.claude/`. In the workflow and retrieval tiers skills
  consequently run **unnamespaced**, unlike a real install. The agent tier loads no project settings and gets
  the plugins as plugins, from a throwaway copy (`evalPlugins()`), so their real names work there. It is still
  not a real agent run: no declared model, effort or preloaded `skills:` unless `EVAL_AGENT_RUN=subagent`, and no
  `CLAUDE.md` in either mode (table in `evals/README.md`). `skillEngaged` accepts both the bare and `plugin:skill` forms. Only a skill the tool
  **loaded** counts: a refused call goes to `trace.skills_failed`. The run removes these folders when it ends, except one in
  which a copy has changed (a sign that a tool was not blocked) or with `EVAL_KEEP_TEMP=1` (`src/temp-root.ts`).

**What a session was shown of the skills is measured, not assumed.** The CLI cuts the skill list to 1% of the
context window, which leaves most of our skills their bare names on haiku. The harness sets the limit
(`EVAL_SKILL_LISTING`, `full` by default), then reads the list back from the session's transcript
(`src/runtime/skill-listing.ts`) and records `skill_listing_mode`, `skill_listing_visibility` and the list itself
as `skill_listing_id`. Rates never pool rows of different `skillEnvironment()`s, and a lift or delta between two
that do not compare (`relation()`) is N/A, never a number. An unconfirmed list does not compare even with itself,
whatever id it has. A row without the fields is unknown (`unrecorded`), never inferred from its model, unless its tier
gives no skills by design (`no-skills`, the skill tier). After a change here, or a CLI update, run
`pnpm vitest run src/runtime/session-skills.test.ts`: the real CLI against a local stub, no model.

Safety invariants: sessions run with `bypassPermissions`, so `disallowedTools` is the only guard of the
tool tiers — an allow-list is inert under bypass, and an EMPTY one means every tool. The skill tier and
the judge have no tools because `runClaude` passes `tools: []` (pinned by
`src/runtime/no-tools.test.ts`). Both tool tiers block the same set (`src/config.ts`, pinned by
`src/config.test.ts`): every tool that can **run a command** (`Bash`, `PowerShell`, `Monitor`),
**write a file**, or **reach outside the process** (`Artifact`, `SendMessage`, `Workflow`,
`RemoteTrigger`, `Cron*`). `WebSearch`/`WebFetch` are deliberately NOT blocked — `researcher`
depends on them.

Every session also runs with auto-memory off (`memoryIsolation` in `src/runtime/run-claude.ts`:
`settings.autoMemoryEnabled: false` plus `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, pinned by
`src/runtime/no-memory.test.ts`, checked end to end by `evals/memory-isolation.eval.ts`).
`settingSources: []` keeps out CLAUDE.md and settings but not `~/.claude/projects/<cwd>/memory/MEMORY.md`,
and the skill tier and the judge start in the repo, so until 2026-12-18 they carried the maintainer's
memory of this repo; a memory line can be the answer key of a case. Rows recorded before that may
carry it.

**That list is a denylist of names, and a tool the CLI adds is unblocked until someone adds its
name.** This has already cost real files: `Bash` was blocked and `Monitor` was not, and Monitor
runs a `command` "in the same shell environment as Bash" — so a workflow-tier session wrote eleven
files into the assembled workspace. When the CLI gains a tool, ask whether it can run, write, or
reach out; `evals/sandbox-write.eval.ts` asserts the invariant end-to-end.

On the subscription backend any `ANTHROPIC_API_KEY` is removed from the child
process so runs never silently bill API tokens. Every run appends to
`results/records.jsonl`; `results/` is gitignored, append-only, and always safe to delete. Whose row it is says
`invocation_id` (one vitest process, never shared), not its place in the file and not `run_id`, which `EVAL_RUN_ID`
may give to several processes on purpose (`evals/src/run-id.ts`).

## Rules for authoring plugins

`claude plugin validate .` proves well-formedness only. These are the rules it cannot check —
the first two fail *silently*:

- Components (`skills/`, `agents/`, `commands/`, `hooks/`) live at the **plugin root**, never
  inside `.claude-plugin/`. The plugin installs fine and contributes nothing.
- A `CLAUDE.md` inside a plugin does nothing. Ship instructions as `skills/<name>/SKILL.md`.
- Reference every file through `${CLAUDE_PLUGIN_ROOT}` (and `${CLAUDE_SKILL_DIR}` inside
  skills). Plugins execute from `~/.claude/plugins/cache`, not from the clone — bare relative
  paths break after install. Never use `../`.
- Hook scripts must be POSIX shell with forward slashes. Windows users run them under Git
  Bash, where backslash paths break.
- `version` lives **only** in `plugins/<name>/.claude-plugin/plugin.json`. A version in the
  marketplace entry is silently overridden and only causes drift. No version bump means no
  release — Claude Code ships nothing to existing users.
- Manifest requires `name` (kebab-case, matching the directory), `version`, `description`,
  `author.name`, `license`, `keywords`, `displayName` — stricter than the official schema,
  which requires only `name`.
- `category` is a **marketplace-entry** field, not a manifest field. It belongs in
  `marketplace.json` next to `source`; in `plugin.json` it is ignored at load time and fails
  `--strict`.
- The **minimum Claude Code version** is declared as `metadata.minClaudeCodeVersion` in every
  `plugin.json`. There is no `engines`/`requiresClaudeCode` field in the schema, so `metadata` —
  the manifest's free-form object, never read at load time — is the only place it can live, and
  nothing validates or enforces it. Keep it equal to the user floor in `docs/COMPATIBILITY.md`
  (currently `2.1.143`), and never bump it without naming the feature that binds it.
- Prefer several small plugins over one large one: each is a single trust unit and adds
  always-on context cost (`claude plugin details` projects it).

**Project-agnostic is the admission criterion.** A plugin must be useful dropped into an
arbitrary repository; anything bound to a specific product, codebase, or internal workflow
does not belong here. This is the constraint that defines the marketplace, not a style
preference — apply it when writing skill and agent prose too (name conventions like "the host
project's Onion Architecture", not a particular service).

## Repo conventions

- **`.plans/` is excluded via `.git/info/exclude`, not `.gitignore`** — deliberately, so
  neither its contents nor its name appears in the public repo. After a fresh clone the
  exclusion must be re-added: `echo .plans/ >> .git/info/exclude`. Never commit from it and
  never move the exclusion into `.gitignore`.
- Branches follow `stages/NN`, numbered in sequence; `main` is the default and merging to it
  publishes.
- **No AI attribution** in commit messages, PR titles and descriptions, release notes or files: no "Generated with
  Claude Code" (or Codex, or any other AI tool) line, and no trailer of any kind that names an AI, `Co-Authored-By:`
  included. This outranks a tool's own default. The trailers in older commits are an oversight, not a precedent.
- CI: `validate.yml` on every push/PR; `site-build.yml` on PRs and non-main pushes;
  `deploy-pages.yml` and `tag-releases.yml` on `main`. Evals are never wired into CI.
- Security-sensitive changes (hooks, MCP servers, executables) get line-by-line code-owner
  review; validation is not the security gate. `docs/SECURITY.md` has the incident-response
  procedure — note there is no remote kill switch, so response is "stop distribution, roll
  forward, advise".
