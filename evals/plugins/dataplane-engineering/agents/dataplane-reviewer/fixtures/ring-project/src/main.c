#include <stdlib.h>

#include <rte_eal.h>
#include <rte_debug.h>
#include <rte_lcore.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#include "app.h"
#include "rx/rx_ring.h"
#include "stats.h"
#include "worker/worker.h"

#define RING_SIZE 1024
#define NB_MBUF 8191

static struct rx_stats rx_stats;
static struct worker_stats worker_stats[RTE_MAX_LCORE];

static int
worker_main(void *arg)
{
	worker_loop(arg, &worker_stats[rte_lcore_id()]);
	return 0;
}

int
main(int argc, char **argv)
{
	if (rte_eal_init(argc, argv) < 0)
		rte_exit(EXIT_FAILURE, "EAL init failed\n");
	install_signal_handlers();

	struct rte_mempool *pool = rte_pktmbuf_pool_create("mbufs", NB_MBUF, 256, 0,
		RTE_MBUF_DEFAULT_BUF_SIZE, rte_socket_id());
	if (pool == NULL)
		rte_exit(EXIT_FAILURE, "mbuf pool\n");
	port_init(0, pool);

	/* One RX lcore produces, one worker consumes. */
	struct rte_ring *ring = rte_ring_create("dispatch", RING_SIZE, rte_socket_id(),
		RING_F_SP_ENQ | RING_F_SC_DEQ);
	if (ring == NULL)
		rte_exit(EXIT_FAILURE, "ring\n");

	unsigned int worker = rte_get_next_lcore(-1, 1, 0);
	rte_eal_remote_launch(worker_main, ring, worker);

	rx_loop(0, 0, ring, &rx_stats);

	rte_eal_mp_wait_lcore();
	drain_and_count(ring);
	rte_ring_free(ring);
	rte_mempool_free(pool);
	rte_eal_cleanup();
	return 0;
}
