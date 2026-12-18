/*
 * Stopping a pipeline loses nothing (datapath-code.md, block pipeline_stop). RX on net_null, an
 * endless source, feeds one ring that two workers drain. Two scenarios:
 *   - stop with a full ring: RX runs alone until the ring overflows, then stops, then the workers
 *     start; they must drain everything before they exit;
 *   - stop at a random moment while all three run, repeated.
 * After each run: the ring is empty, received = handled + dropped at the full ring, and the pool is
 * back at its idle use.
 */
#include <stdlib.h>

#include <rte_cycles.h>
#include <rte_ethdev.h>
#include <rte_launch.h>
#include <rte_lcore.h>
#include <rte_ring.h>

#include "pipeline_stop.c"
#include "test_eal.h"

#define RX_LCORE 1
#define WORKERS 2

static struct rte_mempool *pool;
static struct rte_ring *ring;
static uint16_t port;

static void
check_accounting(const char *what, struct rx_stage *rxs, struct work_stage *ws, unsigned int idle)
{
	uint64_t handled = ws[0].handled + ws[1].handled;

	CHECK(rte_ring_count(ring) == 0);
	CHECK(rxs->rx == handled + rxs->ring_full);
	CHECK(rte_mempool_in_use_count(pool) == idle);
	printf("%s: rx %lu = handled %lu + ring-full drops %lu\n", what, (unsigned long)rxs->rx,
	       (unsigned long)handled, (unsigned long)rxs->ring_full);
}

static void
launch_workers(struct work_stage *ws)
{
	unsigned int lcore, i = 0;

	RTE_LCORE_FOREACH_WORKER(lcore) {
		if (lcore == RX_LCORE)
			continue;
		ws[i].in = ring;
		CHECK(rte_eal_remote_launch(work_stage_main, &ws[i], lcore) == 0);
		if (++i == WORKERS)
			break;
	}
}

static void
reset_flags(void)
{
	atomic_store(&stop_requested, false);
	atomic_store(&rx_done, false);
}

int
main(void)
{
	struct rx_stage rxs;
	struct work_stage ws[WORKERS];
	unsigned int idle;
	int round;

	if (test_eal_init(1 + 1 + WORKERS, "net_null0") < 0)
		return 2;
	pool = rte_pktmbuf_pool_create("pipe", 8191, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	ring = rte_ring_create("pipe", 256, SOCKET_ID_ANY, RING_F_SP_ENQ);
	CHECK(pool != NULL && ring != NULL);
	CHECK(rte_eth_dev_get_port_by_name("net_null0", &port) == 0);
	CHECK(test_port_start(port, pool) == 0);
	if (test_failures)
		return test_finish("pipeline_stop");
	idle = rte_mempool_in_use_count(pool);

	/* Stop with a full ring: the workers start only after RX has published "done". */
	reset_flags();
	memset(&rxs, 0, sizeof(rxs));
	memset(ws, 0, sizeof(ws));
	rxs.port = port;
	rxs.out = ring;
	CHECK(rte_eal_remote_launch(rx_stage_main, &rxs, RX_LCORE) == 0);
	while (rte_ring_full(ring) == 0)
		rte_pause();
	rte_delay_ms(5);                              /* keep overflowing for a while */
	atomic_store(&stop_requested, true);
	CHECK(rte_eal_wait_lcore(RX_LCORE) == 0);
	CHECK(rxs.ring_full > 0);
	launch_workers(ws);
	rte_eal_mp_wait_lcore();
	check_accounting("full ring", &rxs, ws, idle);

	/* Stop at a random moment, all stages running. */
	srand(12345);
	for (round = 0; round < 20; round++) {
		reset_flags();
		memset(&rxs, 0, sizeof(rxs));
		memset(ws, 0, sizeof(ws));
		rxs.port = port;
		rxs.out = ring;
		launch_workers(ws);
		CHECK(rte_eal_remote_launch(rx_stage_main, &rxs, RX_LCORE) == 0);
		rte_delay_us_block((unsigned int)(rand() % 3000));
		atomic_store(&stop_requested, true);
		rte_eal_mp_wait_lcore();
		check_accounting("random stop", &rxs, ws, idle);
	}

	CHECK(rte_eth_dev_stop(port) == 0);
	CHECK(rte_eth_dev_close(port) == 0);
	rte_ring_free(ring);
	rte_mempool_free(pool);
	return test_finish("pipeline_stop");
}
