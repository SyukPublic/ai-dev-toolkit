/*
 * DPDK 26.11 mempool cache rules (versions/dpdk-26.11-lts.md): any cache_size up to n, no longer
 * capped at RTE_MEMPOOL_CACHE_MAX_SIZE (512); EINVAL above n; an lcore cache holds at most
 * cache_size (the 26.07 algorithm), so dpdk_budget.py counts each cache at cache_size on 26.11.
 */
#include <errno.h>

#include <rte_errno.h>
#include <rte_lcore.h>
#include <rte_mbuf.h>

#include "test_eal.h"

#define BUF RTE_MBUF_DEFAULT_BUF_SIZE

int
main(void)
{
	struct rte_mempool *p;
	struct rte_mempool_cache *cache;
	static struct rte_mbuf *m[1000];
	unsigned int i, max_len = 0;

	if (test_eal_init(1, NULL) < 0)
		return 2;
	p = rte_pktmbuf_pool_create("c1024", 8191, 1024, 0, BUF, SOCKET_ID_ANY);
	CHECK(p != NULL);                                              /* above 512 is legal now */
	rte_mempool_free(p);
	p = rte_pktmbuf_pool_create("cbig", 1000, 1001, 0, BUF, SOCKET_ID_ANY);
	CHECK(p == NULL && rte_errno == EINVAL);                       /* above n */

	p = rte_pktmbuf_pool_create("fill", 4095, 256, 0, BUF, SOCKET_ID_ANY);
	CHECK(p != NULL);
	cache = rte_mempool_default_cache(p, rte_lcore_id());
	CHECK(cache != NULL && cache->size == 256);
	for (i = 0; i < 1000; i++)
		m[i] = rte_pktmbuf_alloc(p);
	for (i = 0; i < 1000; i++) {
		rte_pktmbuf_free(m[i]);
		if (cache->len > max_len)
			max_len = cache->len;
	}
	CHECK(max_len <= 256);                                         /* at most cache_size */
	printf("26.11: cache_size 256 held up to %u objects; cache_size 1024 accepted\n", max_len);
	rte_mempool_free(p);
	return test_finish("mempool_cache 26.11");
}
