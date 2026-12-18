/*
 * rte_eth_tx_prepare() stops at the first packet the device cannot send. The reference's
 * prepare_and_send() (datapath-code.md, block tx_prepare) must pass only the prepared prefix
 * [0, k) to TX and leave every mbuf with exactly one owner. A started net_null port gets stub
 * prepare and burst functions in its fast-path ops, so k and s can be chosen: n=8 with k=5, s=3;
 * k=0; s=k=n; and k=n with a short TX.
 */
#include <errno.h>

#include <rte_errno.h>
#include <rte_ethdev.h>
#include <rte_mbuf.h>

#include "tx_prepare.c"
#include "test_eal.h"

static uint16_t stub_k;
static uint16_t stub_s;
static int burst_n;

static uint16_t
stub_prepare(void *txq, struct rte_mbuf **pkts, uint16_t n)
{
	(void)txq;
	(void)pkts;
	if (stub_k < n) {
		rte_errno = EINVAL;
		return stub_k;
	}
	return n;
}

static uint16_t
stub_burst(void *txq, struct rte_mbuf **pkts, uint16_t n)
{
	uint16_t s = stub_s < n ? stub_s : n;

	(void)txq;
	burst_n = n;
	rte_pktmbuf_free_bulk(pkts, s);          /* the "driver" takes s packets and completes them */
	return s;
}

static void
run_case(struct rte_mempool *pool, uint16_t port, uint16_t n, uint16_t k, uint16_t s)
{
	struct rte_mbuf *pkts[32];
	struct tx_counters c = {0, 0, 0};
	unsigned int idle = rte_mempool_in_use_count(pool);
	uint16_t sent = s < k ? s : k;

	CHECK(rte_pktmbuf_alloc_bulk(pool, pkts, n) == 0);
	stub_k = k;
	stub_s = s;
	burst_n = -1;
	prepare_and_send(port, 0, pkts, n, &c);
	CHECK(burst_n == k);                          /* only the prepared prefix reached TX */
	CHECK(c.sent == sent);
	CHECK(c.prep_drop == (uint64_t)(n - k));
	CHECK(c.tx_drop == (uint64_t)(k - sent));
	CHECK(rte_mempool_in_use_count(pool) == idle); /* no leak, no double free */
	printf("n=%u k=%u s=%u: sent %lu, prepare drops %lu, TX drops %lu\n", n, k, s,
	       (unsigned long)c.sent, (unsigned long)c.prep_drop, (unsigned long)c.tx_drop);
}

int
main(void)
{
	struct rte_mempool *pool;
	uint16_t port;

	if (test_eal_init(1, "net_null0") < 0)
		return 2;
	pool = rte_pktmbuf_pool_create("tx_prep", 1023, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	CHECK(pool != NULL);
	CHECK(rte_eth_dev_get_port_by_name("net_null0", &port) == 0);
	CHECK(test_port_start(port, pool) == 0);
	if (test_failures)
		return test_finish("tx_prepare");

	rte_eth_fp_ops[port].tx_pkt_prepare = stub_prepare;
	rte_eth_fp_ops[port].tx_pkt_burst = stub_burst;
	run_case(pool, port, 8, 5, 3);   /* the audit's case */
	run_case(pool, port, 8, 0, 0);   /* the first packet is already bad */
	run_case(pool, port, 8, 8, 8);   /* everything prepared and sent */
	run_case(pool, port, 8, 8, 2);   /* prepared, TX takes only part */

	CHECK(rte_eth_dev_stop(port) == 0);
	CHECK(rte_eth_dev_close(port) == 0);
	return test_finish("tx_prepare");
}
