/*
 * API facts the references state and both branches share (versions/compatibility-matrix.md, "The
 * same in both"): ring capacity with and without RING_F_EXACT_SZ, the mbuf direct / cloned /
 * external-buffer macros, priv_size alignment, rte_vlan_insert() failures, and the version guard
 * of the matrix (block port_name).
 */
#include <errno.h>

#include <rte_errno.h>
#include <rte_ether.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#include "port_name.c"
#include "test_eal.h"

static void
free_cb(void *addr, void *opaque)
{
	(void)addr;
	(void)opaque;
}

int
main(void)
{
	struct rte_mempool *pool, *bad;
	struct rte_ring *r;
	struct rte_mbuf *m, *c;
	static uint8_t ext[2048];
	struct rte_mbuf_ext_shared_info shinfo;
	char name[RTE_ETH_NAME_MAX_LEN];
	uint16_t port;

	if (test_eal_init(1, "net_null0") < 0)
		return 2;

	/* Ring capacity. */
	r = rte_ring_create("r1024", 1024, SOCKET_ID_ANY, 0);
	CHECK(r != NULL && rte_ring_get_capacity(r) == 1023);
	rte_ring_free(r);
	r = rte_ring_create("r1024x", 1024, SOCKET_ID_ANY, RING_F_EXACT_SZ);
	CHECK(r != NULL && rte_ring_get_capacity(r) == 1024);
	rte_ring_free(r);
	r = rte_ring_create("r1000x", 1000, SOCKET_ID_ANY, RING_F_EXACT_SZ);
	CHECK(r != NULL && rte_ring_get_capacity(r) == 1000);
	rte_ring_free(r);
	CHECK(rte_ring_create("r1000", 1000, SOCKET_ID_ANY, 0) == NULL);  /* not a power of two */

	/* priv_size must be a multiple of RTE_MBUF_PRIV_ALIGN. */
	bad = rte_pktmbuf_pool_create("priv1", 1023, 0, 1, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	CHECK(bad == NULL && rte_errno == EINVAL);

	/* Direct, cloned, external buffer. */
	pool = rte_pktmbuf_pool_create("facts", 1023, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	CHECK(pool != NULL);
	m = rte_pktmbuf_alloc(pool);
	CHECK(m != NULL && rte_pktmbuf_append(m, 60) != NULL);
	CHECK(RTE_MBUF_DIRECT(m) && !RTE_MBUF_CLONED(m) && !RTE_MBUF_HAS_EXTBUF(m));
	c = rte_pktmbuf_clone(m, pool);
	CHECK(c != NULL && RTE_MBUF_CLONED(c) && !RTE_MBUF_DIRECT(c));
	CHECK(RTE_MBUF_DIRECT(m) && rte_mbuf_refcnt_read(m) == 2);  /* still direct, now shared */

	/* rte_vlan_insert(): -EINVAL on an indirect mbuf, -ENOSPC without headroom. */
	CHECK(rte_vlan_insert(&c) == -EINVAL);
	rte_pktmbuf_free(c);
	CHECK(rte_mbuf_refcnt_read(m) == 1);
	CHECK(rte_pktmbuf_prepend(m, rte_pktmbuf_headroom(m)) != NULL && rte_pktmbuf_headroom(m) == 0);
	CHECK(rte_vlan_insert(&m) == -ENOSPC);
	rte_pktmbuf_free(m);

	shinfo.free_cb = free_cb;
	shinfo.fcb_opaque = NULL;
	rte_mbuf_ext_refcnt_set(&shinfo, 1);
	m = rte_pktmbuf_alloc(pool);
	CHECK(m != NULL);
	rte_pktmbuf_attach_extbuf(m, ext, (rte_iova_t)(uintptr_t)ext, sizeof(ext), &shinfo);
	CHECK(RTE_MBUF_HAS_EXTBUF(m) && !RTE_MBUF_DIRECT(m) && !RTE_MBUF_CLONED(m));
	rte_pktmbuf_free(m);

	/* The matrix's version guard builds and works on this branch. */
	CHECK(rte_eth_dev_get_port_by_name("net_null0", &port) == 0);
	CHECK(PORT_NAME(port, name) == 0 && strcmp(name, "net_null0") == 0);

	CHECK(rte_mempool_in_use_count(pool) == 0);
	rte_mempool_free(pool);
	return test_finish("api_facts");
}
