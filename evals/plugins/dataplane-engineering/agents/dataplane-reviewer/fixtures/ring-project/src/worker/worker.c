#include <rte_ether.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#include "app.h"
#include "stats.h"
#include "worker/worker.h"

#define BURST 32

static int
supported(const struct rte_mbuf *m)
{
	return m->data_len >= sizeof(struct rte_ether_hdr);
}

void
worker_loop(struct rte_ring *ring, struct worker_stats *stats)
{
	struct rte_mbuf *pkts[BURST];

	while (!app_should_stop()) {
		unsigned int n = rte_ring_dequeue_burst(ring, (void **)pkts, BURST, NULL);
		for (unsigned int i = 0; i < n; i++) {
			if (supported(pkts[i]))
				stat_add(&stats->processed, 1);
			else
				stat_add(&stats->processing_dropped, 1);
			rte_pktmbuf_free(pkts[i]);
		}
	}
}
