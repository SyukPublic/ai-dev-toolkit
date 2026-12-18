/* The queue stats mapping functions were removed in 26.11: this must not compile there. */
#include <rte_ethdev.h>

int
main(void)
{
	return rte_eth_dev_set_rx_queue_stats_mapping(0, 0, 0);
}
