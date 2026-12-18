/* rte_eth_dev_get_name_by_port() takes a size argument in 26.11: the 25.11 form must not compile there. */
#include <rte_ethdev.h>

int
main(void)
{
	char name[RTE_ETH_NAME_MAX_LEN];

	return rte_eth_dev_get_name_by_port(0, name);
}
