/*
 * DPDK 25.11 mempool cache rules (versions/dpdk-25.11-lts.md): EINVAL when cache_size > 512 or
 * cache_size * 3 / 2 > n; an lcore cache fills up to its flush threshold, 1.5 x cache_size, which
 * is why dpdk_budget.py counts each cache at that size on 25.11.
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
	p = rte_pktmbuf_pool_create("c700", 700, 512, 0, BUF, SOCKET_ID_ANY);
	CHECK(p == NULL && rte_errno == EINVAL);                       /* 768 > 700 */
	p = rte_pktmbuf_pool_create("c768", 768, 512, 0, BUF, SOCKET_ID_ANY);
	CHECK(p != NULL);                                              /* 768 <= 768 */
	rte_mempool_free(p);
	p = rte_pktmbuf_pool_create("c513", 10000, 513, 0, BUF, SOCKET_ID_ANY);
	CHECK(p == NULL && rte_errno == EINVAL);                       /* above RTE_MEMPOOL_CACHE_MAX_SIZE */

	p = rte_pktmbuf_pool_create("fill", 4095, 256, 0, BUF, SOCKET_ID_ANY);
	CHECK(p != NULL);
	cache = rte_mempool_default_cache(p, rte_lcore_id());
	CHECK(cache != NULL && cache->size == 256 && cache->flushthresh == 384);
	for (i = 0; i < 1000; i++)
		m[i] = rte_pktmbuf_alloc(p);
	for (i = 0; i < 1000; i++) {
		rte_pktmbuf_free(m[i]);
		if (cache->len > max_len)
			max_len = cache->len;
	}
	CHECK(max_len == 384);                                         /* 1.5 x cache_size */
	printf("25.11: cache_size 256 held up to %u objects\n", max_len);
	rte_mempool_free(p);
	return test_finish("mempool_cache 25.11");
}
