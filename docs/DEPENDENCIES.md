# Plugin dependency graph

How the plugins in this marketplace relate to each other: what each one declares
in its manifest, and how they compose at runtime into the spec-driven
development (SDD) workflow.

## Declared dependencies (`plugin.json`)

Arrows point from the dependent plugin to its dependency; edge labels are the
semver ranges from the `dependencies` field.

```mermaid
flowchart TD
  SDD["sdd-engineering<br/>6 agents / 6 skills"]
  EPP["engineering-paved-path<br/>8 stack skills"]
  RT["research-tools<br/>agents: researcher, brainstormer"]
  AR["architecture-review<br/>agent: architecture-reviewer"]
  DPE["dataplane-engineering<br/>skill: dpdk-dataplane-engineering<br/>agent: dataplane-reviewer<br/><i>standalone - no declared edges</i>"]
  CPP["cpp-engineering<br/>skill: cpp-style<br/><i>standalone - no declared edges</i>"]
  PY["python-engineering<br/>skill: python-style<br/><i>standalone - no declared edges</i>"]
  BLD["build-engineering<br/>skill: build-dependencies<br/><i>standalone - no declared edges</i>"]
  VER["verification-engineering<br/>skill: check-procedures<br/><i>standalone - no declared edges</i>"]

  SDD -->|"^1.0.0"| EPP
  SDD -->|"^1.0.0"| RT
  SDD -->|"^1.0.0"| AR
  AR  -->|"^1.0.0"| EPP

  classDef sdd fill:#dbe7fb,stroke:#3b6fd4,color:#12294f,stroke-width:1.5px;
  classDef epp fill:#d7ede4,stroke:#2f8f6f,color:#123527,stroke-width:1.5px;
  classDef rt  fill:#fdeacc,stroke:#c98a2b,color:#3d2a08,stroke-width:1.5px;
  classDef ar  fill:#e6dff5,stroke:#7a5fc0,color:#241a44,stroke-width:1.5px;
  classDef dpe fill:#fbe3e3,stroke:#c0504d,color:#4a1414,stroke-width:1.5px;
  classDef cpp fill:#dff3f7,stroke:#2b8ea3,color:#0f3640,stroke-width:1.5px;
  classDef py  fill:#f5f0d6,stroke:#a8902b,color:#3a3208,stroke-width:1.5px;
  classDef bld fill:#ececec,stroke:#6b6b6b,color:#202020,stroke-width:1.5px;
  classDef ver fill:#f7dff0,stroke:#a8437f,color:#3d1230,stroke-width:1.5px;
  class SDD sdd
  class EPP epp
  class RT rt
  class AR ar
  class DPE dpe
  class CPP cpp
  class PY py
  class BLD bld
  class VER ver
```

`python-engineering` (general Python style), `cpp-engineering` (general C++ style) and
`dataplane-engineering` (C/C++ packet processing with DPDK) are deliberately disconnected: they serve
other stacks, preload nothing from `engineering-paved-path`, and no plugin declares them. Install them
by name. Once they are there, three `sdd-engineering` agents use their skills for Python, C++ and DPDK
code, `plan-verifier` uses the C++ and the DPDK one for requirements that turn on them, and `run-plan` asks `dataplane-reviewer` to review packet-path changes; see the runtime graph.
`build-engineering` (third-party dependencies and build environments for CMake and Python) is
disconnected in the same way. `cpp-style` and `python-style` point to it for dependency and
environment tasks when it is installed, and four `sdd-engineering` agents load it for such tasks;
see the runtime graph.
`verification-engineering` (scripts, run-books and CI steps that judge something else) is disconnected
too. The same four `sdd-engineering` agents load its skill for tasks about such a procedure when it is
installed, and `python-style` and `dpdk-dataplane-engineering` point to it; see the runtime graph.

Claude Code resolves and installs these dependencies automatically, listing what
it added at the end of the install output. Installing the top of the graph is
enough — there is no dependency order to follow:

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
/plugin install sdd-engineering@ai-dev-toolkit
```

The ranges resolve against this repository's release tags
(`<plugin-name>--vX.Y.Z`, see [RELEASES.md](RELEASES.md)), so each dependency is
fetched at the highest tagged version satisfying `^1.0.0`. Enabling a plugin
enables its dependencies too, and disabling one is refused while another enabled
plugin still needs it — that pair of behaviours needs Claude Code 2.1.143 or
newer, and a local-folder marketplace reads tags only from 2.1.196
([COMPATIBILITY.md](COMPATIBILITY.md)). To install a single leaf plugin on its own, name it
directly — `/plugin install research-tools@ai-dev-toolkit`.

## Runtime composition

Who spawns whom, and which skills each agent loads. Solid arrows are agent
spawns and frontmatter skill preloads; dotted arrows are on-demand or manual
steps. Cross-plugin skills are invoked in the namespaced form, e.g.
`engineering-paved-path:security`.

```mermaid
flowchart LR
  subgraph SDDP["sdd-engineering"]
    direction TB
    RUNPLAN["run-plan<br/><i>skill - orchestrator</i>"]
    SI["spec-importer"]
    SC["spec-creator"]
    IP["implementation-planner"]
    IMPL["implementer"]
    TW["test-writer"]
    PV["plan-verifier"]
    RETRO["workflow-retro<br/><i>skill - manual, after a run</i>"]
    IMS["imported-spec<br/><i>skill</i>"]
    AW["agent-work<br/><i>skill - only if the project has .agent-work/</i>"]
    INS["engineering-insights<br/><i>skill</i>"]
    MMD["mermaid-diagram<br/><i>skill</i>"]
  end

  subgraph RTP["research-tools"]
    direction TB
    BRS["brainstormer"]
    RES["researcher"]
  end

  subgraph ARP["architecture-review"]
    ARV["architecture-reviewer"]
  end

  subgraph EPPP["engineering-paved-path"]
    direction TB
    CORE["onion-architecture<br/>typescript-expert - security<br/><i>preloaded</i>"]
    SURF["react-best-practices - react-frontend-architecture<br/>react-testing-library - next-best-practices<br/>fastify-best-practices<br/><i>on demand</i>"]
  end

  subgraph DPEP["dataplane-engineering"]
    direction TB
    DPR["dataplane-reviewer<br/><i>agent - read-only</i>"]
    DPDK["dpdk-dataplane-engineering<br/><i>skill - optional, installed separately</i>"]
  end

  subgraph CPPP["cpp-engineering"]
    CSTYLE["cpp-style<br/><i>skill - optional, installed separately</i>"]
  end

  subgraph PYP["python-engineering"]
    PSTYLE["python-style<br/><i>skill - optional, installed separately</i>"]
  end

  subgraph BLDP["build-engineering"]
    BDEP["build-dependencies<br/><i>skill - optional, installed separately</i>"]
  end

  subgraph VERP["verification-engineering"]
    CHK["check-procedures<br/><i>skill - optional, installed separately</i>"]
  end

  SI -->|"reference spec"| IP
  SI -.->|"source without criteria"| SC
  SI -->|"Skill tool"| IMS
  SC -->|"preceding step"| IP
  IP -->|"plan = input"| RUNPLAN

  RUNPLAN -->|"waves"| IMPL
  RUNPLAN -->|"gap pass"| TW
  RUNPLAN -->|"review (parallel)"| PV
  RUNPLAN -->|"review: layered app code"| ARV
  RUNPLAN -.->|"review: packet-path behaviour, if installed"| DPR
  DPR -->|"preload"| DPDK
  RUNPLAN -.->|"revision request"| IP
  RUNPLAN -.->|"after the run"| RETRO

  SC -.->|"fan-out research"| RES
  IP -.->|"fan-out research"| RES

  SC -.->|"imported source"| IMS
  IP -.->|"reference spec"| IMS
  RUNPLAN -.->|"reference spec"| IMS
  PV -.->|"reference spec"| IMS
  ARV -.->|"reference spec, if installed"| IMS
  RUNPLAN -.->|"keeps the state"| AW
  AW -.->|"ID parser"| IMS

  BRS -.->|"fan-out research (up to ~5)"| RES
  BRS -.->|"decision reached"| SC
  BRS -.->|"Skill tool, if installed"| MMD
  BRS -.->|"Skill tool, if installed"| INS

  SC -->|"preload"| MMD
  SC -->|"preload security"| CORE
  IMPL -->|"preload"| CORE
  TW -->|"preload ts-expert"| CORE
  ARV -->|"preload"| CORE

  IMPL -.->|"Skill tool"| SURF
  TW -.->|"Skill tool"| SURF
  ARV -.->|"Skill tool"| SURF

  IP -.->|"DPDK code, if installed"| DPDK
  IMPL -.->|"DPDK code, if installed"| DPDK
  TW -.->|"DPDK code, if installed"| DPDK
  PV -.->|"requirements that turn on DPDK, if installed"| DPDK

  IP -.->|"C++ code, if installed"| CSTYLE
  IMPL -.->|"C++ code, if installed"| CSTYLE
  TW -.->|"C++ code, if installed"| CSTYLE
  PV -.->|"requirements that turn on C++, if installed"| CSTYLE

  IP -.->|"Python code, if installed"| PSTYLE
  IMPL -.->|"Python code, if installed"| PSTYLE
  TW -.->|"Python code, if installed"| PSTYLE

  IP -.->|"dependencies, environments, if installed"| BDEP
  IMPL -.->|"dependencies, environments, if installed"| BDEP
  TW -.->|"dependencies, environments, if installed"| BDEP
  PV -.->|"dependencies, environments, if installed"| BDEP

  IP -.->|"check procedures, if installed"| CHK
  IMPL -.->|"check procedures, if installed"| CHK
  TW -.->|"check procedures, if installed"| CHK
  PV -.->|"check procedures, if installed"| CHK

  BRS -.->|"Skill tool, nothing preloaded"| CORE
  BRS -.->|"Skill tool, nothing preloaded"| SURF

  RETRO -.->|"insight"| INS

  classDef sdd fill:#dbe7fb,stroke:#3b6fd4,color:#12294f,stroke-width:1.5px;
  classDef epp fill:#d7ede4,stroke:#2f8f6f,color:#123527,stroke-width:1.5px;
  classDef rt  fill:#fdeacc,stroke:#c98a2b,color:#3d2a08,stroke-width:1.5px;
  classDef ar  fill:#e6dff5,stroke:#7a5fc0,color:#241a44,stroke-width:1.5px;
  classDef dpe fill:#fbe3e3,stroke:#c0504d,color:#4a1414,stroke-width:1.5px;
  classDef cpp fill:#dff3f7,stroke:#2b8ea3,color:#0f3640,stroke-width:1.5px;
  classDef py  fill:#f5f0d6,stroke:#a8902b,color:#3a3208,stroke-width:1.5px;
  classDef bld fill:#ececec,stroke:#6b6b6b,color:#202020,stroke-width:1.5px;
  classDef ver fill:#f7dff0,stroke:#a8437f,color:#3d1230,stroke-width:1.5px;
  class DPDK,DPR dpe
  class CSTYLE cpp
  class PSTYLE py
  class BDEP bld
  class CHK ver
  class RUNPLAN,SI,SC,IP,IMPL,TW,PV,RETRO,IMS,AW,INS,MMD sdd
  class RES,BRS rt
  class ARV ar
  class CORE,SURF epp
```

Reading the graph:

- **`run-plan` is the orchestration hub** — it drives the implementation waves,
  the test gap pass, and the parallel review stage, and can send the plan back
  to `implementation-planner` for a split when a phase is oversized. The
  reviewers follow the change: `plan-verifier` always, `architecture-reviewer`
  for layered application code, `dataplane-reviewer` for changes to packet-path
  behaviour, plus any the plan names. The last one is best-effort like the skills
  below: when its plugin is missing, that review is reported as not run, and
  another executor takes it over only with the owner's consent or a project policy.
- **There are two ways into the pipeline.** `spec-creator` writes a spec from a
  request. `spec-importer` takes a specification that already exists, keeps it
  unchanged, and writes reference specs that cite its requirement IDs. Whoever
  reads such a spec resolves the IDs through the `imported-spec` skill, on demand;
  the dotted edges to it exist only for imported specifications.
- **`agent-work` is used only where the project has `.agent-work/`.** There `run-plan` is
  the single writer: the agents report to it, and it records state, results and the
  handoff. The directory itself depends on no plugin and no AI tool.
- **`researcher` serves the early stages** — `spec-creator`,
  `implementation-planner`, and `brainstormer` fan out fact-finding to it instead
  of doing long searches in their own context.
- **`brainstormer` sits one step before the pipeline** — it argues a decision out
  *before* a spec exists, and its outcome is what `spec-creator` takes in as
  user-approved decisions. Every skill it uses is invoked on demand and **none is
  declared as a dependency**, which is deliberate: a hard edge from
  `research-tools` to `sdd-engineering` would close the cycle
  `research-tools → sdd-engineering → research-tools`. Its dotted edges to
  `mermaid-diagram` and `engineering-insights` are therefore best-effort — present
  whenever `sdd-engineering` is installed (which is the common case, since
  installing it pulls `research-tools` in), and skipped with a note when it is
  not.
- **`engineering-paved-path` splits into two tiers**: a core tier
  (`onion-architecture`, `typescript-expert`, `security`) preloaded by agents
  at spawn time via the `skills:` frontmatter, and a surface tier
  (React / Next.js / Fastify / testing) loaded on demand via the `Skill` tool
  only when an agent touches that surface. This keeps agent contexts lean.
  The core tier is written for TypeScript services: on C/C++ and Python code the
  agents keep `security` and follow the project's own architecture and coding rules.
- **The edges to `python-style`, `cpp-style`, `dpdk-dataplane-engineering`,
  `build-dependencies` and `check-procedures` are best-effort.** `sdd-engineering` does not
  declare their plugins, so most users never download them. The planner, the implementer and
  the test-writer name the first three for Python, C++ and DPDK code; `plan-verifier` names
  `cpp-style` and `dpdk-dataplane-engineering`, for requirements whose verdict turns on what C++ or
  DPDK guarantees, and not `python-style`; those three and
  `plan-verifier` name `build-dependencies` when the task is about a dependency or a build
  environment, and `check-procedures` when it is about a script, a run-book or a CI step that
  judges something else, not because such a file is in the project. One rule covers all of them: a skill that does
  not apply is neither loaded nor mentioned, one that applies but is missing costs one line
  in the agent's report and the work goes on, and only a project policy that makes it
  mandatory blocks the work that depends on it. Where the C++ and the DPDK skill both
  apply, the DPDK skill governs the packet path. The project's own coding rules come
  before all of them.
- **`workflow-retro` sits outside the pipeline** — the user invokes it manually
  after a run; confirmed non-obvious findings flow into the host project's
  insights file via `engineering-insights`.

## Summary

Versions are deliberately absent here — they live only in each plugin's
`plugin.json`, and a number repeated in prose goes stale on the next release.
Read the current one from the manifest, or from `/api/index.json` on the
[catalog site](https://syukpublic.github.io/ai-dev-toolkit/).

| Plugin | Contents | Depends on |
| ------ | -------- | ---------- |
| [engineering-paved-path](../plugins/engineering-paved-path/README.md) | 8 skills: react-best-practices, react-frontend-architecture, react-testing-library, next-best-practices, fastify-best-practices, onion-architecture, security, typescript-expert | — |
| [research-tools](../plugins/research-tools/README.md) | `researcher` agent (read-only: code, config, git, web); `brainstormer` agent (pre-decision option exploration, writes one summary on request) | — |
| [architecture-review](../plugins/architecture-review/README.md) | `architecture-reviewer` agent (read-only layering/boundary audit, honours accepted decision records) | engineering-paved-path `^1.0.0` |
| [sdd-engineering](../plugins/sdd-engineering/README.md) | agents: spec-importer, spec-creator, implementation-planner, implementer, test-writer, plan-verifier; skills: run-plan, imported-spec, agent-work, workflow-retro, engineering-insights, mermaid-diagram | the three above, `^1.0.0` each |
| [dataplane-engineering](../plugins/dataplane-engineering/README.md) | 1 skill: dpdk-dataplane-engineering (DPDK dataplane C/C++ engineering for DPDK 25.11 and 26.11, with four read-only helper scripts); `dataplane-reviewer` agent (read-only review of packet-path changes) | — |
| [cpp-engineering](../plugins/cpp-engineering/README.md) | 1 skill: cpp-style (general style for modern C++, targeting C++20) | — |
| [python-engineering](../plugins/python-engineering/README.md) | 1 skill: python-style (general Python style, targeting Python 3.12 and newer) | — |
| [build-engineering](../plugins/build-engineering/README.md) | 1 skill: build-dependencies (reproducible third-party dependencies and build environments for CMake 3.28+ and Python 3.12+) | — |
| [verification-engineering](../plugins/verification-engineering/README.md) | 1 skill: check-procedures (check scripts, run-books and comparisons whose PASS can be believed; Bash and POSIX sh) | — |

Related conventions:

- Skills are invoked across plugins in the namespaced form
  `<plugin-name>:<skill-name>`.
- Supporting scripts inside skills resolve via `${CLAUDE_SKILL_DIR}`, never via
  repo-relative paths.
- Versions live only in each plugin's `plugin.json` (see
  [RELEASES.md](RELEASES.md)); merging a version bump to `main` creates the
  `<plugin-name>--vX.Y.Z` tag automatically. Note the **two** hyphens before the
  `v`: that is the form the ranges above resolve against, and a single-hyphen tag
  is invisible to dependency resolution.
