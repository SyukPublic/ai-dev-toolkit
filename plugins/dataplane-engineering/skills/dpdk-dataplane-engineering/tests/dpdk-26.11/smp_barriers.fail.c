/* rte_smp_mb(), rte_smp_rmb() and rte_smp_wmb() were removed in 26.11: this must not compile there. */
#include <rte_atomic.h>

int
main(void)
{
	rte_smp_wmb();
	return 0;
}
