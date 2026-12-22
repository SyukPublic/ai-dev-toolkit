#include <signal.h>
#include <stdlib.h>

#include <rte_debug.h>
#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_stdatomic.h>

#include "app.h"

static RTE_ATOMIC(bool) stop;

static void
on_signal(int signum)
{
	(void)signum;
	rte_atomic_store_explicit(&stop, true, rte_memory_order_relaxed);
}

void
install_signal_handlers(void)
{
	signal(SIGINT, on_signal);
	signal(SIGTERM, on_signal);
}

bool
app_should_stop(void)
{
	return rte_atomic_load_explicit(&stop, rte_memory_order_relaxed);
}

void
port_init(uint16_t port, struct rte_mempool *pool)
{
	struct rte_eth_conf conf = {0};
	uint16_t nb_rxd = 1024, nb_txd = 0;

	if (rte_eth_dev_configure(port, 1, 0, &conf) != 0)
		rte_exit(EXIT_FAILURE, "configure port %u\n", port);
	if (rte_eth_dev_adjust_nb_rx_tx_desc(port, &nb_rxd, &nb_txd) != 0)
		rte_exit(EXIT_FAILURE, "descriptors of port %u\n", port);
	if (rte_eth_rx_queue_setup(port, 0, nb_rxd, rte_eth_dev_socket_id(port), NULL, pool) != 0)
		rte_exit(EXIT_FAILURE, "rx queue of port %u\n", port);
	if (rte_eth_dev_start(port) != 0)
		rte_exit(EXIT_FAILURE, "start port %u\n", port);
}

unsigned int
drain_and_count(struct rte_ring *ring)
{
	void *left[64];
	unsigned int n, total = 0;

	while ((n = rte_ring_dequeue_burst(ring, left, 64, NULL)) > 0) {
		rte_pktmbuf_free_bulk((struct rte_mbuf **)left, n);
		total += n;
	}
	return total;
}
