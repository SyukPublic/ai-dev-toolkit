# dataplane-engineering

DPDK (Data Plane Development Kit) dataplane C/C++ engineering for Claude Code: writing hot-path
packet-processing code, reviewing it for mbuf-ownership and performance bugs, sizing mempools,
queues and descriptors, tuning systems that miss their packets-per-second target with an
evidence-first method (counters before configuration changes), and porting between DPDK versions.
It supports the **25.11 LTS** (the baseline) and the **26.11 LTS**.

## What's inside

| Component | Type | Description |
| --------- | ---- | ----------- |
| `dpdk-dataplane-engineering` | skill | The method (ownership / topology / budget contract, task classifier, target-version rules, hot-path contract, anti-pattern table, five verification gates) in `SKILL.md`; the depth in six `references/` files and a `references/versions/` folder read on demand; four read-only helper scripts; `tests/` for checking the references against an installed DPDK. |
| `dataplane-reviewer` | agent | A read-only reviewer of packet-path changes. It follows every packet the change touches to one outcome and checks the code against the DPDK API, the target version and your acceptance criteria and decision records. Each finding carries `file:line`, a severity, its observable consequence, whether it is a fact or a risk, the source of the rule (DPDK API, language, or your contract) and the smallest check that would settle it. Code the change does not touch is not graded unless the change makes it wrong; what it noticed there is listed without a severity. The report ends with a PASS/FAIL gate. It preloads only the skill above, loads `cpp-engineering:cpp-style` if you have it, and never builds, runs or changes anything: the runs and the hardware it would need are listed instead, with the reason. Ask for it directly ("review this ring change"), or let the `sdd-engineering` pipeline call it for DPDK changes. |

**Run the reviewer on the model it declares** (`opus`, `high` effort). On synthetic changes,
claude-opus-5-6 refused six different defects in 8 of 8 runs and passed correct changes in 3 of 3.
claude-haiku-4-5 gave one of these defects, the wrong part of a partial burst freed, a false PASS in 2 of 3
runs. These are small samples taken under different evaluation configurations. They do not establish an
error rate or isolate the effect of model choice.

## Installation

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
/plugin install dataplane-engineering@ai-dev-toolkit
```

No dependencies on other plugins. It is a leaf: nothing in the marketplace depends on it, and
it preloads nothing from `engineering-paved-path`, which targets a different stack
(TypeScript).

If [`sdd-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/sdd-engineering) 1.15.0 or
newer is installed too, its `plan-verifier` loads the skill for requirements whose verdict turns on what DPDK
guarantees. That is an audit of requirements and does not replace the packet-path review by `dataplane-reviewer`.

## When it engages

Claude loads the skill when the task matches its description: code, build files or tools that
use DPDK (`rte_*`, mbuf, mempool, lcore, EAL, PMD, testpmd, l3fwd, `imissed` / `rx_nombuf`), or
a kernel-bypass packet-forwarding, NFV, vSwitch or UPF dataplane, even when nobody says "DPDK".
VFIO, RSS, NUMA, hugepages and RX/TX queues bring it in only in a DPDK context.

It deliberately does **not** engage on eBPF/XDP program authoring, kernel network tuning for
ordinary servers, packet-capture analysis, P4, io_uring work, or OVS/VM networking that touches no
DPDK code, nor on VFIO, RSS, NUMA or hugepage questions outside DPDK (GPU passthrough, a database's
NUMA pinning). Those are real near-misses and the description names them, so a question about
them gets ordinary help instead of DPDK-shaped advice.

Explicit invocation:

```
/dataplane-engineering:dpdk-dataplane-engineering
Review fwd_core.c: we get 1.5 Mpps per core on an E810 and expected 15.
```

## How the skill works

`SKILL.md` is always in context once the skill triggers and carries what a reviewer needs on
every task:

- the **core rule**: write down who owns each mbuf, which lcore polls which (port, queue) on
  which socket, and how many cycles a packet may cost, before touching code;
- a **task classifier** that routes to one reference file (write hot-path code; memory, NUMA
  and VFIO; tune or debug; review; platform specifics);
- the **hot-path contract** with the numbers behind it (67 ns per packet at 10G line rate,
  6.7 ns at 100G, what a cache miss or a syscall costs);
- an **anti-pattern table** (burst of 1, per-packet alloc + memcpy, locks on stats, false
  sharing, counters a live reader reads without atomics, `++` on an `RTE_ATOMIC` field, a C++
  cast of a burst for a ring, ring code built by clang against 25.11 without
  `-fno-strict-aliasing`, mempool cache 0, hardcoded socket 0, ignored `tx_burst` return,
  division in the loop, printf in the loop, non-atomic stop flag, sleeps, shared queues,
  hardcoded offloads, removed APIs);
- **project decisions first**: an accepted requirement or decision record of your project
  outranks the skill's defaults. If you decided on an adaptive pause in the poll loop, the review
  checks the code against that record instead of asking you to remove it. What the DPDK API
  guarantees stays a rule: a record that breaks it is reported as a conflict;
- **the target DPDK version**, settled before anything version-dependent from, in order: a
  version you name, your accepted decision records or specification, the version your build
  system pins, the DPDK installed where the code is built, and finally the 25.11 baseline. If
  these sources disagree, or the target is neither 25.11 nor 26.11, the skill reports the
  evidence and stops until you settle it, rather than write code for a version you are not on;
- **checks chosen by the question they answer**: a documentation change is checked as text, a
  packet-path review traces ownership and runs the scanner where its rules apply, a run on virtual
  devices says what it cannot show, and a missing NIC leaves its own checks open without blocking
  the others. Host changes (driver binding, hugepages, kernel parameters) stay with you unless your
  project's policy delegates them;
- **five verification gates** (ownership, topology, budget, evidence, lifecycle) that a task
  must name before it is called done. Ownership separates the end of ownership from the outcome:
  a packet is accepted by TX, handed off, processed or dropped, and a free is not a drop, which
  matters for an application without TX.

The `references/` files are read only when the task needs them:

| File | Covers |
| ---- | ------ |
| `datapath-code.md` | the canonical forwarding loop and its C++20 form (mbuf owners, a ring of `rte_mbuf*` without a cast), mbuf ownership rules and header reads in C and C++, prefetching, per-lcore state, two counter models and publication, rings and their modes, RCU, the C11 memory model and what `RTE_ATOMIC(T)` expands to, codegen, offload contracts, multi-queue scaling, init order, shutdown and device events, power |
| `static-analysis.md` | clang-tidy and clang-format on C++ code that uses DPDK (LLVM 18): DPDK's headers as system headers, union fields, `misc-include-cleaner` against DPDK's public headers, `RTE_ATOMIC` and clang-format's `Macros`, callbacks that must not throw, compiler flags DPDK's headers need. The general method lives in `cpp-engineering:cpp-style`, not required |
| `virtual-devices.md` | checks without a NIC on `net_pcap`, `net_ring` and `net_null`, with testpmd or the application: what a result is evidence of, a check step by step, testpmd's flush and exit code, how `net_pcap` differs between 25.11 and 26.11, which counters each device fills. Each statement says whether DPDK documents it, it was measured, or it was read in the source |
| `memory-numa.md` | hugepages, EAL memory modes, mempool sizing and the per-version cache constraints, mbuf anatomy, the NUMA checklist, `rte_malloc`, VFIO/IOVA and binding, multi-process |
| `tuning-methodology.md` | the seven-rung ladder: target, platform health check, testpmd/l3fwd baseline, loss localisation by counter, system layer, application layer, microarchitecture, cloud paths; and how to report |
| `review-checklist.md` | two-pass review (correctness, then performance), red flags, reporting format |
| `platforms-and-nics.md` | Intel Xeon and ice/i40e, AMD EPYC, Arm Neoverse, NVIDIA mlx5, Azure netvsc, virtio and other VMs |
| `versions/compatibility-matrix.md` | what differs between 25.11 and 26.11, side by side, and the names that exist in neither; read first for anything version-dependent |
| `versions/dpdk-25.11-lts.md`, `versions/dpdk-26.11-lts.md` | each branch's status, rules (mempool cache limits, EAL options) and what it removed or deprecated |
| `versions/migration-25.11-to-26.11.md` | porting steps: what to find, what to replace it with, what changed behaviour, building on both |

Every C and C++ example in `references/` is compiled against DPDK 25.11 and 26.11, and the claims
the examples make (ownership at shutdown, `tx_prepare`'s partial result, RCU reclamation, headers
split across segments, counters a live reader reads, what `RTE_ATOMIC(T)` is, a ring handoff
without a cast, virtual devices and testpmd, the version differences) are exercised by the tests in
`tests/`. The tests also run
against a 25.11 build with `enable_stdatomic=true`, where C++ cannot compile against DPDK's headers
with g++, and say so instead of passing.

## What the plugin executes

Nothing runs automatically: there are no hooks and no MCP servers. The skill ships four
helper scripts that Claude invokes through `${CLAUDE_SKILL_DIR}/scripts/` when a task calls
for them, and all four are read-only:

| Script | What it does | Runtime |
| ------ | ------------ | ------- |
| `dpdk_versions.py` | Resolves the target DPDK version from the priority order (a named target, decision records and specifications, build-system pins, the installed DPDK, the baseline) and prints the evidence; exit 3 means a conflict or an unsupported version. Also the record of how 25.11 and 26.11 differ, which the other two Python scripts use. | Python 3.10+, standard library only; runs `pkg-config --modversion libdpdk` when present |
| `dpdk_static_scan.py` | Scans C/C++ sources for hot-path anti-patterns, ownership hazards (ignored TX, prepare and enqueue results, frees after a handoff), plain operations on `RTE_ATOMIC` fields declared in any scanned file, and APIs the target branch removed, deprecated or never had; prints candidates with line numbers (`--self-test` runs built-in samples and regressions). | Python 3.10+, standard library only |
| `dpdk_budget.py` | Calculators: cycles per packet per core at a link speed and frame size, mempool demand from the port/queue/lcore/ring shape with the cache rules of the target branch (or a check of an existing pool: INVALID, SHORT, ADVICE or OK), RX descriptor depth per queue from the bandwidth-delay model. Rejects invalid input with exit 2. | Python 3.10+, standard library only |
| `dpdk_env_probe.sh` | Linux host probe: the DPDK-relevant kernel parameters and isolation, hugepages per NUMA node, governor, IOMMU and VFIO state, NICs with driver binding and NUMA node, installed DPDK and tools. Reads sysfs/procfs only; prints the whole kernel command line only with `--full-cmdline`. | POSIX `sh`; `lscpu`, `lspci`, `ethtool`, `pkg-config` used when present |

None of them modifies files, loads modules, binds devices or needs network access. The
`dataplane-reviewer` agent has `Read`, `Grep`, `Glob`, `Bash` and `Skill`; its instructions
limit `Bash` to reading commands and these scripts.

`tests/run.sh` is for maintainers and for anyone who wants to check the skill's facts on their own
DPDK install; Claude does not run it as part of a task. `sh tests/run.sh --prefix <DPDK install>`
compiles every example of `references/` and the test programs in `tests/` with the system's C and
C++ compilers, runs them on virtual devices (no NIC, no hugepages, no root), checks that the APIs
each branch removed fail to compile there, and runs the counter tests under ThreadSanitizer, where
the racy variant must report exactly the expected data race and the atomic one nothing. It writes
only to a temporary directory, which it removes.

## Sources the content is built from

The method skeleton (classify, establish facts, apply domain references, verify through named
gates, report evidence and residual risk) is adapted from the `realtime-systems-coding` skill
in [oghie/skillsets](https://github.com/oghie/skillsets). The domain content comes from the
DPDK Programmer's Guide ("Writing Efficient Code", Mempool, Mbuf, Ring, RCU, EAL, Ethernet
Device, Profile Your Application), the DPDK Linux Getting Started Guide, the DPDK 25.11 / 26.03
/ 26.07 / 26.11 release and deprecation notes and the `rte_*.h` headers of 25.11 and 26.11, Intel's "DPDK Performance
Optimization Guidelines" white paper, Arm's "DPDK Tuning Guide" and Neoverse V2 scalability
analysis, AMD's EPYC DPDK tuning guides, and Microsoft's Azure DPDK setup pages. The skill's
"Canonical sources" section links them.

## Versioning

SemVer per [RELEASES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/RELEASES.md);
release notes in [CHANGELOG.md](CHANGELOG.md). How this plugin fits the wider set:
[docs/DEPENDENCIES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/DEPENDENCIES.md).
