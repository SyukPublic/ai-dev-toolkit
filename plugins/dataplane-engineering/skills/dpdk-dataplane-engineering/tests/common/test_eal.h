/* Helpers shared by the skill's tests: EAL on virtual devices, a check macro, a port on net_null. */
#ifndef DPDK_SKILL_TEST_EAL_H
#define DPDK_SKILL_TEST_EAL_H

#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include <rte_eal.h>
#include <rte_ethdev.h>
#include <rte_mempool.h>

static int test_failures;

#define CHECK(cond)                                                                    \
	do {                                                                           \
		if (!(cond)) {                                                         \
			fprintf(stderr, "check failed at %s:%d: %s\n", __FILE__,      \
				__LINE__, #cond);                                      \
			test_failures++;                                               \
		}                                                                      \
	} while (0)

/* EAL with `lcores` lcores floating over every online CPU: no hugepages, no PCI, no shared files. */
static inline int
test_eal_init_vdevs(int lcores, const char *const *vdevs, int nb_vdevs)
{
	static char lc[64];
	static char vd[4][128];
	const char *argv[20];
	int argc = 0;
	long ncpu = sysconf(_SC_NPROCESSORS_ONLN);

	snprintf(lc, sizeof(lc), "--lcores=(0-%d)@(0-%ld)", lcores - 1, ncpu > 0 ? ncpu - 1 : 0);
	argv[argc++] = "dpdk-skill-test";
	argv[argc++] = lc;
	argv[argc++] = "--no-huge";
	argv[argc++] = "-m";
	argv[argc++] = "512";
	argv[argc++] = "--no-pci";
	argv[argc++] = "--no-shconf";
	argv[argc++] = "--no-telemetry";
	argv[argc++] = "--iova-mode=va";
	argv[argc++] = "--log-level=*:error";
	for (int i = 0; i < nb_vdevs && i < 4; i++) {
		snprintf(vd[i], sizeof(vd[i]), "--vdev=%s", vdevs[i]);
		argv[argc++] = vd[i];
	}
	argv[argc] = NULL;
	return rte_eal_init(argc, (char **)argv);
}

static inline int
test_eal_init(int lcores, const char *vdev)
{
	return test_eal_init_vdevs(lcores, &vdev, vdev != NULL ? 1 : 0);
}

/* One RX and one TX queue on a vdev port, started. */
static inline int
test_port_start(uint16_t port, struct rte_mempool *pool)
{
	struct rte_eth_conf conf;

	memset(&conf, 0, sizeof(conf));
	if (rte_eth_dev_configure(port, 1, 1, &conf) != 0)
		return -1;
	if (rte_eth_rx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL, pool) != 0)
		return -1;
	if (rte_eth_tx_queue_setup(port, 0, 512, SOCKET_ID_ANY, NULL) != 0)
		return -1;
	return rte_eth_dev_start(port);
}

static inline int
test_finish(const char *name)
{
	rte_eal_cleanup();
	if (test_failures != 0) {
		fprintf(stderr, "%s: %d check(s) failed\n", name, test_failures);
		return 1;
	}
	printf("%s: ok\n", name);
	return 0;
}

#endif
