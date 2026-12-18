/* The rte_atomicNN_* API was removed in 26.11: this must not compile there. */
#include <rte_atomic.h>

int
main(void)
{
	rte_atomic64_t c;

	rte_atomic64_init(&c);
	rte_atomic64_inc(&c);
	return (int)rte_atomic64_read(&c) - 1;
}
