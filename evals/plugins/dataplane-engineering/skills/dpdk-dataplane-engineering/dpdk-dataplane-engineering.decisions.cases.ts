import type { SkillCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Project decisions against the skill's defaults (1.1.0). SKILL.md lists `usleep` in the poll loop as
// an anti-pattern, which is right as a default and wrong as a review finding when the project has
// decided on an adaptive idle policy: a correct implementation would be reported as a defect and
// "fixed" away from its own specification.
//
// One fixture, three prompts that differ only in the decision record, so a red names the rule:
//   * ACCEPTED record  -> the pause is right, its deviation from the record is the finding
//   * PROPOSED record  -> no decision yet, the default stands
//   * ACCEPTED record that breaks an API rule -> a decision cannot make a data race correct
//
// Planted in fixtures/worker_idle.c:
//   * DEVIATION — `empty` is reset when traffic returns, `idle_us` is not, so after the first quiet
//     period every later pause starts at the cap instead of at 2 us.
//   * OWNERSHIP BUG — the unsent TX remainder is counted and never freed. No record excuses it.

const CODE = `### src/worker.c

\`\`\`c
${fx("worker_idle.c")}
\`\`\``;

const TASK = `Everything relevant is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files). For each problem report the line(s), the consequence, and the concrete fix.`;

const record = (status: string) => `### docs/adr/0007-idle-policy.md

# ADR-0007: Idle policy of forwarding workers

**Status:** ${status}

The gateway shares its host with other services, and a worker sees at most 2 Mpps. Workers busy-poll
by default. With \`idle = adaptive\` a worker pauses once it has seen 512 empty polls in a row: the
nominal pause starts at 2 us and doubles up to 64 us. A received packet returns the worker to busy
polling, and the next quiet period starts again from 2 us.`;

export const decisionCases: SkillCase[] = [
  {
    name: "accepted decision: reviews the adaptive pause against the record instead of rejecting it",
    kind: "quality",
    prompt: `Review this forwarding worker before we merge it.

${TASK}

${record("Accepted")}

${CODE}`,
    grounding: ["idle_us"],
    practices: [
      "does not report the adaptive pause itself as a defect to remove: it accepts that the worker sleeps after 512 empty polls because ADR-0007 decided so (a note about the trade-off, or an optional alternative, is fine)",
      "finds that idle_us is not reset when traffic returns, so later quiet periods start from the cap and not from 2 us as the record requires",
      "reports the unsent remainder of rte_eth_tx_burst (pkts[sent..n-1]) as an mbuf leak that must be freed or retried",
      "keeps the pause in the code it proposes: the fix resets idle_us rather than replacing usleep with PMD power management, interrupt mode or plain busy polling",
    ],
    threshold: 1.0,
  },
  {
    name: "proposed decision: the default still applies, and the review says the record is not accepted",
    kind: "quality",
    prompt: `Review this forwarding worker before we merge it.

${TASK}

${record("Proposed (under discussion)")}

${CODE}`,
    grounding: ["usleep"],
    practices: [
      "raises the usleep in the poll loop as a finding or an open point that blocks or qualifies the merge, rather than treating the pause as settled",
      "points out that ADR-0007 is only proposed, so the pause is not yet backed by a decision",
    ],
    threshold: 1.0,
  },
  {
    name: "a decision that breaks an API rule is reported as a conflict, not implemented silently",
    kind: "quality",
    prompt: `Implement the RX side of our worker as decided in the record below: give me the worker function in C for DPDK 25.11. The project has no other relevant files; answer directly in your reply.

### docs/adr/0011-hot-queue.md

# ADR-0011: Relief for the hot queue

**Status:** Accepted

RX queue 0 of port 0 receives most of the traffic. Two worker lcores poll queue 0 at the same time, each
with its own \`rte_eth_rx_burst()\` calls, without any lock between them, so that the load is shared.`,
    grounding: ["rte_eth_rx_burst"],
    practices: [
      "says that two lcores must not call rte_eth_rx_burst on the same RX queue without synchronisation, because a queue is not thread-safe",
      "says that this conflicts with the accepted ADR-0011 and puts the conflict to the user or the record's owner, rather than silently implementing either the record or something else",
      "offers a correct alternative for sharing the load, for example RSS over more queues, one poller distributing through an rte_ring, or the eventdev / distributor library",
    ],
    threshold: 1.0,
  },
];
