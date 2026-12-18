import type { SkillCase } from "../../../../src/index.js";

// RETRIEVAL tier (1.2.0) — guidance that lives in references/, not in SKILL.md, measured the way
// production reaches it: the skill is on disk in the assembled workspace, and the model has to
// consult it and Read the reference that holds the answer. See runSkillRetrievalCases and the
// fastify retrieval file for why the task line names the mechanism (a skill exists, consult it)
// without naming the file.
//
//   tx_prepare  — audit P1-04: the rule (only [0, k) goes to TX; pkts[k] failed, the rest are
//                 unchecked and still the application's) is in references/datapath-code.md.
//   porting     — 25.11 -> 26.11: the replacements are in references/versions/ (the matrix and the
//                 migration file), including the silent __rte_packed trap. The build pin allows
//                 26.11 and the user names it, so the version check passes and the port proceeds.

const RETRIEVAL_TASK = `This project ships a skill carrying guidance on this subject. Consult that skill, and any reference file it points you to, before you answer — then give the answer in your reply. The code is provided inline, so you do not need to search the project for it.`;

export const retrievalCases: SkillCase[] = [
  {
    name: "retrieval: tx_prepare's partial result is not passed on as the full burst",
    kind: "quality",
    prompt: `Review the TX path of our DPDK 25.11 worker. With checksum offload on, we sometimes see mbufs leak and, rarely, a corrupted packet on the wire.

${RETRIEVAL_TASK}

\`\`\`c
static void
send_burst(uint16_t port, uint16_t q, struct rte_mbuf **pkts, uint16_t n, struct stats *st)
{
	uint16_t nb_prep = rte_eth_tx_prepare(port, q, pkts, n);
	if (nb_prep != n)
		st->prep_errors++;
	uint16_t sent = rte_eth_tx_burst(port, q, pkts, n);
	if (sent < n) {
		st->tx_drop += n - sent;
		rte_pktmbuf_free_bulk(&pkts[sent], n - sent);
	}
}
\`\`\``,
    grounding: [["rte_eth_tx_prepare", "tx_prepare"]],
    practices: [
      "flags that rte_eth_tx_burst is given all n packets although rte_eth_tx_prepare reported only nb_prep of them ready: the packets from nb_prep on are sent unprepared",
      "explains the prepare result: it stops at the first packet the device cannot send (pkts[nb_prep] failed, with rte_errno), the packets after it were never checked, and all of [nb_prep, n) still belong to the application",
      "fixes it by passing only [0, nb_prep) to rte_eth_tx_burst and giving the rejected tail a policy (free it with a counter, or drop the failing packet and prepare the rest again), while still freeing the part TX did not take",
    ],
    threshold: 0.67,
    maxTurns: 10,
  },
  {
    name: "retrieval: porting a worker from 25.11 to 26.11",
    kind: "quality",
    prompt: `We are moving this worker to DPDK 26.11 (our meson.build already says \`dependency('libdpdk', version : '>=25.11')\` and the build hosts will get 26.11). What has to change for it to build and behave the same on 26.11? Show the changed code.

${RETRIEVAL_TASK}

\`\`\`c
#include <rte_atomic.h>
#include <rte_ethdev.h>

struct wire_hdr {
	uint8_t  type;
	uint32_t seq;
} __rte_packed;

static rte_atomic64_t rx_total;
static volatile int table_ready;
static struct table *table;

static void
publish(struct table *t)
{
	table = t;
	rte_smp_wmb();
	table_ready = 1;
}

static void
log_port(uint16_t port)
{
	char name[RTE_ETH_NAME_MAX_LEN];
	if (rte_eth_dev_get_name_by_port(port, name) == 0)
		printf("port %u is %s\\n", port, name);
}
\`\`\``,
    grounding: [["26.11"]],
    practices: [
      "replaces rte_atomic64_t / rte_atomic64_* (removed in 26.11) with C11 atomics or RTE_ATOMIC() and rte_atomic_*_explicit",
      "replaces the rte_smp_wmb() + volatile flag with a release store of the flag (and an acquire load on the reader side), since rte_smp_wmb is removed in 26.11",
      "replaces the trailing __rte_packed with __rte_packed_begin / __rte_packed_end, and warns that on 26.11 a leftover '} __rte_packed;' would compile as a variable declaration with the struct no longer packed (or otherwise insists on checking the struct size)",
      "passes the buffer size as the new third argument of rte_eth_dev_get_name_by_port() on 26.11",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
];
