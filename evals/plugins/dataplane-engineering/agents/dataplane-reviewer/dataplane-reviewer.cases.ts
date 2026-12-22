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

const review = (diff: string, extra = "") => `Review this change before it is merged.${extra}

${fx(diff)}`;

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
];
