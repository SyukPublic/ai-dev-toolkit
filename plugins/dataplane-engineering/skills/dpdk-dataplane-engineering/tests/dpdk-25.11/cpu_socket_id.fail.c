/* rte_cpu_socket_id() is new in 26.11: on 25.11 this must not compile. */
#include <rte_lcore.h>

int
main(void)
{
	return rte_cpu_socket_id(0) < 0;
}
