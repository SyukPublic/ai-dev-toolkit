/* test-flags: -Wno-error -Wno-deprecated-declarations */
/*
 * What 26.11 removed still builds on 25.11 (versions/compatibility-matrix.md): the legacy atomics
 * and barriers, queue stats mapping, the rte_ipv6_hdr bitfields, the mempool cache's flushthresh
 * field, the public rte_vfio API and the two-argument rte_eth_dev_get_name_by_port(). The .fail.c
 * files of dpdk-26.11 show each one failing there. Deprecation warnings are expected here.
 * (__rte_packed is not here: it fails on 25.11 too, see common/rte_packed_trailing.fail.c.)
 */
#include <rte_atomic.h>
#include <rte_ethdev.h>
#include <rte_ip6.h>
#include <rte_mempool.h>
#include <rte_vfio.h>

#include "test_eal.h"

int
main(void)
{
	rte_atomic64_t counter;
	struct rte_ipv6_hdr ip6;
	struct rte_mempool_cache cache;
	char name[RTE_ETH_NAME_MAX_LEN];
	int (*mapping)(uint16_t, uint16_t, uint8_t) = rte_eth_dev_set_rx_queue_stats_mapping;
	int (*vfio_create)(void) = rte_vfio_container_create;

	rte_atomic64_init(&counter);
	rte_atomic64_inc(&counter);
	rte_smp_wmb();
	memset(&ip6, 0, sizeof(ip6));
	memset(&cache, 0, sizeof(cache));
	CHECK(rte_atomic64_read(&counter) == 1);
	CHECK(ip6.flow_label == 0 && cache.flushthresh == 0);
	CHECK(mapping != NULL && vfio_create != NULL);
	CHECK(rte_eth_dev_get_name_by_port(RTE_MAX_ETHPORTS, name) != 0);  /* no such port */
	printf("25.11 still builds the APIs that 26.11 removed\n");
	return test_failures != 0;
}
