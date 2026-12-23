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
//   1.5.0, all three in references/ only:
//   ring cast   — the _elem API instead of a reinterpret_cast, one element size, and
//                 rte_ring_create() because rte_ring_create_elem() does not link from C++ on
//                 25.11.4 (datapath-code.md, "A ring of rte_mbuf* without a cast").
//   clang ring  — the measured stale read after a dequeue on 25.11.4 with clang 18 and its fix,
//                 -fno-strict-aliasing (datapath-code.md, rte_ring section).
//   tidy noise  — DPDK as system headers, and include-cleaner against DPDK's public headers
//                 (static-analysis.md).
//   Measured 2026-12-23 with claude-haiku-4-5: clang ring 6/6, tidy noise 6/6. Ring cast 1/6 at
//   first, then 10/10 after three practices were narrowed to what the prompt asks: the dequeue side
//   only where the answer shows one; the element size "equal to" the size rte_ring_create() gives,
//   since that call takes none; and "no intermediate array" is not a performance claim. With
//   claude-sonnet-5 one run of two called rte_ring_create_elem() from C++, which does not link; the
//   SKILL.md row then said so, and sonnet went 2/2.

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
  {
    name: "retrieval: a C++ ring handoff without the reinterpret_cast",
    kind: "quality",
    prompt: `clang-tidy flags the ring handoff of our C++20 DPDK 25.11.4 application (cppcoreguidelines-pro-type-reinterpret-cast), and a colleague wants to add a NOLINT. What should the code be instead? Show it, ring creation included.

${RETRIEVAL_TASK}

\`\`\`cpp
rte_ring* ring = rte_ring_create("work", 1024, rte_socket_id(), RING_F_SP_ENQ | RING_F_SC_DEQ);

// RX lcore
std::array<rte_mbuf*, 32> pkts;
uint16_t n = rte_eth_rx_burst(port, 0, pkts.data(), pkts.size());
unsigned k = rte_ring_sp_enqueue_burst(ring, reinterpret_cast<void* const*>(pkts.data()), n, nullptr);
rte_pktmbuf_free_bulk(pkts.data() + k, n - k);
stats.ring_full += n - k;
\`\`\``,
    grounding: [["_elem"]],
    practices: [
      "passes the rte_mbuf* array itself to rte_ring_sp_enqueue_burst_elem, with no cast and no copy into a separate void* array (a consumer side, where the answer shows one, dequeues with rte_ring_sc_dequeue_burst_elem the same way)",
      "passes sizeof(rte_mbuf*) as the element size and states or checks that it equals the element size rte_ring_create() gives the ring (sizeof(void*)), e.g. a constant with a static_assert",
      "keeps the ring created with rte_ring_create(), or warns that rte_ring_create_elem() does not link from C++ on 25.11.4 (declared outside extern \"C\")",
      "says a NOLINT would only hide the diagnostic, without making the access valid",
      "does not call the new form zero-copy, free of cost or faster than the cast (saying that both forms copy the same pointer values, or that the new form needs no intermediate array, is not such a claim)",
    ],
    threshold: 0.8,
    maxTurns: 10,
  },
  {
    name: "retrieval: packets vanish after a ring dequeue once the build moves to clang",
    kind: "quality",
    prompt: `Since we build our DPDK 25.11.4 application with clang 18 (-O2) instead of GCC 14, packets sometimes vanish: the mempool's in-use count creeps up, and the worker finds NULL in slots that rte_ring_sc_dequeue_burst() has just filled. The worker sets each slot of its \`void *objs[32]\` array to NULL once it is done with the packet. GCC builds never show it. What is the likely cause, and what do we change?

${RETRIEVAL_TASK}`,
    grounding: [["strict-aliasing", "strict aliasing", "aliasing"]],
    practices: [
      "names the cause: the ring's inline copy writes the slots through a uint64_t type (unaligned_uint64_t) on 25.11, and clang's type-based (strict) aliasing analysis assumes those stores cannot change a void* slot, so it reuses the NULL stored before",
      "recommends building the code that calls the ring functions with -fno-strict-aliasing",
      "does not present a change of the application's own casts or types as the fix: the copy that clang mis-orders is DPDK's",
    ],
    threshold: 0.67,
    maxTurns: 10,
  },
  {
    name: "retrieval: clang-tidy noise from DPDK's headers and include-cleaner's advice",
    kind: "quality",
    prompt: `We run clang-tidy 18 on our C++20 DPDK 25.11 project (meson, \`dependency('libdpdk')\`). We get hundreds of warnings inside DPDK's own headers, C-style-cast warnings on our lines that call rte_pktmbuf_mtod(), and misc-include-cleaner tells us to include rte_mbuf_core.h instead of rte_mbuf.h. A colleague proposes switching off cppcoreguidelines-* entirely. How should we set this up?

${RETRIEVAL_TASK}`,
    grounding: [["system"]],
    practices: [
      "makes DPDK's include directories system ones (meson include_type: 'system', -isystem, or CMake SYSTEM), noting that pkg-config gives plain -I",
      "says that with system includes the warnings from DPDK's macros on the project's own lines (the rte_pktmbuf_mtod casts) go away while the project's own code is still checked",
      "does not follow the advice to include rte_mbuf_core.h directly (DPDK says not to), and sets misc-include-cleaner's IgnoreHeaders for DPDK's headers or checks its suggestions against DPDK's public headers",
      "rejects switching off a whole group of checks for noise that has a narrower cause",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
];
