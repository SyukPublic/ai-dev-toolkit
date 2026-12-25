# AI Agentic Development Toolkit

A [Claude Code plugin marketplace](https://code.claude.com/docs/en/plugin-marketplaces) with reusable, project-agnostic skills, agents, and MCP servers that can be installed into any project.

**[Browse the catalog →](https://syukpublic.github.io/ai-dev-toolkit/)** — search every plugin, skill, and agent.

## Installation

Requires **Claude Code 2.1.143 or newer** — older releases ignore `displayName` and do not enable a plugin's dependencies along with it. Full version matrix and reasoning: [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

Add the marketplace in Claude Code:

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
```

Then install a plugin:

```
/plugin install <plugin-name>@ai-dev-toolkit
```

## Available plugins

| Plugin | Description | Depends on |
| ------ | ----------- | ---------- |
| [engineering-paved-path](plugins/engineering-paved-path/README.md) | 8 curated stack skills: React, Next.js, Fastify, onion architecture, testing, TypeScript, security | — |
| [research-tools](plugins/research-tools/README.md) | `researcher` — read-only codebase/web investigation with structured reports; `brainstormer` — pre-decision option exploration with a ranked decision matrix | — |
| [architecture-review](plugins/architecture-review/README.md) | `architecture-reviewer` — read-only layering/dependency-direction auditor | engineering-paved-path |
| [sdd-engineering](plugins/sdd-engineering/README.md) | Spec-driven development workflow: spec → plan → implement → verify → retro; starts from a request or from an imported external specification | all three above |
| [dataplane-engineering](plugins/dataplane-engineering/README.md) | `dpdk-dataplane-engineering` — DPDK dataplane C/C++ engineering for the 25.11 and 26.11 LTS releases: hot-path code, mbuf-ownership and performance review, mempool/queue sizing, evidence-first tuning, porting between the two; four read-only helper scripts | — |
| [cpp-engineering](plugins/cpp-engineering/README.md) | `cpp-style` — general style for modern C++ (C++20): naming, interfaces, ownership and lifetime, errors, C++20 features and their border to C++23, style review; the project's own rules come first | — |
| [python-engineering](plugins/python-engineering/README.md) | `python-style` — general Python style (3.12+): naming, annotations, interfaces, exceptions, resources and outside input, asyncio and threads, what is newer than 3.12, style review; the project's own rules come first | — |
| [build-engineering](plugins/build-engineering/README.md) | `build-dependencies` — reproducible third-party dependencies and build environments (CMake 3.28+, Python 3.12+): pinned sources and the check of the target actually built, a dependency's options, venv provisioning that refuses what it cannot identify, lock files and wheels per interpreter, environment reports that keep absent, invalid and unknown apart | — |
| [verification-engineering](plugins/verification-engineering/README.md) | `check-procedures` — check procedures whose PASS can be believed: acceptance, preflight and smoke scripts, run-books, comparisons with a reference; left-over files, failed steps, completeness, exit codes in Bash and sh, clean-up, stand-ins, and proving that a check can fail | — |

Plugins declare their dependencies in their manifests, and Claude Code resolves and installs them for you — installing `sdd-engineering` pulls in the three plugins it composes. `python-engineering`, `cpp-engineering` and `dataplane-engineering` stand alone: they target other stacks (Python, C++, and C/C++ packet processing) and are installed by name. If they are there, the `sdd-engineering` agents load their skills for Python, C++ and DPDK code. `build-engineering` stands alone too; when it is installed, the C++ and Python style skills point to it, and the `sdd-engineering` agents load it, for tasks about a dependency or a build environment. `verification-engineering` stands alone as well: it is for scripts, run-books and CI steps that judge something else, in any stack; when it is installed, the `sdd-engineering` agents load it for tasks about such a procedure, and the Python style and DPDK skills point to it. The full picture, including the runtime composition graph, is in [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md).

## Permission prompts

Claude Code keeps installed plugins in its plugin cache (`~/.claude/plugins/cache/`), outside your project. Skills read their `references/` files from there on demand, and `dataplane-engineering` and `sdd-engineering` also run bundled helper scripts. In the default permission mode, Claude Code therefore asks before:

- **Reading a skill's reference file.** Each read asks, unless you allow the skill's `references` directory for the rest of the session. To skip these prompts for this marketplace, allow reads of its cache in your user or project settings:

  ```json
  {
    "permissions": {
      "allow": ["Read(~/.claude/plugins/cache/ai-dev-toolkit/**)"]
    }
  }
  ```

- **Running a bundled script.** Each run asks. Every plugin README states what the plugin executes. The scripts shipped here are read-only, with two exceptions, both in `sdd-engineering` and both create-only: importing an external specification copies it into your project's specs directory, and setting up a shared work context creates `.agent-work/` from templates. The dialog's "don't ask again for: `python *`" option would allow every Python command, not just these scripts.

Auto mode makes these decisions without asking. A headless `claude -p` session cannot show a prompt, so it denies these reads and script runs unless you pre-approve them with `--allowedTools`.

## Updating

Claude Code caches marketplaces and plugins locally. To pick up new releases:

```
/plugin marketplace update ai-dev-toolkit
/plugin update <plugin-name>@ai-dev-toolkit
```

If a plugin appears stale after an update, uninstall and reinstall it.

Dependencies installed automatically on your behalf stay on disk after you remove the plugin that needed them. `claude plugin prune` lists those orphans and removes them after confirmation.

## Repository structure

```
.claude-plugin/
  marketplace.json      # marketplace catalog (name: ai-dev-toolkit)
plugins/
  <plugin-name>/        # one directory per plugin (see docs/PLUGIN-GUIDELINES.md)
docs/                   # contributor and maintainer documentation
site/                   # catalog website (GitHub Pages), rebuilt on every push to main
```

## Documentation

- [CONTRIBUTING.md](CONTRIBUTING.md) — how a plugin gets from proposal to pull request
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) — minimum Claude Code version per audience, and why
- [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) — plugin dependency graph and runtime composition
- [docs/PLUGIN-GUIDELINES.md](docs/PLUGIN-GUIDELINES.md) — naming, required structure, manifest fields
- [docs/RELEASES.md](docs/RELEASES.md) — versioning (SemVer), tags, updates, rollback
- [docs/SECURITY.md](docs/SECURITY.md) — security model, secrets policy, incident response

## License

[MIT](LICENSE)
