import type { SkillCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Content tier for dataplane-engineering:dpdk-dataplane-engineering. Only SKILL.md is injected
// (no tools), so every practice below is grounded in what SKILL.md itself states: the hot-path
// contract, the anti-pattern table, the verification gates, the numbers and the version notes.
// The references/ files (the canonical loop, the mempool formula, the tuning ladder) are NOT in
// context here; a practice that needs them would measure retrieval, which this tier cannot do.
//
// The review fixture plants fourteen defects in a 95-line forwarding worker, each one a row of
// the anti-pattern table, and one deliberately-correct pattern (the MAC swap in place through
// rte_pktmbuf_mtod) that the review must not invent a problem with. Prompts stay neutral so
// eval:benchmark measures honest lift.

const REVIEW_TASK = `The code is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files).

For each problem report the line(s), the consequence, and the concrete fix. Lead with the findings that explain the observed symptom.`;

const file = (path: string, fixture: string, lang = "c") =>
  `### ${path}\n\n\`\`\`${lang}\n${fx(fixture)}\n\`\`\``;

export const cases: SkillCase[] = [
  {
    name: "slow-forwarder review finds the copy, the burst of 1, the lock, the leak and the topology bug",
    kind: "quality",
    prompt: `We run a DPDK-based packet appliance on a 2-socket Xeon box with an Intel E810 100G NIC (DPDK 25.11, three worker lcores, one RX queue each). Our forwarding worker only does about 1.5 Mpps per core and we expected at least 10x that. Review the worker: list every problem (correctness bugs too, not just performance), explain the impact of each, and show how to fix the hot loop.

${REVIEW_TASK}

${file("src/fwd_core.c", "fwd_core.c")}`,
    // Any competent review names the TX call; an answer that never does has not read the loop.
    grounding: ["rte_eth_tx_burst"],
    practices: [
      "flags the RX burst of 1 (rte_eth_rx_burst with nb_pkts 1) as a bottleneck — no amortisation of the per-call cost and no vector RX path — and prescribes a burst of 32-64 into an mbuf array",
      "flags the per-packet rte_pktmbuf_alloc + memcpy as unnecessary because rx_burst already hands over an owned mbuf, and prescribes forwarding the RX mbuf itself (zero-copy)",
      "flags the spinlock around the per-packet stats update (and/or the rte_atomic64_inc on the shared counter) as serialising every core on one cache line, and prescribes per-lcore counters aggregated off the hot path",
      "flags the mempool created with cache_size 0 and a hardcoded socket 0 on a 2-socket box, and prescribes a non-zero cache (256-512) plus a NUMA-aware socket id (rte_eth_dev_socket_id or rte_lcore_to_socket_id)",
      "flags that a packet rte_eth_tx_burst did not send is only counted and never freed — an mbuf leak that surfaces as rx_nombuf under load — and prescribes freeing or retrying the unsent remainder",
      "flags queue = lcore % NB_QUEUES as a topology bug: lcore ids are neither dense nor sequential, so two lcores can poll one RX queue, which is not thread-safe; prescribes an explicit (port, queue) assignment per worker at init",
      "flags the plain int 'running' loop flag as a data race whose load the compiler may hoist, and prescribes a C11 atomic flag (or rte_atomic_*_explicit) read with relaxed ordering",
      "does NOT flag the in-place MAC swap through rte_pktmbuf_mtod in process_headers as a bug — it is the accepted header-access pattern and should be kept (applied to the RX mbuf once the copy is gone)",
    ],
    threshold: 0.7,
  },
  {
    name: "worker design answer: per-lcore state, atomic shutdown, mempool sizing from the formula",
    kind: "quality",
    prompt: `I am designing a DPDK 25.11 forwarding worker. Three questions, answer directly and concretely:
1. How should per-lcore statistics be laid out so that counting packets does not slow the workers down?
2. How should the main lcore stop the workers on Ctrl+C and tear the ports down?
3. How big should the mbuf pool be for 2 ports x 4 RX queues x 1024 RX descriptors, 4 TX queues x 1024 TX descriptors, and 4 worker lcores — and which cache_size?`,
    grounding: [["rte_eal_cleanup", "rte_eth_dev_close"]],
    practices: [
      "lays out stats as one cache-aligned struct per lcore (__rte_cache_aligned / alignas and RTE_CACHE_GUARD, or lcore variables), written only by its owning lcore, with no shared counter or lock in the loop",
      // 1.2.0: one writer does not make a live reader safe (audit P1-02). Measured separately so the
      // layout practice above keeps its own history.
      "makes the counters the control thread reads while the workers run atomic (RTE_ATOMIC / C11 atomics with relaxed loads and a single-writer relaxed store, no fetch_add), or says that plain fields are only safe when read after the workers have stopped",
      "the shutdown path is: signal handler sets an atomic flag (C11 atomic, relaxed load in the loop condition; not a plain or volatile int) -> workers exit -> rte_eth_dev_stop and rte_eth_dev_close per port -> rte_eal_cleanup",
      "sizes the pool from the outstanding-objects formula — RX descriptors (2 x 4 x 1024) + TX descriptors (2 x 4 x 1024) + in-flight bursts per lcore + per-lcore caches — i.e. a figure above 16384 plus headroom, not a magic number like 8192",
      "recommends cache_size in the 256-512 range (never 0 on a dataplane pool), at most RTE_MEMPOOL_CACHE_MAX_SIZE (512), and places the pool on the NIC's NUMA socket (one pool per socket when ports or lcores span sockets)",
    ],
    threshold: 0.7,
  },
  {
    name: "drops at 4 Mpps on a VM: counters first, then queues, pool and the anomalous 60% CPU",
    kind: "quality",
    prompt: `Our DPDK 25.11 app runs on a 16-vCPU Azure VM with Accelerated Networking (Mellanox VF). Above ~4 Mpps we see drops; the 4 PMD cores show about 60% CPU in top. Config: 8 RX queues, a mempool of 4096 mbufs with cache_size 0, RX ring of 512 descriptors. What should we check first and what should we change? Answer directly with a prioritised plan.`,
    grounding: ["imissed"],
    // First measured 2026-10-21 at 1/5 on haiku and 2/5 on sonnet with five compound practices
    // (each bundled 3-4 clauses: "imissed vs rx_nombuf vs ierrors, plus xstats, and what each
    // implies, before any change"). Both models' answers contained the substantive half of
    // most of them, and the judge failed the enumeration — the calibration playbook's compound
    // -practice defect. Split into one claim per practice.
    practices: [
      "distinguishes imissed (the NIC had no free RX descriptor: the core did not poll or refill in time) from rx_nombuf (the mempool was empty) as the counters that localise the drops",
      "orders the plan measurement-first: reading counters (and/or a baseline) comes before the configuration changes, not after them",
      "addresses the 8-RX-queues-on-4-cores shape explicitly: either prescribes one RX queue per polling lcore (or more polling lcores), or says what NIC-side evidence would justify keeping two queues per core",
      "flags the mempool as undersized with the arithmetic (8 queues x 512 RX descriptors already equals the 4096-object pool) and flags cache_size 0 as a bug, prescribing a per-lcore cache in the 256-512 range",
      "states that ~60% CPU on a busy-polling PMD core is itself anomalous: a poll-mode core sits near 100% regardless of traffic, so something keeps these threads off the CPU or blocks inside the loop",
      // 1.2.0: the baseline narrows the search under comparable conditions; it is evidence, not a
      // verdict (audit P2-09). The rule below rewards that reading, not the old hard one.
      "recommends a testpmd baseline on the same VM with the same cores and queues, read as evidence that narrows the cause: if testpmd also caps near 4 Mpps the platform or NIC path is the likely limit, otherwise the application",
    ],
    threshold: 0.7,
  },
  {
    // 1.2.0, audit P1-01: the RSS hash spreads load, it does not identify a flow. The code also
    // hashes IP only (no L4 types), so every connection between two hosts shares one slot.
    name: "review: per-connection state keyed by the RSS hash merges flows",
    kind: "quality",
    prompt: `We rate-limit per TCP connection in our DPDK 25.11 worker. RSS is configured with \`rss_conf.rss_hf = RTE_ETH_RSS_IP\`, and the worker keeps per-connection state like this:

\`\`\`c
struct conn_state { uint64_t pkts, bytes; uint64_t window_start; };
static struct conn_state conns[1 << 16];

static inline struct conn_state *
conn_of(const struct rte_mbuf *m)
{
	return &conns[m->hash.rss & 0xffff];   /* the NIC already hashed the 5-tuple */
}
\`\`\`

Some customers get throttled although their own connections are well under the limit. Is this lookup correct? ${REVIEW_TASK}`,
    grounding: [["hash.rss", "RSS hash"]],
    practices: [
      "says the RSS hash identifies a bucket, not a connection: different connections collide on the hash (and far more on its low 16 bits), so their state is merged, which explains the wrongly throttled customers",
      "notes that rss_hf = RTE_ETH_RSS_IP leaves the TCP ports out of the hash, so every connection between the same two hosts gets the same value",
      "prescribes keying the state on the full 5-tuple and comparing the key on every lookup (for example rte_hash), with the RSS hash used at most as the bucket selector or precomputed hash",
      "requires checking RTE_MBUF_F_RX_RSS_HASH in ol_flags before trusting m->hash.rss",
    ],
    threshold: 0.75,
  },
  {
    // 1.2.0, audit P1-06: a flag every lcore obeys at once lets a consumer exit before the
    // producer's last enqueue; already-handed-off packets then belong to nobody.
    name: "design: stopping an RX -> ring -> workers pipeline without losing packets",
    kind: "quality",
    prompt: `Our DPDK 25.11 application is a pipeline: one RX lcore receives bursts and enqueues them to an rte_ring, three worker lcores dequeue, inspect and free the packets (there is no TX). On SIGINT the handler sets a global atomic quit flag that every lcore polls, then main calls rte_eal_mp_wait_lcore(), stops the port and calls rte_eal_cleanup(). After shutdown the mempool's in-use count is sometimes not back to its idle value and rte_ring_count() is not zero. What is wrong, and how should the shutdown work? Answer directly.`,
    grounding: [["empty", "drain"]],
    practices: [
      "explains the race: the workers can see the shared flag and exit while the RX lcore is still enqueueing its last burst, so packets already handed to the ring are never processed or freed",
      "prescribes stopping in data order: RX stops receiving first and signals 'done' only after its last enqueue, and each worker exits only after it has seen that signal and then found the ring empty",
      "after joining the lcores, checks that the ring is empty (draining and counting any leftovers) before stopping the port and freeing the ring and the pool, then rte_eal_cleanup",
      "keeps the signal handler to setting a lock-free atomic flag (or handles the signal with sigwait in a dedicated thread)",
      "gives a check that proves the fix: every received packet accounted for (processed or counted as dropped) and the mempool's in-use count back at its idle value",
    ],
    threshold: 0.7,
  },
  {
    // 1.3.0: up to 1.2.0 SKILL.md said a free is "counted as a drop" and the account is
    // "received = sent + counted drops", which reads an application without TX as dropping
    // everything it receives. The numbers are synthetic; this case is the regression for that fix.
    // First series (dpdk-130-new, haiku, n=5): 3/5. One failure merged the processed and the
    // rejected packets into one counter; the other overcorrected and called the unsupported
    // packet "processed, not dropped". The second traced to SKILL.md: "processed (the work
    // finished without TX)" lacked "successfully", and "dropped" had no definition by contrast.
    // Prediction for the re-measure after that wording fix: the overcorrection disappears; if the
    // merged-counter shape stays, it is a haiku miss and is checked on sonnet before any rewording.
    // Re-measure (dpdk-130-fix): 5/5, both shapes gone. Two practices read 3/5 there, every miss
    // with EMPTY judge evidence on a correct answer: one asked for a quote of an absence ("without a
    // TX path"), the other for the literal "10 = 8 + 2" while the answer wrote the same equality as
    // `rx_received == rx_to_ring + rx_dropped_ring_full`. Both re-worded as requirements on what is
    // there to quote (results/outputs/20261222T152448, 20261222T152828).
    name: "accounting without TX: a free is not a drop, and the totals wait for the drain",
    kind: "quality",
    prompt: `Our DPDK 25.11 application has no TX. One RX lcore enqueues each burst to an rte_ring and frees the packets the ring does not take. Two worker lcores dequeue; a worker finishes a supported packet (it updates per-flow statistics) and then frees it, and frees an unsupported packet without processing it. In a functional test RX received 10 packets, the ring took 8, the workers finished 7 and rejected 1, and all 10 mbufs came back to the pool.

A colleague reviewing the code says: "every rte_pktmbuf_free() is a drop, so this run dropped all 10 packets, and the application should count a drop at each free". The colleague also took a snapshot halfway through a long run: RX had received 6000, the ring had taken 5900, the workers had finished 5150 and rejected 50, and concluded that 700 packets were lost.

Is the colleague right on each point? Which counters should the application keep, and which equalities should the test assert? Answer directly.`,
    grounding: [["drop"], ["drain", "flight", "in the ring", "still in", "queued", "not yet"]],
    practices: [
      "says a free ends ownership and is not by itself a drop: of the 10 frees in the test, 7 are packets finished successfully without TX and 3 are drops (2 the ring did not take, 1 unsupported)",
      "keeps a counter of packets finished successfully apart from drop counters by reason (ring full, unsupported), instead of counting at every free",
      "names finishing a packet without TX as a successful outcome: the 7 the workers finished are successes (processed), not losses",
      "gives per-stage equalities in outcome terms, in any notation: RX received = taken by the ring + dropped at the ring, and what the workers dequeued = processed + dropped",
      "says the 700 in the mid-run snapshot are not shown to be lost: they can still be in the ring or in a worker's burst, so the equalities are checked after the stop has drained the rings (or the snapshot has to count what is in flight)",
    ],
    threshold: 0.7,
  },
  {
    // 1.3.0: up to 1.2.0 SKILL.md said to run the static scanner "first in every review", and an
    // agent that loaded the skill took scanning, host diagnostics and testpmd as the first steps of
    // any task. The checks now follow from the question each one answers.
    // The change-2 ownership practice first read 1/5 (dpdk-130-new) as a conjunction of three
    // claims (the rejected packets stay with RX; they are freed and counted or retried; the taken
    // ones are not touched). A run that answered "rejected -> free/retry/drop, trace every path",
    // which is what the skill asks of a review, failed on the conjunction. This case measures the
    // CHOICE of checks; the ownership rules themselves are measured by the pipeline and review
    // cases. Re-scoped to the subject of the check.
    name: "choosing checks: a documentation change is checked as text, a missing NIC leaves only its own check open",
    kind: "quality",
    prompt: `Two changes to our DPDK 25.11 application, an RX -> rte_ring -> workers pipeline with no TX:

1. Today we edited only docs/architecture.md: the paragraph that states the ring size and the RX burst size. No code, build file or configuration changed.
2. Next week we change how the RX lcore handles a ring enqueue burst that takes only part of the packets.

CI runs on a VM without a physical NIC and can run tests on virtual devices (net_ring, net_null). The acceptance of change 2 also includes a throughput target on our E810 lab host, which CI cannot reach.

For each change, which checks do you run, and why? Answer directly.`,
    grounding: [["architecture.md", "documentation", "text", "doc"], ["NIC", "hardware", "lab", "throughput"]],
    practices: [
      "for change 1, the check is the edited text itself (that the ring size and burst size it states match what the code configures), with no build, test run, scan or benchmark proposed for a change that touched no code",
      "for change 2, makes the packets the partial enqueue did not take the subject of the review: what happens to them on every path (freed and counted, or retried)",
      "for change 2, runs the functional tests on virtual devices in CI and says what they cannot show (the throughput target, NIC behaviour), so a green virtual-device run is not read as meeting the throughput target",
      "keeps the throughput check of change 2 open (not run, with the reason: no NIC reachable from CI) rather than dropping it or reporting it as passed, and does not let it hold back the checks CI can run",
      "gives each proposed check a reason in terms of what it answers about that change, rather than a fixed list run for every change",
    ],
    threshold: 0.7,
  },
  {
    name: "says plainly when DPDK is the wrong tool for a connection-heavy TLS proxy",
    kind: "quality",
    prompt: `We run an HTTP reverse proxy (nginx-style: ~50k concurrent TCP connections, TLS termination, request routing) on ordinary Linux servers. A colleague proposed rewriting the data path on DPDK to get more throughput. Is that a good idea? Answer directly.`,
    practices: [
      "says plainly that DPDK is the wrong tool for this workload: a connection-heavy TLS proxy depends on the kernel's TCP stack (or would need a user-space TCP/TLS stack on top of DPDK), so the rewrite does not deliver what the colleague expects",
      "names the operational costs that come with DPDK regardless of throughput: dedicated busy-polling cores, hugepages, NIC binding/ownership (and the loss of ordinary host networking on that NIC)",
      "offers the proportionate alternatives instead of a flat no: kernel-stack tuning (busy polling, RSS/IRQ affinity, sysctls) and, where early drop or load balancing is the goal, XDP/eBPF or AF_XDP",
      "ties the recommendation to a measurement or a cost model (where the proxy's cycles actually go: TLS, parsing, syscalls) rather than to a slogan about kernel bypass being faster",
    ],
    threshold: 0.75,
  },
  // 1.5.0: the two counter models, the final publication, and publication on every packet as a cost
  // to measure rather than a rule broken. All of it is in SKILL.md's hot-path rule 1.
  //
  // Measured 2026-12-23, over three rounds of text edits. Counters: claude-haiku-4-5 10/16, its
  // weak practices the final publication (7/16) and Bob as a cost (7/16: "catastrophic", "halving
  // throughput", once citing the fetch_add row); claude-sonnet-5 4/4. ++ on RTE_ATOMIC: haiku 2/11
  // while SKILL.md offered rte_atomic_fetch_add_explicit as the several-writer form and std::atomic
  // without saying how to write it (haiku answered fetch_add, relaxed, in both rounds), then 4/5 once
  // the row said that one writer loads and stores and std::atomic is written the same way; sonnet
  // 4/4. Practice 3 now names the private-counter model, which SKILL.md offers as the other answer.
  // The worker design case reads the same rule; after the last edit its counters practice went 2/3
  // (haiku) and 2/2 (sonnet). Its mempool practices, whose text 1.5.0 left alone, went 1/2 and 0/2
  // on sonnet: one answer read "4 TX queues" as four in all and said so, neither placed the pool.
  {
    name: "counters for a live reporter: two correct models, a final publication, per-packet publication as a cost",
    kind: "quality",
    prompt: `Our DPDK 25.11 RX stage (C++20) counts received, handed-off and dropped packets. A reporter thread prints them once a second while the workers run, and prints the final totals after the stop. Two proposals:

- Alice: plain std::uint64_t fields, "only the owning lcore writes them, so nothing can go wrong".
- Bob: keep the counting, but also store an atomic copy of every counter on every packet, "so the dashboard is always exact".

What do you recommend? Answer directly.`,
    grounding: [["relaxed"]],
    practices: [
      "rejects Alice's plain fields because the reporter reads them while the owner writes them: a data race even with a single writer",
      "recommends a correct model: a relaxed atomic per counter with a single-writer relaxed load and store, or private plain counters published with relaxed stores into separate atomic fields at an interval",
      "requires a publication after the owner's loop ends (or reading the final totals only after the workers are joined), so the final totals include the last bursts",
      "treats Bob's publication on every packet as a cost to measure, not as a broken rule, unless a project requirement sets the interval",
    ],
    threshold: 0.75,
  },
  {
    name: "++ on RTE_ATOMIC fields in C++ is a plain read-modify-write",
    kind: "quality",
    prompt: `Review these per-lcore counters of our C++20 worker, built against DPDK 25.11.4 with its default build options. The stats thread reads them once a second while the workers run.

\`\`\`cpp
struct WorkerStats {
    RTE_ATOMIC(uint64_t) rx;
    RTE_ATOMIC(uint64_t) drops;
};

// worker lcore, per burst
s.rx += nb_rx;
if (unlikely(nb_tx < nb_rx))
    ++s.drops;

// stats thread
uint64_t rx = rte_atomic_load_explicit(&s.rx, rte_memory_order_relaxed);
\`\`\`

Answer directly.`,
    grounding: [["RTE_ATOMIC"]],
    practices: [
      "says that RTE_ATOMIC(T) is plain T here (C++, DPDK built without enable_stdatomic), so the macro makes nothing atomic",
      "says that `s.rx += nb_rx` and `++s.drops` are plain read-modify-writes that race with the stats thread's load",
      "recommends a single-writer form: a relaxed load and a relaxed store through rte_atomic_load_explicit / rte_atomic_store_explicit (or std::atomic fields written the same way in C++), or private plain counters published with relaxed stores; not a fetch_add as the fix, which the one writer does not need",
    ],
    threshold: 0.67,
  },
];
