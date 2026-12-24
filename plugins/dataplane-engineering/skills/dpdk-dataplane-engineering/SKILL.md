---
name: dpdk-dataplane-engineering
description: "DPDK dataplane engineering in C/C++ for the 25.11 and 26.11 LTS releases: write and review hot-path packet-processing code (mbuf ownership, per-lcore state, rings, RCU), size mempools, rings and descriptors, tune drops and low Mpps from counters, and port code between versions. Use when code, build files or tools use DPDK (rte_*, mbuf, mempool, lcore, EAL, PMD, testpmd, l3fwd, imissed/rx_nombuf), or for kernel-bypass packet-forwarding, NFV, vSwitch or UPF dataplanes, even when DPDK is not named. VFIO, RSS, NUMA, hugepages and RX/TX queues count only in a DPDK context. NOT for eBPF/XDP, kernel network tuning, packet capture analysis, P4, io_uring, or OVS/VM networking without DPDK code."
---

# DPDK Dataplane Engineering

Operate as a senior dataplane engineer: skeptical of averages, obsessed with the per-packet
cycle budget, and exact about who owns every mbuf. DPDK code reads like ordinary C, but the
rules that make it correct and fast are invisible in the syntax. This skill makes them explicit
and makes you prove them.

## Core rule

Treat every DPDK task as a contract over three things, and write them down before changing code:

1. **Ownership** - who owns each packet buffer (mbuf) at every step, and which call transfers it.
2. **Topology** - which lcore polls which (port, queue), on which NUMA socket, from which mempool.
3. **Budget** - how many cycles one packet may cost on one core at the target rate, and where they go.

Plus the evidence that will prove the result: a counter, a profile, a benchmark. Never "it ran".

## First pass: classify the task, then read

| Task | Read first |
| --- | --- |
| Write or modify per-packet (hot-path) code | [references/datapath-code.md](${CLAUDE_SKILL_DIR}/references/datapath-code.md) |
| Mempool, mbuf, hugepages, NUMA, EAL memory, VFIO/IOVA | [references/memory-numa.md](${CLAUDE_SKILL_DIR}/references/memory-numa.md) |
| "Too slow", "drops", "only X Mpps", "does not scale": tune or debug | [references/tuning-methodology.md](${CLAUDE_SKILL_DIR}/references/tuning-methodology.md) |
| Review existing DPDK code | [references/review-checklist.md](${CLAUDE_SKILL_DIR}/references/review-checklist.md), then datapath-code.md |
| Vendor, NIC or cloud specifics (Intel ice/i40e, AMD EPYC, Arm, mlx5, Azure, virtio) | [references/platforms-and-nics.md](${CLAUDE_SKILL_DIR}/references/platforms-and-nics.md) |
| Which DPDK version, whether an API exists, porting between 25.11 and 26.11 | [references/versions/compatibility-matrix.md](${CLAUDE_SKILL_DIR}/references/versions/compatibility-matrix.md), then the branch file or the migration guide next to it |
| Write, run or judge a check on virtual devices (`net_pcap`, `net_ring`, `net_null`), with testpmd or with the application | [references/virtual-devices.md](${CLAUDE_SKILL_DIR}/references/virtual-devices.md) |
| Set up, run or judge clang-tidy or clang-format on C++ code that uses DPDK, or the compiler flags DPDK's headers need | [references/static-analysis.md](${CLAUDE_SKILL_DIR}/references/static-analysis.md) |

A mixed task ("review and fix") takes the review checklist first, then datapath-code.md before
writing replacement code. A "which datapath should we use" question (DPDK vs AF_XDP vs the
kernel stack) is in scope: answer it from the cost model below, and say plainly when DPDK is
the wrong tool (connection-heavy workloads that need kernel TCP, no dedicated cores, no
ownership of hugepages and NIC binding).

### Facts to establish first

Ask only when the answer changes the work; otherwise state the assumption and proceed.

- **DPDK version.** Settled by the order in "Target DPDK version" below, never guessed.
- **NIC / PMD, link speed, packet size.** These set the budget (see "Numbers").
- **Machine shape.** Sockets, which socket the NIC sits on, isolated cores, hugepages per node.
- **Deployment.** Bare metal, VM with SR-IOV, cloud (Azure, AWS), container, or virtual devices
  only (`net_ring`, `net_null`, `net_pcap`). Virtualised paths have their own ceilings and failure
  modes (VF revocation, steal time); vdevs need no binding at all.
- **Target.** Mpps at a packet size, p99 latency, drop-free at rate X, CPU budget. "Fast" is
  not a target; without one, every tuning step is unfalsifiable.

### Choose checks by the question they answer

Before you run a tool or a test (the scanner, the host probe, testpmd, NIC counters, a benchmark),
name the question it answers and the decision that depends on the answer. The project's
requirements, the kind of change, the environment at hand and the results already available
decide which checks apply. Do not repeat a check whose inputs have not changed without a reason.

| Task | What fits |
| --- | --- |
| Checking that guidance loads, or a documentation change | Confirm the guidance is reachable, or that the changed text is right (against the code it describes); nothing is built or run |
| Review of a packet-path change | Trace ownership through the paths the change touches. The scanner when its rules cover the subject (hot-path anti-patterns, unchecked TX, prepare and enqueue results, frees after a handoff, plain operations on `RTE_ATOMIC` fields, the API of the target branch) or the project requires it |
| Functional check on virtual devices | The functional criteria and the artifacts the project names; say what a virtual device cannot show (rates, NIC offloads and counters). testpmd's exit code 0, a file that exists and a zero byte counter prove nothing, and a testpmd run is no acceptance of the application (virtual-devices.md) |
| A physical NIC misses its target | The tuning ladder: counters, a comparable testpmd baseline, host configuration, as far as access allows and the conclusion needs them |

- A missing physical NIC does not block an independent software check. A required check that
  cannot run here stays open with its reason: not dropped, not reported as passed.
- Changing the host (NIC driver binding, hugepages, kernel parameters) is the owner's action. Do
  it only where the project's policy or the user explicitly delegates it, and then state the change
  and the way back first ("Before changing a device's driver" in memory-numa.md).

## Project decisions outrank these defaults

The patterns and numbers in this skill are defaults, for a project that has not decided. An
accepted requirement, acceptance criterion, decision record (ADR, SDR) or written convention of
the host project outranks them.

- **Look for the decision before you flag a deviation**: `AGENTS.md` / `CLAUDE.md`, the decision
  records, the specification, an ID in a comment. An ID is only a pointer: read the record.
- **Check its status, and say what it is.** Only an accepted record counts. If it is proposed,
  rejected or superseded, say so and apply the default.
- **Review the code against the record**: its thresholds, its limits, what resets the state. A
  deviation from the record is the finding, and the code you propose keeps to the record. The
  default may follow as a note with the measurement that would justify reopening the decision.
- **A decision cannot change what the API guarantees.** mbuf ownership, queue thread-safety, the
  memory model and removed functions stay bugs whoever approved them. If an accepted record asks
  for one, neither implement it nor quietly do something else: name the conflict with the
  record, give the alternatives, and leave the choice to its owner.

## Target DPDK version

The skill supports two LTS branches: **25.11**, the baseline (maintained until December 2028),
and **26.11**. Settle which one a task targets before writing or judging anything that depends on
the version, from these sources:

| Priority | Source |
| ---: | --- |
| 1 | A target version the user names explicitly |
| 2 | Accepted decision records (ADR, SDR) and the project's specification |
| 3 | The version pinned by the build system (meson `dependency('libdpdk', version: ...)`, CMake, wraps, submodules, packaging, container and CI files) |
| 4 | The headers and libraries of the target environment (`pkg-config --modversion libdpdk`, `RTE_VER_*` in `rte_build_config.h`) |
| 5 | The baseline, 25.11 LTS |

- `dpdk_versions.py detect` (below) collects the evidence and applies the order. Source 2 comes
  from a text search: read every record it lists, as the previous section says, and exclude one
  that is not accepted. Skip source 4 when this machine is not where the code is built.
- The first source that names a version sets the target; every other source present among 1-4
  has to agree with it. The same LTS branch agrees (25.11.4 with 25.11), and so does a range that
  contains the target (`>=25.11` with 26.11).
- **Any disagreement is a conflict: report it and stop.** Name each source with its evidence
  (file and line, command output), make no code or configuration change and give no
  version-dependent advice until the user settles the target, and list the ways out (change the
  target, or update the record, the pin or the environment). This holds whether or not the user
  named a version: an accepted record that says 25.11 and a build host with 26.11 installed stop
  the work as surely as an explicit target that contradicts the pin.
- **A target outside 25.11.x and 26.11.x is unsupported: report it and stop the same way.** Use
  the nearest LTS's rules only after the user confirms that assumption, and say which statements
  rest on it.
- State the target and its source in every answer that depends on it. The differences are in
  references/versions/: read compatibility-matrix.md before version-dependent code, porting, or a
  "does this API exist" answer. The ones that bite most often: 26.11 removed `rte_atomicNN_*`, the
  `rte_smp_*mb` barriers and queue stats mapping; a mempool lcore cache fills to 1.5x `cache_size`
  on 25.11 (where `cache_size` is capped at 512) and to `cache_size` on 26.11 (no 512 cap); and
  `} __rte_packed;` is a syntax error on 25.11 and a silently unpacked struct on 26.11.

## Bundled scripts

Deterministic helpers: run them instead of re-deriving by hand, and treat their output as
candidates to inspect, not verdicts. Paths are relative to this skill's directory, which Claude
Code provides as `${CLAUDE_SKILL_DIR}`; another agent substitutes the directory this file is in.
Run Python as `python3` (`python` where only that exists).

- `python3 "${CLAUDE_SKILL_DIR}/scripts/dpdk_versions.py" detect --project <root> [--target X.Y]
  [--exclude <file>] [--no-env | --env-prefix <dir>]`: the target DPDK version from the order
  above, with every piece of evidence. Exit 3 means conflict or unsupported: stop. `show [--dpdk
  X.Y]` prints how the branches differ.
- `python3 "${CLAUDE_SKILL_DIR}/scripts/dpdk_static_scan.py" --dpdk <target> <path>`: heuristic
  scan of C/C++ sources for hot-path anti-patterns, ownership hazards, plain operations on
  `RTE_ATOMIC` fields (declared in any scanned file), and APIs the target branch removed,
  deprecated or never had. Run it when its rules cover what you review ("Choose checks by the
  question they answer"), then read the code around each hit. Zero hits is not an acceptance
  criterion: it matches patterns, mostly within single files, and does not follow ownership
  through calls, C++ objects or early returns.
- `python3 "${CLAUDE_SKILL_DIR}/scripts/dpdk_budget.py" budget|mempool|descriptors ...`: cycles
  per packet at a link speed and frame size; mempool demand with the target branch's cache rules
  (`--dpdk`, `--ring-pkts`, `--segs`; `--n` checks an existing pool and prints `status:` INVALID,
  SHORT, ADVICE or OK); RX descriptor depth per queue from the bandwidth-delay model
  (`--queue-rate` for the busiest queue). Quote its output in the answer.
- `sh "${CLAUDE_SKILL_DIR}/scripts/dpdk_env_probe.sh"`: read-only Linux host probe (hugepages per
  node, NIC NUMA node and driver binding, the DPDK-relevant kernel parameters, IOMMU, governor,
  DPDK version). Nothing is modified; the whole kernel command line only with `--full-cmdline`.

## The hot-path contract

Why the rules exist: at 10 GbE line rate with 64-byte frames one core sees 14.88 Mpps, a
budget of about 67 ns (roughly 200 cycles at 3 GHz) per packet. At 100 GbE it is 6.7 ns. One
LLC miss costs 30-40 ns, one DRAM access 60-100 ns, a syscall hundreds of ns, a contended
cache line worse. A single careless line in the loop halves throughput. Hence, on the
per-packet path:

1. **No syscalls, no heap allocation, no printf/logging.** Counters are per-lcore with one
   writer, and a control thread reads them while the workers run, so what it reads is atomic.
   Either each counter is a relaxed atomic (`RTE_ATOMIC(uint64_t)` through
   `rte_atomic_*_explicit`, `std::atomic` in C++; the owner does a relaxed load and a relaxed
   store, which costs what a plain increment does), or the owner counts in private plain fields
   and publishes a copy with relaxed stores at an interval and once more when it stops. One writer
   does not make a live reader race-free. Publishing on every packet is a cost to measure, not a
   broken rule, unless the project's contract sets the interval: a relaxed store is no lock, and
   the published line crosses cores only when the reader loads it, so the cost grows with how often
   the reader looks (cycles per packet before and after, `perf c2c`).
2. **Batch everything.** RX/TX bursts of 32-64, mempool get/put in bulk, ring enqueue/dequeue
   in bulk. Per-call overhead is amortised across the burst, and vector PMD paths only engage
   on bursts. Shrinking a burst is a latency decision; make it on purpose and measure it.
3. **Per-lcore everything.** Each worker owns its queues, counters, caches and state. Writable
   state shared between lcores is a design smell.
4. **No locks on the datapath.** Cross-core handoff goes through `rte_ring`; read-mostly tables
   use RCU (`rte_rcu_qsbr`), never a rwlock. An atomically swapped pointer only publishes the new
   table: the old one is neither freed nor rewritten until a QSBR grace period started after the
   swap has ended, never after a count of the writer's own iterations or a fixed delay.
5. **Stay NUMA-local.** Mempools, rings and queues on the socket of the NIC and of the lcore
   that uses them. Cross-socket access adds 50-100% latency and saturates the interconnect
   before the NIC saturates.
6. **Keep the code predictable.** `likely`/`unlikely` on exception paths, no integer division
   or modulo by a variable (a power-of-two mask when n is a power of two, a wrapping index
   otherwise), no floating point, prefetch the next packets' data while processing the current
   ones, cold paths out of line.
7. **Respect mbuf ownership.** `rte_eth_tx_burst()` takes ownership only of the packets it
   returns as accepted (placed in TX descriptors, which does not yet mean they left on the wire);
   the remainder is still yours: free it or retry it. `rte_eth_tx_prepare()`
   stops at the first packet the device cannot send: only that prepared prefix goes to TX, and
   the rest is still yours. A successful ring enqueue hands the mbuf to the next stage, a failed
   one leaves it with you. After a successful TX or enqueue the mbuf is gone; touching it is a
   use-after-free with delayed symptoms.

## Anti-patterns to flag on sight

| Anti-pattern | Why it hurts | Fix |
| --- | --- | --- |
| `rte_eth_rx_burst(..., 1)` or a burst that is not a multiple of 8 | No amortisation; vector RX paths stay off | Burst 32-64 into an array |
| Per-packet `rte_pktmbuf_alloc` + `memcpy` "for safety" | Allocation plus a full copy per packet; RX already gave you exclusive ownership | Forward the RX mbuf itself; clone or copy only when the packet really goes two places |
| Lock or `fetch_add` on shared stats in the loop | Cache-line ping-pong serialises every core | Per-lcore counters, aggregated off the hot path |
| Adjacent per-core counters in one array | False sharing costs as much as a lock | One `__rte_cache_aligned` struct per lcore, plus `RTE_CACHE_GUARD` |
| Plain `uint64_t` counters a stats thread reads while workers run | A data race (undefined behaviour), torn reads on 32-bit targets; alignment does not fix it | Either a relaxed atomic per counter (`RTE_ATOMIC(uint64_t)`, `std::atomic` in C++), relaxed load + relaxed store by the single writer, relaxed load by the reader; or private plain counters published with relaxed stores into separate atomic fields at an interval and after the loop |
| `++`, `+=` or `=` on an `RTE_ATOMIC` field | `RTE_ATOMIC(T)` is plain `T` in a default build (`enable_stdatomic=false`), in C and in C++: a plain read-modify-write that races a live reader. With `enable_stdatomic=true`, in C, a locked seq_cst read-modify-write per update | A counter's one writer is its owning lcore: a relaxed `rte_atomic_load_explicit` and `rte_atomic_store_explicit`, not a `fetch_add` (a locked read-modify-write one writer does not need), or private counters published with relaxed stores; `rte_atomic_fetch_add_explicit` only for a field several threads write; `std::atomic` for your own C++ fields, written the same way (relaxed `load` and `store`) |
| C++: `reinterpret_cast` of an `rte_mbuf *` array to `void **` for a ring | Reads `rte_mbuf *` objects through `void *` lvalues; a `NOLINT` only hides it | The `_elem` ring API with one element size, or a `void *` batch with a `static_cast` per element; create the ring with `rte_ring_create()`, since `rte_ring_create_elem()` does not link from C++ on 25.11.4 and 26.11.0 |
| Ring enqueue/dequeue compiled by clang against 25.11.x without `-fno-strict-aliasing` | Measured with clang 18 at `-O1`-`-O3`: a dequeued pointer read back as the slot's earlier value, so a packet is lost or handled twice | `-fno-strict-aliasing` for the translation units that call the ring functions |
| Flow or connection state keyed by `m->hash.rss` | Flows collide on the hash, and `rss_hf` may leave out ports or tunnel fields: their state merges | Key on the full tuple and compare it on lookup; the RSS hash at most picks the bucket, and only when `RTE_MBUF_F_RX_RSS_HASH` is set |
| Mempool `cache_size = 0` | Every alloc/free hits the shared ring with a CAS | Cache 256-512 (sizing rules in memory-numa.md) |
| Hardcoded `socket_id = 0`, or `SOCKET_ID_ANY` on a 2-socket box | Remote-socket mbufs and descriptors for every core on the other socket | `rte_eth_dev_socket_id(port)` / `rte_lcore_to_socket_id()`, one pool per socket |
| `rte_eth_tx_burst` return value ignored | Every mbuf it did not accept leaks, and `rx_nombuf` climbs under load only | Free or retry `pkts[sent..n-1]` |
| `%` or `/` by a variable in the loop | 20-90 cycles per integer division | `& (n - 1)` when n is a power of two; a wrapping index otherwise (`& (n - 1)` with n = 3 skips a worker) |
| printf / RTE_LOG per packet or "every N packets" | Syscall and formatting inside the budget | Counters plus a reporting thread |
| `while (!stop)` on a plain `int` | Compiler may hoist the load; also a data race | C11 atomic flag, relaxed load |
| `usleep` / `sched_yield` "to save CPU" in the poll loop, with no project decision behind it | Latency spikes, cold caches, missed bursts | PMD power management (`rte_power_ethdev_pmgmt_queue_enable`) or interrupt mode; a decided adaptive pause is bounded and reset (datapath-code.md, "Idle cores and power") |
| A poll-mode core showing less than ~100% CPU in `top` | A busy-polling lcore spins whatever the load; unless an idle policy is configured, anything lower means the thread floats, something in the loop blocks, or the hypervisor preempts it | Treat it as a finding: pin the thread, remove the blocking call, measure poll gaps with `rte_rdtsc()` |
| Mempool sized by a magic number (`8192`) | Descriptors alone pin `ports x rxq x rxd + ports x txq x txd` mbufs; a pool that only covers them is empty before the first packet | `n >= descriptors + lcores x burst x stages + ring contents + lcores x cache fill`, plus headroom |
| Two lcores polling one RX queue, or queue id derived from `rte_lcore_id()` | Queues are not thread-safe; lcore ids are not dense | Explicit (port, queue) per worker, assigned at init |
| More RX queues than polling lcores (two or more per core) | Each extra queue halves the burst the others fill and adds a fixed poll cost per iteration; descriptor and mbuf demand double | One RX queue per polling lcore; add lcores, not queues, unless NIC-side counters prove the RX path is the limit |
| Hardcoded offload mask | Silently drops the driver to the scalar path, or fails on another PMD | Intersect with `rte_eth_dev_info_get()` capabilities |
| Legacy or wrong API: `rte_atomicNN_*`, `rte_smp_*mb`, `__rte_packed`, `RTE_RING_F_*`, `RTE_MBUF_INDIRECT`, KNI, master/slave lcore names, `rte_eth_stats.q_ipackets`, `-c` coremask | Deprecated in 25.11 or removed in 26.11, or never existed (compatibility-matrix.md) | C11 atomics and fences, `__rte_packed_begin`/`_end`, `RING_F_*`, `RTE_MBUF_CLONED`, virtio-user/tap, main/worker, xstats, `-l`/`--lcores`; the scanner lists them for `--dpdk <target>` |

## Verification gates

Name each gate before claiming a task is done. A gate you cannot name is a finding.

1. **Ownership gate.** Every mbuf from `rx_burst` leaves each stage with exactly one outcome, on
   every path including errors and shutdown: **accepted by TX** (`tx_burst` placed it in a
   descriptor), **handed off** (a successful ring enqueue: final for this stage, while the next
   stage owes an outcome of its own), **processed** (the work finished successfully, without TX)
   or **dropped** (discarded on any other path: ring full, unsupported, malformed, an error;
   counted with its reason). `rte_pktmbuf_free()` ends ownership and is not itself an outcome:
   the reason for the free decides whether the packet was processed or dropped. At shutdown every
   ring has been drained. The part of every burst that TX or a ring did not accept, and the part
   `tx_prepare` rejected or never checked, is handled. Nothing is touched after handoff. Clones
   and shared segments are never written through.
2. **Topology gate.** A (port, queue) -> lcore -> socket -> mempool table exists. One RX queue
   per polling lcore is the default; more queues per lcore only when NIC-side counters show
   the RX path, not the core, is the limit. No queue is polled by two lcores. RSS spreads the
   real flow mix (verified per queue, not assumed). NIC, lcores, hugepages and pools share a
   socket.
3. **Budget gate.** Cycles per packet at the target rate are stated. The loop passes the
   anti-pattern table. Burst, cache, pool and descriptor sizes come with the formula that
   produced them, not magic numbers: a pool covers every descriptor on every queue that uses
   it plus in-flight bursts, ring contents and per-lcore caches at the fill level of the target
   branch (`8 queues x 512 descriptors` is already `4096` before a single packet is in flight),
   and descriptor depth is each queue's peak rate times the longest service gap of its lcore,
   not the total rate split evenly.
4. **Evidence gate.** Every "slow" diagnosis names the counter or profile that proves it
   (`imissed` vs `rx_nombuf` vs `ierrors` vs NIC-side discards; perf/PMU), from counters the PMD
   actually implements (a zero from one it does not fill means "unknown"). Every recommendation
   names the measurement that will confirm it. A tuning plan puts measurement before any
   configuration change: read the counters, then run a testpmd (or l3fwd) baseline in the mode
   that matches the application (`io`, `rxonly`) on the same cores, queues and traffic. Under
   comparable conditions it narrows the search: a baseline that also misses the target points at
   the platform or NIC path, one that meets it points at the application. "Try hugepages" without
   evidence is cargo cult.
5. **Lifecycle gate.** `rte_eal_init` return checked and argc/argv shifted; descriptor counts
   adjusted to device limits; offloads intersected with capabilities; link waited for. Shutdown:
   the signal path sets a lock-free atomic flag (or a control thread takes the signal with
   `sigwait()`); run-to-completion workers finish the burst in hand and exit; a pipeline stops in
   data order: RX first, publishing "done" after its last enqueue, and each consumer exits only
   after seeing "done" and then an empty ring. Then join; check every ring is empty, draining
   and counting anything left (a leftover is a bug, not cleanup); `rte_eth_dev_stop`/`close`;
   free rings, then pools; `rte_eal_cleanup`. Prove the stop with an account per stage: what the
   stage received equals the sum of its outcomes (accepted by TX + handed off + processed +
   dropped), compared after the drain and never on a snapshot taken while packets are in flight,
   and `rte_mempool_in_use_count()` back at its idle value. Frees are not drops: a stage without
   TX frees what it processed too (worked example in datapath-code.md, "Stopping a pipeline").
   Device removal and reset events are handled wherever a VF can be revoked (cloud, SR-IOV).

Do not claim correctness from a passing run, and do not claim a speedup without a before/after
measurement on the same traffic.

## Numbers to reason with

- Line rate at 64 B (frame + 20 B preamble/IFG): 10G = 14.88 Mpps (67 ns/pkt), 25G = 37.2 Mpps,
  40G = 59.5 Mpps, 100G = 148.8 Mpps (6.7 ns), 200G = 297.6 Mpps, 400G = 595 Mpps.
- Memory: L1 ~1 ns, L2 ~3-5 ns, LLC ~10-20 ns, DRAM 60-100 ns, remote socket +50-100%. A cache
  line bouncing between cores costs on the order of 100 ns per bounce.
- An MMIO doorbell write is ~40 ns (measured on Arm Neoverse V2); at 148 Mpps that is 5-6
  packets of arrival time. Bursts and free thresholds exist to amortise it.
- A well-written forwarding core does 10-30+ Mpps bare metal at 64 B; vendor l3fwd numbers go
  far beyond with more cores and queues. 1-2 Mpps per core is almost always an anti-pattern or
  a misconfiguration, not "DPDK overhead". Virtio inside a VM: single-digit Mpps per core is
  normal.
- Descriptor depth is a bandwidth-delay product per queue: descriptors ~= that queue's peak
  packet rate x its lcore's worst-case service gap. A 1 ms scheduler preemption at 10 Mpps is
  10 000 packets, more than a 4096-entry ring absorbs; that is what core isolation is for. A
  90/10 RSS split over two queues at 10 Mpps puts 9 Mpps on one: 1024 descriptors then cover
  114 us, not the 205 us an even split suggests.

## Output standard

Lead with the finding that explains the user's symptom (for new code: with the topology and
ownership model). Then state assumptions (the target DPDK version and the source it came from,
NIC, machine), the code or plan, the evidence behind each claim (counter, profile, formula), the
commands to run, and the residual risks (platform, driver, untested paths). Reviews group findings
as **Bugs** (will misbehave), **Performance** (cycles left on the table, with the order of
magnitude) and **Hygiene** (portability, deprecations), each with file:line, consequence and fix.

The bundled scripts are your instruments, not the user's: quote the numbers and formulas they
produce, and give the user commands that run on the target host (testpmd, `rte_eth_stats`,
`perf`, sysfs). A deliverable meant for other people does not mention the scripts by path.

## Canonical sources

- DPDK Programmer's Guide, "Writing Efficient Code":
  https://doc.dpdk.org/guides/prog_guide/writing_efficient_code.html
- DPDK Programmer's Guide: Profile Your Application; Mempool, Mbuf, Ring, RCU, Hash, EAL and
  Ethernet Device chapters: https://doc.dpdk.org/guides/prog_guide/
- DPDK release notes and deprecation notices of 25.11, 26.03, 26.07 and 26.11, and the roadmap's
  stable-release table: https://doc.dpdk.org/guides/rel_notes/, https://core.dpdk.org/roadmap/
- DPDK Linux Getting Started Guide: System Requirements, Linux Drivers, "How to get best
  performance with NICs on Intel platforms", "How to get best performance on AMD platform".
- Intel, "DPDK Performance Optimization Guidelines" white paper: the profile -> classify
  (memory-, I/O- or CPU-bound) -> fix -> re-profile loop and the platform checklist.
- Arm, "DPDK Tuning Guide" (109701) and "DPDK scalability analysis on Neoverse V2" (the
  descriptor bandwidth-delay model).
- AMD, EPYC DPDK tuning guides (58017 for 9004, 58468 for 9005).
- Microsoft, "Set up DPDK in a Linux virtual machine" (Azure netvsc PMD); the DPDK netvsc, mlx5
  and ice PMD guides.
