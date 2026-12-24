/* What a net_pcap port does on both branches: a port that is not created, the queue limits, the length
 * of a frame, a cut file, and what a restart does to the output (references/virtual-devices.md).
 * test-needs: net_pcap */
#include <errno.h>

#include <rte_mbuf.h>

#include "test_eal.h"
#include "test_pcap.h"
#include "vdev_port.c"

int
main(void)
{
	static const char *const vdevs[] = {
		"net_pcap0,rx_pcap=in.pcap,tx_pcap=out.pcap",
		"net_pcap1,rx_pcap=missing.pcap,tx_pcap=other.pcap",
		"net_pcap2,rx_pcap=in.pcap",
		"net_pcap3,rx_pcap=cut.pcap",
	};
	struct rte_mbuf *pkts[8];
	struct rte_eth_dev_info info;
	struct rte_eth_conf conf;
	struct rte_eth_stats stats;
	struct rte_mempool *pool;
	char dir[256];
	uint16_t port, n;
	FILE *f;

	if (test_enter_new_dir(dir, sizeof(dir)) != 0)
		return 2;
	f = test_pcap_create("in.pcap");
	test_pcap_record(f, 1, 60, 60, 60);   /* a complete short frame */
	test_pcap_record(f, 2, 60, 1000, 60); /* 60 bytes captured of 1000 */
	fclose(f);
	f = test_pcap_create("cut.pcap");
	test_pcap_record(f, 3, 60, 60, 60);
	test_pcap_record(f, 4, 60, 60, 30); /* the file ends inside this record */
	fclose(f);

	/* EAL starts without the device whose input is missing: ask for each port by its name. */
	CHECK(test_eal_init_vdevs(1, vdevs, 4) >= 0);
	CHECK(rte_eth_dev_count_avail() == 3);
	CHECK(vdev_port("net_pcap1", &port) == -ENODEV);
	CHECK(test_file_size("other.pcap") == -1);
	pool = rte_pktmbuf_pool_create("pool", 2047, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	CHECK(pool != NULL);

	/* The maximum is the number configured now, not what the device can do. */
	memset(&conf, 0, sizeof(conf));
	CHECK(vdev_port("net_pcap2", &port) == 0);
	CHECK(rte_eth_dev_info_get(port, &info) == 0 && info.max_tx_queues == 1);
	CHECK(rte_eth_dev_configure(port, 1, 0, &conf) == 0);
	CHECK(rte_eth_dev_info_get(port, &info) == 0 && info.max_tx_queues == 0);
	CHECK(rte_eth_dev_configure(port, 1, 1, &conf) == -EINVAL);

	/* A record captured in part arrives as a short frame, without an error. */
	CHECK(vdev_port("net_pcap0", &port) == 0);
	CHECK(vdev_configure(port, 1, 1) == 0);
	CHECK(rte_eth_rx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL, pool) == 0);
	CHECK(rte_eth_tx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL) == 0);
	CHECK(rte_eth_dev_start(port) == 0);
	n = rte_eth_rx_burst(port, 0, pkts, 8);
	CHECK(n == 2);
	CHECK(n == 2 && test_frame_intact(pkts[0], 1, 60) && test_frame_intact(pkts[1], 2, 60));
	CHECK(rte_eth_stats_get(port, &stats) == 0 && stats.ipackets == 2 && stats.ierrors == 0);
	CHECK(stats.ibytes == 2 * 60);
	/* End of file: no more packets, and nothing says so. */
	CHECK(rte_eth_rx_burst(port, 0, &pkts[n], 4) == 0);
	CHECK(rte_eth_stats_get(port, &stats) == 0 && stats.ierrors == 0);

	/* The output is complete after the burst; a stop and a start of the port empty it. */
	CHECK(rte_eth_tx_burst(port, 0, pkts, n) == n);
	CHECK(test_file_size("out.pcap") == PCAP_FILE_HDR + 2 * (16 + 60));
	CHECK(rte_eth_dev_stop(port) == 0);
	CHECK(test_file_size("out.pcap") == PCAP_FILE_HDR + 2 * (16 + 60));
	CHECK(rte_eth_dev_start(port) == 0);
	CHECK(rte_eth_dev_stop(port) == 0);
	CHECK(test_file_size("out.pcap") == PCAP_FILE_HDR);

	/* A file cut inside a record: the frames before it, then receive errors. */
	CHECK(vdev_port("net_pcap3", &port) == 0);
	CHECK(vdev_configure(port, 1, 1) == 0);
	CHECK(rte_eth_rx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL, pool) == 0);
	CHECK(rte_eth_tx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL) == 0);
	CHECK(rte_eth_dev_start(port) == 0);
	n = rte_eth_rx_burst(port, 0, pkts, 8);
	CHECK(n == 1 && test_frame_intact(pkts[0], 3, 60));
	CHECK(rte_eth_stats_get(port, &stats) == 0 && stats.ipackets == 1 && stats.ierrors == 1);
	rte_pktmbuf_free_bulk(pkts, n);
	CHECK(rte_mempool_in_use_count(pool) == 0);

	unlink("in.pcap");
	unlink("cut.pcap");
	unlink("out.pcap");
	if (chdir("/") != 0 || rmdir(dir) != 0)
		CHECK(!"the test directory holds a file nobody expected");
	return test_finish("vdev_pcap_test");
}
