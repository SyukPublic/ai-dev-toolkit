/* Which counters net_ring and net_null fill: packets both, bytes only net_null
 * (references/virtual-devices.md). A zero from net_ring's byte counters means "not counted".
 * test-needs: net_ring net_null */
#include <rte_mbuf.h>

#include "test_eal.h"
#include "vdev_port.c"

static void
start(uint16_t port, struct rte_mempool *pool)
{
	CHECK(vdev_configure(port, 1, 1) == 0);
	CHECK(rte_eth_rx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL, pool) == 0);
	CHECK(rte_eth_tx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL) == 0);
	CHECK(rte_eth_dev_start(port) == 0);
}

int
main(void)
{
	static const char *const vdevs[] = { "net_ring0", "net_null0" };
	struct rte_mbuf *pkts[8];
	struct rte_eth_stats stats;
	struct rte_mempool *pool;
	uint16_t port, n;

	CHECK(test_eal_init_vdevs(1, vdevs, 2) >= 0);
	pool = rte_pktmbuf_pool_create("pool", 2047, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	CHECK(pool != NULL);

	CHECK(vdev_port("net_ring0", &port) == 0);
	start(port, pool);
	CHECK(rte_pktmbuf_alloc_bulk(pool, pkts, 8) == 0);
	for (n = 0; n < 8; n++)
		CHECK(rte_pktmbuf_append(pkts[n], 100) != NULL);
	CHECK(rte_eth_tx_burst(port, 0, pkts, 8) == 8);
	n = rte_eth_rx_burst(port, 0, pkts, 8); /* the port's own ring: what it sends comes back */
	CHECK(n == 8 && pkts[0]->pkt_len == 100);
	rte_pktmbuf_free_bulk(pkts, n);
	CHECK(rte_eth_stats_get(port, &stats) == 0);
	CHECK(stats.opackets == 8 && stats.ipackets == 8);
	CHECK(stats.obytes == 0 && stats.ibytes == 0);

	CHECK(vdev_port("net_null0", &port) == 0);
	start(port, pool);
	n = rte_eth_rx_burst(port, 0, pkts, 8);
	CHECK(n == 8);
	CHECK(rte_eth_tx_burst(port, 0, pkts, n) == n);
	CHECK(rte_eth_stats_get(port, &stats) == 0);
	CHECK(stats.ipackets == 8 && stats.ibytes == 8 * 64);
	CHECK(stats.opackets == 8 && stats.obytes == 8 * 64);
	CHECK(rte_mempool_in_use_count(pool) == 0);
	return test_finish("vdev_counters_test");
}
