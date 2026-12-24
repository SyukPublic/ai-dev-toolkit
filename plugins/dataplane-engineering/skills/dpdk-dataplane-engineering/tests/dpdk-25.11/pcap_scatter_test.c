/* 25.11: net_pcap splits a frame larger than one mbuf into segments without being asked, does not offer
 * RX scatter, takes an MTU above the buffer, and stamps every mbuf. 26.11 differs:
 * dpdk-26.11/pcap_scatter_test.c. test-needs: net_pcap */
#include <errno.h>

#include <rte_mbuf.h>
#include <rte_mbuf_dyn.h>

#include "test_eal.h"
#include "test_pcap.h"
#include "vdev_port.c"

int
main(void)
{
	static const char *const vdevs[] = { "net_pcap0,rx_pcap=in.pcap", "net_pcap1,rx_pcap=in.pcap" };
	const uint32_t room = RTE_MBUF_DEFAULT_DATAROOM;
	struct rte_mbuf *pkts[4];
	struct rte_eth_dev_info info;
	struct rte_eth_conf conf;
	struct rte_eth_stats stats;
	struct rte_mempool *pool;
	uint16_t port, n;
	char dir[256];
	int bit;
	FILE *f;

	if (test_enter_new_dir(dir, sizeof(dir)) != 0)
		return 2;
	f = test_pcap_create("in.pcap");
	test_pcap_record(f, 1, 9018, 9018, 9018);
	test_pcap_record(f, 2, 60, 60, 60);
	fclose(f);
	CHECK(test_eal_init_vdevs(1, vdevs, 2) >= 0);
	pool = rte_pktmbuf_pool_create("pool", 2047, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	CHECK(pool != NULL);
	CHECK(vdev_port("net_pcap0", &port) == 0);

	CHECK(rte_eth_dev_info_get(port, &info) == 0);
	CHECK((info.rx_offload_capa & RTE_ETH_RX_OFFLOAD_SCATTER) == 0);
	memset(&conf, 0, sizeof(conf));
	conf.rxmode.offloads = RTE_ETH_RX_OFFLOAD_SCATTER;
	CHECK(rte_eth_dev_configure(port, 1, 1, &conf) == -EINVAL);

	CHECK(vdev_configure(port, 1, 1) == 0); /* asks for nothing here */
	CHECK(rte_eth_rx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL, pool) == 0);
	CHECK(rte_eth_tx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL) == 0);
	CHECK(rte_eth_dev_start(port) == 0);
	n = rte_eth_rx_burst(port, 0, pkts, 4);
	CHECK(n == 2);
	CHECK(n == 2 && pkts[0]->pkt_len == 9018 && pkts[1]->pkt_len == 60);
	CHECK(n == 2 && pkts[0]->nb_segs == (9018 + room - 1) / room); /* the pool decides the number */
	CHECK(n == 2 && test_frame_intact(pkts[0], 1, 9018) && test_frame_intact(pkts[1], 2, 60));
	CHECK(n == 2 && test_frame_change_seen(pkts[0], 1, 9018));
	CHECK(rte_eth_stats_get(port, &stats) == 0 && stats.ipackets == 2 && stats.ierrors == 0);
	bit = rte_mbuf_dynflag_lookup(RTE_MBUF_DYNFLAG_RX_TIMESTAMP_NAME, NULL);
	CHECK(bit >= 0 && n == 2 && (pkts[1]->ol_flags & RTE_BIT64(bit)) != 0);

	rte_pktmbuf_free_bulk(pkts, n);

	CHECK(vdev_port("net_pcap1", &port) == 0);
	memset(&conf, 0, sizeof(conf));
	conf.rxmode.mtu = 9000;
	CHECK(rte_eth_dev_configure(port, 1, 1, &conf) == 0);
	CHECK(rte_eth_rx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL, pool) == 0);
	CHECK(rte_mempool_in_use_count(pool) == 0);

	unlink("in.pcap");
	CHECK(chdir("/") == 0 && rmdir(dir) == 0);
	return test_finish("pcap_scatter_test");
}
