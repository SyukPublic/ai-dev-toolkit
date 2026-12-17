/* worker.c - forwarding worker of the branch gateway (DPDK 25.11, one RX and one TX queue per worker) */
#include <stdatomic.h>
#include <unistd.h>
#include <rte_ethdev.h>
#include <rte_mbuf.h>

#define BURST        32
#define IDLE_POLLS   512
#define IDLE_MIN_US  2
#define IDLE_MAX_US  64

struct __rte_cache_aligned worker {
	uint16_t port_in, port_out, queue;
	bool adaptive_idle;              /* from the "idle" setting: busy | adaptive */
	uint64_t rx, tx, tx_drop;
	RTE_CACHE_GUARD;
};

extern atomic_bool stop;

int worker_main(void *arg)
{
	struct worker *w = arg;
	struct rte_mbuf *pkts[BURST];
	uint32_t empty = 0, idle_us = IDLE_MIN_US;

	while (!atomic_load_explicit(&stop, memory_order_relaxed)) {
		const uint16_t n = rte_eth_rx_burst(w->port_in, w->queue, pkts, BURST);

		if (n == 0) {
			if (w->adaptive_idle && ++empty >= IDLE_POLLS) {
				usleep(idle_us);
				idle_us = RTE_MIN(idle_us * 2, (uint32_t)IDLE_MAX_US);
			}
			continue;
		}
		empty = 0;
		w->rx += n;

		const uint16_t sent = rte_eth_tx_burst(w->port_out, w->queue, pkts, n);
		w->tx += sent;
		w->tx_drop += n - sent;
	}
	return 0;
}
