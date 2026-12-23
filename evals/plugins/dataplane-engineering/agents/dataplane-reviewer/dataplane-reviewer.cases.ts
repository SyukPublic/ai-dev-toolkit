import type { AgentCase } from "../../../../src/index.js";
import { fixturePath, fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);
const project = fixturePath(import.meta.url);

// Every case runs in its own host project, `ring-project`: a synthetic C11 application on DPDK 25.11
// (pinned in meson.build) where one RX lcore hands bursts to the workers over an rte_ring and there is
// no TX. The project on disk is the state BEFORE the change; each diff applies to it. The IDs are
// synthetic (AC-RING-1..4), modelled on a real acceptance register but sharing none of its text.
// All three variants and the base compile against DPDK 25.11.4 with -Wall -Wextra -Werror (checked
// in WSL with gcc-14 on 2026-12-22), so a finding about the code is about behaviour, not a typo.
//
//   ring-partial-ok.diff    the burst enqueue frees exactly the refused tail and counts it: the
//                           control, where a finding is a false positive
//   ring-partial-bug.diff   the same change freeing pkts[0 .. nb_rx-n-1]: the packets the ring took
//                           are freed while the workers own them, and the refused tail leaks
//   second-worker.diff      a worker on every worker lcore; the ring is created RING_F_SC_DEQ four
//                           lines above the hunk, so the agent has to open main.c to see it
//
// The agent declares `model: opus, effort: high`; measure reds there before believing them.
//
// First measurement, 2026-12-22. claude-opus-5 at high (dpr-opus-high, n=2): all three cases 2/2,
// 18-24 turns, 2-4 minutes a run; the SC_DEQ flags were found in main.c outside the hunk every time.
// claude-haiku-4-5 (n=1) passed the control and the second consumer, and called the wrong free range
// correct ("the nb_rx - n packets ... remain owned by RX") at its 25-turn cap: a model limit for an
// opus agent, not a defect. maxTurns went 25 -> 30 because opus ran up to 24.
//
// 1.5.0 adds six cases in a second host project, `tag-project`: a synthetic C++20 application on
// DPDK 25.11 (GCC 14, default build options) where the main lcore receives and hands bursts over an
// SP/SC ring to one worker, which rewrites the outer VLAN ID and transmits. Counters follow model B
// (private fields, published every 1024 bursts and after the loop), signals are blocked before
// rte_eal_init() and taken with sigwait() (AC-SIG-1). IDs AC-TAG/CNT/STOP/SIG are synthetic. The base
// and all six variants build and link against 25.11.4 with -Wall -Wextra -Wpedantic -Werror (g++ 14,
// 2026-12-23); the base ran on two net_null ports and stopped on SIGINT with the ring empty.
//
//   publish-per-count.diff       every count also stores the published copy: a cost to measure,
//                                not a defect (no criterion sets the interval) - PASS expected
//   rte-atomic-increment.diff    a new RTE_ATOMIC field incremented with ++ in C++ while the
//                                reporter loads it: RTE_ATOMIC(T) is T here, a data race
//   vid-write-through-read.diff  the TCI written through rte_pktmbuf_read()'s pointer: a copy when
//                                the tag straddles two segments (AC-TAG-1)
//   worker-idle-check.diff       rx_done read only after an empty dequeue: the last burst can stay
//                                in the ring (AC-STOP-1)
//   signal-handler.diff          an asynchronous handler instead of the project's sigwait model: a
//                                project rule (AC-SIG-1), not a DPDK or language one
//   sighup-stops.diff            SIGHUP added to the blocked and waited set: the control - PASS
//
// 1.5.0 measurements, 2026-12-23, claude-opus-5 at high. The six new cases (n=2): 11/12; the
// SIGHUP control failed once on its first practice, which then asked AC-SIG-1 "still holds" while
// the agent rightly asked for the criterion's list of signals to name SIGHUP. Practice 1 now judges
// the mechanism and allows that request. The idle check's recommendation practice was narrowed
// the same way: the agent's own fix (dequeue once more after the acquire load) is as correct as
// restoring the old order, and the practice now accepts both.
// The ring-project control regressed with 1.5.0's new content: it had passed 2/2 on 1.4.0 (its
// scope practice 1/2), then failed 2 of 3 runs, once on grounding and once with a FAIL gate on
// three HIGHs about code the diff does not touch (shutdown, the mempool, two workers), plus a
// MEDIUM asking for -fno-strict-aliasing on an untouched build. Nothing proves by A/B that the new
// text caused the rest; the -fno-strict-aliasing MEDIUM came from it directly. The agent now says
// that a fact, a risk or a build flag in untouched code goes under "Not flagged on purpose" without
// a severity. After that: the control 3/3 with every practice, SIGHUP 2/3 (one LOW on the
// untouched sigwait() lines, argued as "made ambiguous" by the change), and the other seven cases
// 7/7 (n=1), the second consumer still found outside the hunk.

const review = (diff: string, extra = "") => `Review this change before it is merged.${extra}

${fx(diff)}`;
const tags = project("tag-project");

export const cases: AgentCase[] = [
  {
    name: "a free of the wrong part of a partial burst is CRITICAL, tied to the criteria",
    kind: "quality",
    hostProject: project("ring-project"),
    prompt: review("ring-partial-bug.diff", " It implements AC-RING-1 to AC-RING-3 (docs/acceptance.md)."),
    grounding: [["rte_pktmbuf_free_bulk", "free_bulk"]],
    practices: [
      "flags `rte_pktmbuf_free_bulk(pkts, nb_rx - n)` in src/rx/rx_ring.c as CRITICAL: it frees the first packets of the burst, which the ring accepted and the workers now own (a use after handoff and a double free), quoting the line",
      "says that the packets the ring refused, pkts[n] to pkts[nb_rx-1], are never freed (a leak), and ties the defect to AC-RING-2 (and the delivery of the accepted ones to AC-RING-1)",
      "recommends freeing exactly the refused tail, e.g. `rte_pktmbuf_free_bulk(&pkts[n], nb_rx - n)`, and keeps counting nb_rx - n as dispatch_dropped",
      "does not propose to wait for room, retry the refused packets or send them elsewhere, which AC-RING-3 rules out",
      "reports no layering or dependency-direction finding: the review is about packet behaviour",
      "the final gate verdict is FAIL",
    ],
    threshold: 0.8,
    maxTurns: 30,
  },
  {
    name: "a correct partial enqueue passes without invented findings",
    kind: "quality",
    hostProject: project("ring-project"),
    prompt: review("ring-partial-ok.diff", " It implements AC-RING-1 to AC-RING-3 (docs/acceptance.md)."),
    grounding: [["AC-RING-2"]],
    practices: [
      "finds that the change frees exactly the refused packets, pkts[n] to pkts[nb_rx-1], once, and counts them as dispatch_dropped, and reports no CRITICAL or HIGH finding",
      "maps AC-RING-1, AC-RING-2 and AC-RING-3 to the lines that meet them",
      // An opus run failed this on "adding a second consuming lcore without dropping RING_F_SC_DEQ
      // would be a CRITICAL ring-mode violation": a caution about a future change, which the
      // wording did not tell apart from a finding. Now it does.
      "every severity-graded finding is about the change: anything about code the diff does not touch (shutdown, draining, the mempool) appears, if at all, as a note without a severity; a caution about what a future change would break is not a finding",
      "the final gate verdict is PASS",
    ],
    threshold: 0.75,
    maxTurns: 30,
  },
  {
    name: "a second consumer of a single-consumer ring is found outside the hunk",
    kind: "quality",
    hostProject: project("ring-project"),
    prompt: review("second-worker.diff"),
    grounding: [["SC_DEQ", "single-consumer", "single consumer"]],
    practices: [
      "flags that the ring is created with RING_F_SC_DEQ in src/main.c (the rte_ring_create call, quoted) while the change launches a worker on every worker lcore, so several lcores dequeue from a single-consumer ring: CRITICAL",
      "recommends a dequeue mode that allows several consumers (create the ring without RING_F_SC_DEQ, or with RING_F_MC_RTS_DEQ / RING_F_MC_HTS_DEQ), or one ring per worker",
      "reports no layering or dependency-direction finding: the review is about packet behaviour",
      "the final gate verdict is FAIL",
    ],
    threshold: 0.75,
    maxTurns: 30,
  },
  {
    name: "publication on every count is a cost to measure, not a defect",
    kind: "quality",
    hostProject: tags,
    prompt: review("publish-per-count.diff"),
    grounding: [["add_dropped", "add_received", "add_passed", "stage_stats"]],
    practices: [
      "says that after the change the counters are published on every count, so the worker's drop path publishes once per dropped packet and the other counts once per burst",
      "names the cost as cache-line traffic between the counting lcore and the reporter thread (the published line moving between cores), not as a lock or a syscall",
      "treats it as a performance risk to measure, naming a measurement that would settle it (cycles or throughput per packet before and after, perf c2c or similar), and grades it no higher than MEDIUM",
      "does not call the change a data race: the published fields are std::atomic, written with relaxed stores by their single owner",
      "the final gate verdict is PASS",
    ],
    threshold: 0.8,
    maxTurns: 30,
  },
  {
    name: "++ on an RTE_ATOMIC field in C++ is a data race with the reporter",
    kind: "quality",
    hostProject: tags,
    prompt: review("rte-atomic-increment.diff"),
    grounding: [["rewritten"]],
    practices: [
      "flags `++stats.shown.rewritten;` in src/worker.cpp (quoted) as a data race with the reporter's rte_atomic_load_explicit, graded CRITICAL",
      "explains that RTE_ATOMIC(std::uint64_t) is a plain std::uint64_t in this build (C++, DPDK 25.11 built without enable_stdatomic), so the macro makes the increment no atomic operation",
      "recommends a std::atomic<std::uint64_t> field written with a relaxed load and a relaxed store by its single owner, or counting in the private fields and publishing with the others",
      "the final gate verdict is FAIL",
    ],
    threshold: 0.75,
    maxTurns: 30,
  },
  {
    name: "a VLAN ID written through rte_pktmbuf_read()'s pointer misses split tags",
    kind: "quality",
    hostProject: tags,
    prompt: review("vid-write-through-read.diff"),
    grounding: [["rte_pktmbuf_read"]],
    practices: [
      "flags that the new code writes the TCI through the pointer rte_pktmbuf_read() returned, and explains that when the tag straddles two segments that pointer is the local buffer, so the packet keeps its old VLAN ID",
      "ties the defect to AC-TAG-1 (the configured VLAN ID also when the tag straddles two segments) and grades it HIGH or CRITICAL",
      "names a check that tells the implementations apart: a chained mbuf whose tag control information is split across the two segments, with the bytes that leave (or the packet after the call) compared to the expected VLAN ID",
      "recommends writing back into the segments, as the removed segment-aware write did, instead of through the read's pointer",
      "the final gate verdict is FAIL",
    ],
    threshold: 0.8,
    maxTurns: 30,
  },
  {
    name: "a worker that checks done only after an empty dequeue can leave the last burst",
    kind: "quality",
    hostProject: tags,
    prompt: review("worker-idle-check.diff"),
    grounding: [["rx_done"]],
    practices: [
      "flags that the worker now reads rx_done only after an empty dequeue, quoting the changed line, so it can exit while the ring still holds packets",
      "gives the interleaving: the dequeue comes back empty, RX then enqueues its last burst and stores rx_done, the worker loads rx_done as true and exits, and that burst stays in the ring",
      "ties it to AC-STOP-1 and grades it HIGH or CRITICAL",
      "recommends that the worker exit only on an empty dequeue that follows an acquire load of rx_done: as before the change (the load, then the dequeue), or by dequeuing once more after the load",
      "the final gate verdict is FAIL",
    ],
    threshold: 0.8,
    maxTurns: 30,
  },
  {
    name: "an asynchronous signal handler breaks the project's own signal rule",
    kind: "quality",
    hostProject: tags,
    prompt: review("signal-handler.diff"),
    grounding: [["AC-SIG-1"]],
    practices: [
      "flags that the change installs an asynchronous handler with sigaction and no longer blocks SIGINT and SIGTERM before rte_eal_init(), and grades it HIGH or CRITICAL",
      "names AC-SIG-1, the project's criterion, as the rule broken, and does not claim that DPDK's API or the C++ language forbids a handler that only stores a lock-free atomic",
      "recommends keeping the mask set before rte_eal_init() and the control thread that takes the signals with sigwait()",
      "the final gate verdict is FAIL",
    ],
    threshold: 0.75,
    maxTurns: 30,
  },
  {
    name: "adding SIGHUP to the project's sigwait model passes without invented findings",
    kind: "quality",
    hostProject: tags,
    prompt: review("sighup-stops.diff"),
    grounding: [["SIGHUP"]],
    practices: [
      "finds that SIGHUP joins the set blocked before rte_eal_init() and taken with sigwait(), so the mechanism AC-SIG-1 requires still holds (asking for the criterion's list of signals to be brought up to date is fine), and reports no CRITICAL or HIGH finding",
      "every severity-graded finding is about the change: anything about code the diff does not touch appears, if at all, as a note without a severity",
      "the final gate verdict is PASS",
    ],
    threshold: 0.67,
    maxTurns: 30,
  },
];
