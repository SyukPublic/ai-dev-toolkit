# DPDK code review checklist

Review in two passes: correctness first (bugs that corrupt, leak or crash), then performance
(cycles). Where its rules cover what you review (hot-path anti-patterns, unchecked TX, prepare and
enqueue results, frees after a handoff, plain operations on `RTE_ATOMIC` fields, the API of the
target branch), or the project requires it,
run `python3 scripts/dpdk_static_scan.py --dpdk <target> <path>` (paths here are relative to the
skill's directory): it lists candidates with line numbers. Every hit still needs the
surrounding code read, and **zero hits is not an acceptance criterion**: the scanner matches
patterns in single files, it does not follow ownership through calls, C++ objects or early
returns. Report findings with file:line, the consequence, and a concrete fix. Cross-check each
finding against the semantics in datapath-code.md before asserting it.

Before the passes:

- Settle the target DPDK version ("Target DPDK version" in SKILL.md; `python3
  scripts/dpdk_versions.py detect --project <root>`). A conflict between the sources stops the
  review: report it as the only finding until it is resolved.
- List the project decisions that touch this code and their status ("Project decisions outrank
  these defaults" in SKILL.md). Where an accepted one exists, the checklist item below becomes
  "does the code do what the record says?".
- Name the question each check you run answers ("Choose checks by the question they answer" in
  SKILL.md). Items the change cannot affect are N/A for this review; a check whose inputs have not
  changed is not run again without a reason.
- Mark an item **N/A** where the code has no such path (an application without TX has no
  `tx_burst` or `tx_prepare` items) and say so; do not drop it silently.

## Pass 1: correctness

**mbuf lifecycle (check every path):**

- [ ] Every mbuf from `rx_burst` reaches exactly one outcome per stage: accepted by `tx_burst`,
      a successful ring enqueue whose consumer stage in turn owes an outcome, or processed or
      dropped and then freed, with the counter of that outcome (a free is not a drop). Error and
      early-return paths are where leaks hide.
- [ ] `tx_burst` return value checked; the packets it did not accept, `pkts[sent..n-1]`, freed or
      retried with a bound.
      Ignoring it leaks under backpressure only, so it "works in the lab".
- [ ] No access to an mbuf after a successful TX or ring enqueue (use-after-free with delayed
      symptoms).
- [ ] Ring enqueue result checked: a single-object enqueue that fails leaves the object with the
      producer, burst variants return how many were taken and the remainder is still the
      caller's. An object is freed only when the enqueue did **not** take it; a free right after
      an enqueue with no branch on its result is a double free waiting to happen.
- [ ] C++ owners (`unique_ptr` with an mbuf deleter, a burst owner) give up only the packets
      the driver or ring accepted (`release()` / a released prefix), never touch a packet after
      releasing it, and free on every early return and exception path. A burst reaches a ring
      without a `reinterpret_cast`: the `_elem` API with one element size at creation, enqueue
      and dequeue, or a `void *` batch turned back with `static_cast` per element.
- [ ] Clones: no writes into shared data; headers modified only after exclusive ownership is
      established (`rte_pktmbuf_copy`, or refcount 1).
- [ ] `append` / `prepend` / `adj` / `trim` / `rte_vlan_insert` return values checked: no room,
      no headroom, or a shared mbuf are failures to count.
- [ ] `data_len` vs `pkt_len` used correctly; multi-segment packets handled or explicitly
      rejected (`nb_segs > 1`), and rejecting them is something the project allows.
- [ ] Headers that can straddle segments: length checked before the read; a pointer from
      `rte_pktmbuf_read()` may be a copy, so a write through it changes nothing; a write goes back
      into the segments, each of which is direct with refcount 1. In C++ a field is copied out with
      `std::memcpy` into a local and its byte order converted, which makes the access well defined
      and is no promise of a single load.
- [ ] `rte_eth_tx_prepare()` used where checksum/TSO offloads need it, on writable mbufs, **and
      its result k used**: only `[0, k)` goes to `tx_burst`; `pkts[k]` failed and `[k+1, n)` were
      never checked, and both have a policy (drop and count, or drop `pkts[k]` and prepare the
      rest again). N/A without TX.
- [ ] `RTE_ETH_TX_OFFLOAD_MBUF_FAST_FREE` requested only where one pool, refcount 1 and direct
      mbufs hold for the whole queue.

**Shared state:**

- [ ] Flow state keyed by the full key the application's semantics define, compared on every
      lookup. The RSS hash (`m->hash.rss`) is at most a bucket selector or a precomputed hash used
      the same way on insert and lookup, and only when `RTE_MBUF_F_RX_RSS_HASH` is set. A table
      indexed or keyed by the hash alone merges colliding flows.
- [ ] Counters read by another thread while the workers run (stats thread, telemetry): either a
      relaxed atomic per counter with a single-writer relaxed store, or private plain fields that
      the owner publishes into separate atomic fields at an interval **and once more after its
      loop** (the last periodic copy misses the last bursts), or reads only after the join. Ask
      who writes, who reads and when, how often each side touches the field, and what else the
      reader expects to see; the number of writers alone settles none of it. A reader that needs
      several fields to agree gets a snapshot (`rte_seqlock_t`, the totals after the join):
      relaxed fields are not one moment.
- [ ] `RTE_ATOMIC` fields touched only through `rte_atomic_*_explicit`. A `++`, `+=`, `=` or a
      plain read is a plain access in the default build and in C++ (a race with a live reader)
      and a seq_cst read-modify-write in C with `enable_stdatomic=true`; which one depends on the
      language, the install's `RTE_ENABLE_STDATOMIC` and the version (datapath-code.md, "What
      `RTE_ATOMIC(T)` is"). Own C++ fields are `std::atomic`; DPDK's structures are reached through
      DPDK's API.
- [ ] Read-mostly tables: a swapped pointer publishes the new version, and the old one is
      neither freed nor rewritten until a grace period started after the swap has ended (QSBR).
      A wait counted in the writer's own iterations or in time is a finding.

**Initialisation and configuration:**

- [ ] `rte_eal_init` return checked; `argc`/`argv` shifted by its return value.
- [ ] Ports iterated with `RTE_ETH_FOREACH_DEV`; port count checked; link status waited for
      before any traffic conclusion.
- [ ] Offloads intersected with `rte_eth_dev_info_get` capabilities; RSS hash functions within
      `flow_type_rss_offloads`.
- [ ] `rte_eth_dev_adjust_nb_rx_tx_desc` called; descriptor counts within `rx_desc_lim` /
      `tx_desc_lim`.
- [ ] Queue setup `socket_id` matches the NIC's socket; `rte_eth_dev_socket_id()`'s -1 handled
      as "any", not used as an index; one pool per socket where needed.
- [ ] Mempool size covers descriptors + in-flight + caches (formula in memory-numa.md);
      `cache_size` sane for the DPDK version in use.
- [ ] RX/TX queue to lcore mapping: no queue polled by two lcores (queues are not
      thread-safe), TX queue per lcore unless `RTE_ETH_TX_OFFLOAD_MT_LOCKFREE`, and the mapping
      does not assume lcore ids are dense (`rte_lcore_id()` as an array index needs
      `RTE_MAX_LCORE`; as a queue id it is a bug).
- [ ] Objects (pools, rings, tables) created on the main lcore before workers launch.
- [ ] Code that calls the ring enqueue and dequeue functions, built by clang against 25.11.x, has
      `-fno-strict-aliasing`: without it a dequeued pointer was measured to read back as the slot's
      earlier value (datapath-code.md, "Cross-core communication: rte_ring").

**Lifecycle and robustness:**

- [ ] Run to completion: signal -> atomic stop flag -> workers finish the burst in hand and exit
      -> `rte_eth_dev_stop` / `close` -> `rte_eal_cleanup`.
- [ ] Pipeline: RX stops first and publishes "done" (release) after its last enqueue; each
      consumer exits only after seeing "done" (acquire) *and then* an empty dequeue; the main
      lcore joins, checks every ring is empty, then stops ports and frees rings before pools.
      A shared flag that every stage obeys at once is a finding: packets already enqueued are lost.
- [ ] The signal handler only stores to a lock-free atomic (checked: `ATOMIC_BOOL_LOCK_FREE == 2`,
      `std::atomic<bool>::is_always_lock_free`), or signals are blocked before `rte_eal_init()`
      and taken with `sigwait()` in a control thread.
- [ ] Loop condition reads the stop flag with an atomic load (`volatile` alone is a finding).
- [ ] Device events registered where a VF can be revoked or reset
      (`RTE_ETH_EVENT_INTR_RMV`, `RTE_ETH_EVENT_INTR_RESET`, recovery events); no device close
      inside the callback.
- [ ] No undefined behaviour on packet data: unaligned accesses go through
      `unaligned_uint32_t` / `memcpy` idioms on strict platforms; header structs are reached
      via `rte_pktmbuf_mtod` (the accepted aliasing pattern), bounds checked against
      `data_len`.
- [ ] Control threads have a CPU outside the dataplane set.

## Pass 2: performance

Work through the anti-pattern table in SKILL.md; additionally:

- [ ] Burst sizes 32-64 end to end (RX, rings, TX), multiples of 8; a burst of 1 anywhere
      serialises the pipeline. Low-rate TX paths use `rte_eth_tx_buffer` with a drain timer.
- [ ] Zero per-packet: syscalls, `malloc` / `rte_malloc`, `pktmbuf_alloc` + copy, printf/log,
      locks or RMW atomics on shared data, floating point.
- [ ] Stats per-lcore and cache-aligned (`__rte_cache_aligned` + `RTE_CACHE_GUARD`, or lcore
      variables); no counter written by two lcores (the live-reader rule is in Pass 1).
- [ ] Counter publication: a published atomic field written on every packet, or kept on the cache
      line of the owner's hot fields, costs line transfers that grow with how often the reader
      looks. Report it as a risk with the measurement that would settle it (cycles per packet
      before and after on the same traffic, `perf c2c`), and as a defect only where the project's
      contract fixes the interval or a measurement shows the cost.
- [ ] Division or modulo by variables in the loop; a `& (n - 1)` mask only where n is a power of
      two (round-robin over a configured worker count needs a wrapping index).
- [ ] Prefetch present in loops that touch packet data after a lookup gap, and on ring
      consumers.
- [ ] Cold paths out of line; hot helpers `static inline`.
- [ ] Shared read-mostly tables: RCU (a swapped pointer plus QSBR), not rwlocks; readers report
      quiescent state once per iteration.
- [ ] Busy-poll `continue` on an empty RX is fine; `usleep` / `sched_yield` in the datapath is
      not, unless an accepted project decision asks for an adaptive pause: then check its
      threshold, its cap, and that traffic resets both the counter and the pause. If power
      matters and nothing is decided, PMD power management or interrupt mode.
- [ ] Offload requests that would knock the PMD off its vector path are deliberate.
- [ ] Ring modes match the deployment (SP/SC where true; RTS/HTS when lcores can be
      preempted).

## Red flags that deserve a comment even when "working"

- Hardcoded socket 0, queue counts or port ids: breaks on redeploy.
- Magic numbers for pool, ring or descriptor sizes without the formula.
- `rte_eth_promiscuous_enable` unconditionally (may be intended; ask).
- Deprecated or removed APIs for the target branch: the scanner's `removed-api`,
  `deprecated-api` and `api-signature` hits, checked against versions/compatibility-matrix.md.
  The usual ones: `rte_atomicNN_*` and `rte_smp_*mb` (deprecated in 25.11, removed in 26.11),
  `__rte_packed` (a syntax error on 25.11, a silent unpacked struct on 26.11), queue stats mapping,
  the `rte_ipv6_hdr` bitfields (wrong bits on little-endian even on 25.11), KNI (gone in 23.11;
  virtio-user or tap), master/slave lcore names, pre-21.11 macro names (`PKT_RX_*`,
  `DEV_TX_OFFLOAD_*`, `ETH_RSS_*`), `rte_eth_stats` queue fields (gone in 25.11), names that never
  existed (`RTE_RING_F_*`, `RTE_MBUF_INDIRECT`). In run scripts: `-c` / `-s` coremasks
  (deprecated), `-w` and `--master-lcore` (removed: `-a`/`--allow`, `--main-lcore`), Makefile
  builds. Not removed: `--socket-mem` / `--socket-limit` still parse as aliases of
  `--numa-mem` / `--numa-limit`.
- A pool created with `SOCKET_ID_ANY` on a multi-socket target.
- Per-lcore arrays sized by anything other than `RTE_MAX_LCORE`.

## Reporting format

Group findings as **Bugs** (correctness: will misbehave), **Performance** (cycles left on the
table, with the estimated impact: "serialises all cores", "about 10x per-packet cost") and
**Hygiene** (portability, deprecations). Lead with the two or three findings that explain the
user's observed symptom when one was reported, say for each deviation from a project decision
which record it breaks, state which verification gates from SKILL.md the
code fails, and finish with the corrected hot loop when the fix is non-trivial.
