/* The rte_vfio_* API is internal since 26.11: an application call must not compile there. */
#include <rte_vfio.h>

int
main(void)
{
	return rte_vfio_container_create();
}
