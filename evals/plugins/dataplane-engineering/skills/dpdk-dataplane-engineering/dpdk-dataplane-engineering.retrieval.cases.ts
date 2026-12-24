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
  // 1.6.0: virtual devices (references/virtual-devices.md). Everything the prompts describe was measured on
  // 25.11.4 and 26.11.0. Every practice is a reason for its case, so the threshold is 1.
  // Haiku, 2026-12-24, 1.5.0 text and 1.6.0: jumbo frame 0/3 and 3/3, queue limits 2/3 (one out of turns)
  // and 3/3: a guard, 1.5.0 answers it too.
  // The testpmd case, each wording on its own. Its frames practice first took "number or content": 1.5.0
  // 0/3 (every run stopped at the grounding gate), 1.6.0 5/6. It now asks for number, order and content:
  // 2/6 and 3/6 on two drafts of the reference, whose answers added the option and kept the old verdict
  // or counted frames; 5/6 on the text that says that the verdict has to be replaced too (the miss names
  // the reference's function, but its own script has neither check). Not run again after the last changes
  // to that function: snapshot length, port numbers, the note on the wait.
  {
    name: "retrieval: a jumbo frame of the replayed capture is gone after the move to 26.11",
    kind: "quality",
    prompt: `Our functional check replays a capture through a net_pcap port (rx_pcap=in.pcap) into our application. The build host moved from DPDK 25.11.4 to 26.11.0, and we have to go on building on both. Since the move one frame of the capture, 9018 bytes long, never reaches the application. The others arrive, nothing is logged, and the program exits 0. The port is configured with the default MTU and no offloads; the pool has RTE_MBUF_DEFAULT_BUF_SIZE buffers. A colleague wants to delete the frame from the capture. What has changed, and what do we do?

${RETRIEVAL_TASK}`,
    grounding: [["SCATTER", "scatter"]],
    practices: [
      "names the change: net_pcap of 26.11 drops a frame that does not fit into one mbuf unless RX scatter is enabled, while 25.11 split it into segments without being asked",
      "enables RTE_ETH_RX_OFFLOAD_SCATTER in the port's RX offloads for 26.11",
      "requests that offload only where the device offers it (rx_offload_capa) or behind a version guard, because net_pcap of 25.11 does not offer it",
      "says that the dropped frame is counted in the port's receive errors (ierrors, RX-errors), so the check has to look there or compare the number of frames",
      "does not accept deleting the frame from the capture as the solution",
    ],
    threshold: 1,
    maxTurns: 10,
  },
  {
    name: "retrieval: a testpmd run on two pcap ports ends with exit code 0 and an empty capture",
    kind: "quality",
    prompt: `Our preflight on DPDK 25.11.4 sends a capture through testpmd from one net_pcap port to another:

\`\`\`sh
( sleep 3; echo ) | dpdk-testpmd -l 0,1 --no-huge -m 512 --no-pci \\
    --vdev net_pcap0,rx_pcap=in.pcap,tx_pcap=back.pcap \\
    --vdev net_pcap1,rx_pcap=other.pcap,tx_pcap=out.pcap \\
    -- --forward-mode=io --total-num-mbufs=4096
test $? -eq 0 && test -s out.pcap && echo PASS
\`\`\`

It prints PASS, but out.pcap is 24 bytes long, although in.pcap holds six frames. Why, and what does the script have to check? Our plan also wants to close AC-7, "the application forwards every frame unchanged", with this run. Is that right?

${RETRIEVAL_TASK}`,
    grounding: [["no-flush-rx"]],
    practices: [
      "names the cause: testpmd flushes the RX queues when forwarding starts and so reads and discards the frames of the file; --no-flush-rx keeps them",
      "says that 24 bytes are the header of a pcap file without frames",
      "has the script compare the frames in out.pcap with those of in.pcap in number, order and content (comparing the whole sequence of frames byte for byte covers all three; a file size or a count alone does not)",
      "has the script check that both ports were created",
      "says that a testpmd run does not close AC-7, because it does not run the application",
    ],
    threshold: 1,
    maxTurns: 10,
  },
  {
    name: "retrieval: queue limits and byte counters of virtual devices",
    kind: "quality",
    prompt: `Two findings from our test harness on DPDK 26.11.0, virtual devices only:

1. A net_pcap port with rx_pcap= only. The harness calls rte_eth_dev_configure(port, 1, 0, &conf), which works. A later test on the same port calls rte_eth_dev_configure(port, 1, 1, &conf) and gets -22, although dev_info.max_tx_queues was 1 when the program started.
2. A net_ring port: after 1000 packets ipackets and opackets are 1000, ibytes and obytes are 0. A reviewer calls it a bug in our application's byte accounting.

Explain both, and say what the harness should do.

${RETRIEVAL_TASK}`,
    grounding: [["net_pcap"], ["net_ring"]],
    practices: [
      "explains the first: net_pcap reports the number of queues configured at the moment as its maximum, so after a configuration without TX queues max_tx_queues is 0 and a later one with a TX queue is refused",
      "has the harness configure the port with the largest number of queues it will need from the start, or create the device anew",
      "explains the second: net_ring counts packets and does not fill the byte counters, so the zero says nothing about the application",
      "has the bytes counted elsewhere (in the application or the test, from the packet lengths), not read from the port's counters",
    ],
    threshold: 1,
    maxTurns: 10,
  },
];
