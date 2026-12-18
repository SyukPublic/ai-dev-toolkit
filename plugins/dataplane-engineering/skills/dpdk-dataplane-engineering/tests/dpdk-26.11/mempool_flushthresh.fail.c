/* struct rte_mempool_cache lost its flushthresh field in 26.11: this must not compile there. */
#include <string.h>

#include <rte_mempool.h>

int
main(void)
{
	struct rte_mempool_cache c;

	memset(&c, 0, sizeof(c));
	return (int)c.flushthresh;
}
