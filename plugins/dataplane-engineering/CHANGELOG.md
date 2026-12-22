# Changelog

## 1.4.0 - 2026-12-22

- **New agent `dataplane-reviewer`:** a read-only reviewer of DPDK packet-path changes. It follows every
  packet a change touches to one outcome and checks the code against what the DPDK API guarantees, the
  target DPDK version, and the project's acceptance criteria and decision records. What it checks
  follows from what the change touches: partial acceptance in TX and ring bursts, SP/SC/MP/MC modes
  against the lcores that really enqueue and dequeue, multi-segment packets and buffer bounds, the
  outcome and the counter of every path, shutdown and draining, the API of the target branch.
  Findings carry `file:line`, a quoted line and a severity (CRITICAL, HIGH, MEDIUM, LOW / NOTE), and
  the report ends with a PASS/FAIL gate, so a pipeline can triage it like any other review. Criteria
  it cannot judge from code (a run, hardware, a capture) are listed with the evidence they need,
  never counted as met.
- It preloads only `dpdk-dataplane-engineering`, loads `cpp-engineering:cpp-style` for C++ if that is
  installed, and never builds, runs or changes anything. The plugin still depends on nothing: ask for
  the reviewer directly, or let `sdd-engineering`'s `run-plan` call it for packet-path changes.
- Checked on the model it declares, claude-opus-5 at `high`, in a synthetic DPDK 25.11 project whose
  code and three changes compile with `-Wall -Wextra -Werror` against 25.11.4: the free of the wrong
  part of a partial burst (CRITICAL, gate FAIL), a correct partial enqueue (gate PASS, no invented
  findings) and a second consumer of a ring created `RING_F_SC_DEQ` outside the diff (found in
  `main.c`, CRITICAL) are 2/2 each, at 18 to 24 turns. claude-haiku-4-5 misses the wrong free range.

## 1.3.0 - 2026-12-22

Two defects in the skill's own text, found when an agent repeated them after loading it.

- **A free is not a drop.** 1.2.0 said a packet ends either in `tx_burst` ("counted as sent") or in
  `rte_pktmbuf_free` ("counted as a drop"), and proved a stop with "received = sent + counted
  drops". Read literally, an application without TX drops everything it receives. Every packet now
  leaves each stage with one outcome: accepted by TX, handed off to the next stage, processed
  (finished successfully without TX), or dropped on any other path, with a counted reason. A free
  ends ownership, and the reason for it decides the outcome. The account is the sum of outcomes per
  stage, compared after the drain and never on a snapshot taken while packets are in flight.
  `datapath-code.md` carries a worked example (10 received, 3 dropped, 7 processed, 10 freed). The
  review checklist, the skill's own pipeline test and the eval suite already used this model; the
  ownership gate, the lifecycle gate and `datapath-code.md` did not.
- **`tx_burst` accepts, it does not send.** It returns how many packets it placed in TX
  descriptors, which is not yet proof that they left on the wire. The hot-path contract, the
  anti-pattern table, the checklist and the scanner's messages say "accepted" now (the scanner's
  rule IDs are unchanged).
- **Checks follow from the question they answer.** 1.2.0 said to run the static scanner "first in
  every review". A new section of SKILL.md asks for the question and the decision behind each
  check, and matches checks to the task: a documentation change is checked as text, a packet-path
  review traces ownership and runs the scanner where its rules cover the subject or the project
  requires it, a run on virtual devices states what it cannot show, and a tuning task walks the
  ladder. Unchanged checks are not repeated without a reason. A missing physical NIC does not block
  an independent software check, and a required check that cannot run stays open with its reason.
  Changing the host (NIC driver binding, hugepages, kernel parameters) is the owner's action unless
  the project's policy or the user delegates it explicitly.
- Two new eval cases hold both fixes: an account without TX, including a snapshot taken mid-run,
  and a choice of checks for a documentation change and for a packet-path change whose hardware
  check CI cannot run.

## 1.2.0 - 2026-12-18

Fixes from an external audit of 1.1.0, and support for two DPDK branches.

- **Two LTS branches: 25.11, the baseline (maintained until December 2028), and 26.11** (released
  26 November 2026). A new `references/versions/` folder holds a compatibility matrix, one file per
  branch and a 25.11 → 26.11 migration guide. Every fact in the matrix was checked against the
  installed headers of 25.11.4 and 26.11.0 and their release notes. It replaces the October
  version notes, which had gone stale: 26.11 removed `rte_atomicNN_*`, the `rte_smp_*mb` barriers,
  queue stats mapping, the `rte_ipv6_hdr` bitfields and the legacy pipeline API, and lifted the
  512 limit on mempool caches. The claim that 26.11 would remove the legacy flow director was not
  borne out and is gone.
- **The target version is settled before anything depends on it**, in this order: a version the
  user names, accepted decision records and the specification, the version the build system pins,
  the DPDK installed where the code is built, then the 25.11 baseline. Any disagreement between
  the sources present, and any version other than 25.11.x or 26.11.x, is reported with its
  evidence and stops the work until the user settles it. A user on 24.11 is now asked to confirm
  before the 25.11 rules are applied. New script `dpdk_versions.py` resolves the order (`detect`,
  exit 3 on a conflict) and is the one record of the branch differences that the scanner and the
  calculator use.
- Audit, priority 1:
  - A flow table keyed by the RSS hash merges flows that collide; the key is the full tuple,
    compared on lookup, and the hash at most picks the bucket.
  - One writer does not make a counter safe for a live reader: counters a stats thread reads are
    relaxed atomics, written with a relaxed load and store. The canonical loop does it.
  - An atomically swapped pointer publishes a table; the old one waits for a QSBR grace period,
    not for the writer's own iterations.
  - `rte_eth_tx_prepare()` stops at the first bad packet: only the prepared prefix goes to TX, and
    the rest has a policy. With a worked example.
  - `RING_F_EXACT_SZ` and `RTE_MBUF_CLONED` replace two macro names that do not exist.
  - Stopping a pipeline: RX first, "done" after its last enqueue, consumers exit only after seeing
    it and an empty ring; after the join every ring is drained and counted before teardown, and
    the stop is proven by an account (received = sent + counted drops, the pool back at its idle
    count). Signal handlers touch only lock-free atomics, or a control thread uses `sigwait()`.
- Audit, priority 2:
  - `dpdk_budget.py`: caches counted at their fill level (1.5x `cache_size` on 25.11), packets in
    rings and segments per packet as separate inputs, per-queue descriptor depth for a skewed
    queue, input validation with exit 2, and a `status:` line (INVALID, SHORT, ADVICE, OK). The
    audit's example pool, reported with 162 objects to spare, is 222 short on 25.11.
  - `dpdk_static_scan.py`: a missing path is an error; a call's result counts as used when
    assigned on the line before; new rules for ignored enqueue and prepare results, a free right
    after an enqueue, names that do not exist, and every API change between the branches
    (`--dpdk`).
  - testpmd baselines narrow the search under comparable conditions instead of deciding it; RX-only
    applications compare with `rxonly`; a counter the PMD does not fill reads as unknown; a leak is
    judged at rest.
  - A C++20 section (atomics, an mbuf owner with a custom deleter, partial handoffs) and the rules
    for headers that straddle segments, with a write-back helper.
  - Paths relative to the skill's directory and `python3` in the references; the environment probe
    prints only the DPDK-relevant kernel parameters unless asked, under `LC_ALL=C`; checks before
    rebinding a NIC, and none for virtual devices.
  - A shorter description (694 characters instead of 1018) that ties VFIO, RSS, NUMA and hugepages
    to DPDK.
- Found while checking the fixes, beyond the audit: `& (n - 1)` is right only when n is a power of
  two; `} __rte_packed;` is a syntax error on 25.11 and, on 26.11, compiles as a variable
  declaration with the struct no longer packed; `RTE_ETHDEV_QUEUE_STAT_CNTRS` is a build option,
  not a macro; GCC 14 at `-O0` reports a false `-Wstringop-overread` from the 26.11 ring headers.
- New `tests/`: `sh tests/run.sh --prefix <DPDK install>` compiles every C and C++ example of the
  references, runs the ownership, shutdown, RCU, multi-segment and mempool tests on virtual devices,
  checks with ThreadSanitizer that a plain counter races and the atomic one does not, and checks
  that each branch rejects what it removed. 29 checks pass on 25.11.4 and on 26.11.0, with GCC 14
  and Clang 18.
- Measured, 18 cases (8 of them new: four on versions, two retrieval, the RSS-keyed flow table,
  the pipeline stop) at n=3, the same cases against 1.1.0 and 1.2.0:
  - `claude-sonnet-5`: 33/54 → 50/54 runs, 135/176 → 169/180 practices; the new cases 5/24 →
    21/24, the existing ones 28/30 → 29/30. The one red case, the pipeline stop, showed that
    `SKILL.md` did not ask for draining the rings and for the packet account; after that was added
    it scored 3/3.
  - `claude-haiku-4-5`: 22/54 → 36/54 runs, 111/171 → 141/175 practices; the new cases 1/24 →
    15/24, the existing ones 21/30 → 21/30. The two decision-record cases, repeated at n=5: 5/5 →
    5/5 and 3/5 → 5/5.
  - The six version and retrieval cases, repeated in sessions with no stored memory: sonnet
    18/18, haiku 12/18.
  - Known limit: haiku reports the conflict between an explicit 26.11 target and a pin that
    excludes it, but then ports the code anyway (2 of 11 runs stop). Sonnet stops 6/6. The agents
    that load this skill declare opus or sonnet.
  - Triggering, 33 queries (15 should trigger, 18 near misses should not): the old and the new
    description both 15/15 and 0/18.

## 1.1.0 - 2026-12-17

- **Project decisions outrank the skill's defaults.** The skill called any `usleep()` in a poll loop an
  anti-pattern. For a project whose approved requirements ask for an adaptive pause, that turned a
  correct implementation into a finding, and the proposed fix moved the code away from its own
  specification. Now an accepted requirement, criterion, decision record or written convention comes
  first: the review checks the code against the record, and a deviation from the record is the finding.
  - Only an accepted record counts. A proposed, rejected or superseded one is named as such, and the
    default applies.
  - A record cannot change what the API guarantees. If it asks for a data race or for a removed
    function, the conflict is reported to its owner; it is neither implemented nor silently replaced.
- `datapath-code.md`: how to implement an adaptive pause (bounded, reset by traffic, off by default), and
  why its nominal length says little: with Linux's default timer slack of 50 us, a nominal 1 us lasted
  225 us in a WSL2 virtual machine. Size the RX descriptors from the measured gap.
- `review-checklist.md` starts with the list of project decisions. `dpdk_static_scan.py` still reports a
  sleep in the RX loop and now says what to check if the project decided on it.
- Measured, three new cases at n=3, before → after: `claude-sonnet-5` 4/9 → 9/9 runs, `claude-haiku-4-5`
  4/9 → 7/9 (haiku often does not mention that a record is only proposed). Two of the existing content
  cases were repeated on sonnet, 13/14 runs before and 14/16 after; single practices 64/70 and 68/80, a
  difference this sample cannot tell from noise.

## 1.0.0 - 2026-10-21

Initial release.

- `dpdk-dataplane-engineering` skill: DPDK dataplane C/C++ engineering for Claude Code. The
  always-loaded `SKILL.md` carries the method (an ownership / topology / budget contract, a
  task classifier, the hot-path contract with the numbers behind it, an anti-pattern table,
  five verification gates, and version notes verified against the 25.11 LTS and 26.07
  releases); five `references/` files carry the depth and are read on demand:
  `datapath-code.md` (the canonical loop, mbuf ownership, prefetch, per-lcore state, rings,
  RCU, atomics, offloads, init and shutdown order, device events), `memory-numa.md`
  (hugepages, EAL memory, mempool sizing including the 26.07 cache-semantics change, mbuf
  anatomy, NUMA discipline, VFIO/IOVA, multi-process), `tuning-methodology.md` (a seven-rung
  evidence-first ladder from target definition through testpmd baseline, loss localisation by
  counter, system, application and microarchitecture layers, to cloud paths),
  `review-checklist.md` (two-pass review with a reporting format) and `platforms-and-nics.md`
  (Intel, AMD EPYC, Arm Neoverse, NVIDIA mlx5, Azure netvsc, virtio).
- Three read-only helper scripts, invoked through `${CLAUDE_SKILL_DIR}/scripts/`:
  `dpdk_static_scan.py` (heuristic C/C++ scan for hot-path anti-patterns, ownership hazards and
  deprecated APIs; candidates, not verdicts), `dpdk_budget.py` (cycle budget per packet, mempool
  demand or a check of an existing pool against it, RX descriptor depth from the
  bandwidth-delay model) and `dpdk_env_probe.sh` (Linux
  host probe: hugepages per node, NIC NUMA node and driver, kernel-cmdline isolation, IOMMU,
  governor, DPDK version). Python scripts use the standard library only; the shell script is
  POSIX `sh`. Nothing runs automatically and nothing writes to the host.
- Method skeleton adapted from the `realtime-systems-coding` skill in oghie/skillsets (classify,
  gather facts, apply domain references, verify through named gates, report evidence and
  residual risk); domain content from the DPDK Programmer's Guide ("Writing Efficient Code",
  Mempool, Mbuf, Ring, RCU, EAL, Ethernet Device, Profile Your Application), the DPDK Linux GSG,
  Intel's "DPDK Performance Optimization Guidelines", Arm's "DPDK Tuning Guide" and Neoverse V2
  scalability analysis, AMD's EPYC DPDK tuning guides, Microsoft's Azure DPDK setup pages and
  the DPDK 25.11 / 26.03 / 26.07 release and deprecation notes.
