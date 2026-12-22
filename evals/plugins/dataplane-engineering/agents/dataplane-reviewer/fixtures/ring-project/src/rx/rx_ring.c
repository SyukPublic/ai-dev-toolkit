#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#include "app.h"
#include "rx/rx_ring.h"
#include "stats.h"

#define BURST 32

/* Receives bursts on (port, queue) and hands them to the workers over `ring`. */
void
rx_loop(uint16_t port, uint16_t queue, struct rte_ring *ring, struct rx_stats *stats)
{
	struct rte_mbuf *pkts[BURST];

	while (!app_should_stop()) {
		uint16_t nb_rx = rte_eth_rx_burst(port, queue, pkts, BURST);
		if (nb_rx == 0)
			continue;
		stat_add(&stats->received, nb_rx);

		/* All or nothing: a full ring drops the whole burst. */
		if (rte_ring_enqueue_bulk(ring, (void **)pkts, nb_rx, NULL) == 0) {
			rte_pktmbuf_free_bulk(pkts, nb_rx);
			stat_add(&stats->dispatch_dropped, nb_rx);
			continue;
		}
		stat_add(&stats->dispatched, nb_rx);
	}
}
