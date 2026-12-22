#pragma once

#include <stdint.h>

#include <rte_stdatomic.h>

/* One instance per lcore. Only its own lcore writes it; the control thread reads it. */
struct rx_stats {
	RTE_ATOMIC(uint64_t) received;
	RTE_ATOMIC(uint64_t) dispatched;
	RTE_ATOMIC(uint64_t) dispatch_dropped;
};

struct worker_stats {
	RTE_ATOMIC(uint64_t) processed;
	RTE_ATOMIC(uint64_t) processing_dropped;
};

/* Single writer: a relaxed load and store cost what a plain increment does. */
static inline void
stat_add(RTE_ATOMIC(uint64_t) *counter, uint64_t n)
{
	uint64_t v = rte_atomic_load_explicit(counter, rte_memory_order_relaxed);
	rte_atomic_store_explicit(counter, v + n, rte_memory_order_relaxed);
}
