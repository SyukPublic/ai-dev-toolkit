/*
 * A swapped pointer publishes; QSBR decides when the old table is free (datapath-code.md, block
 * rcu_table). A reader loads table A and stalls inside its iteration, as a preempted thread would.
 * The writer publishes B. publish_table() must not return, so A cannot be freed or rewritten, until
 * the reader leaves its iteration; A must be intact when the reader looks at it again.
 */
#include <stdatomic.h>

#include <rte_cycles.h>
#include <rte_launch.h>
#include <rte_lcore.h>
#include <rte_malloc.h>
#include <rte_pause.h>
#include <rte_rcu_qsbr.h>

#include "rcu_table.c"
#include "test_eal.h"

struct table {
	int version;
	int payload[16];
};

static struct rte_rcu_qsbr *qsv;
static struct table table_a, table_b;
static atomic_int stage;               /* 0 start, 1 the reader holds A, 2 the reader may go on */
static atomic_bool writer_returned;
static struct table *returned_old;

static int
reader(void *arg)
{
	const struct table *t;
	int i, intact = 1;

	(void)arg;
	CHECK(rte_rcu_qsbr_thread_register(qsv, 0) == 0);
	rte_rcu_qsbr_thread_online(qsv, 0);
	t = reader_table();
	CHECK(t == &table_a);
	atomic_store(&stage, 1);
	while (atomic_load(&stage) != 2)       /* stalled inside the iteration */
		rte_pause();
	for (i = 0; i < 16; i++)
		intact &= t->payload[i] == i;
	CHECK(t->version == 1 && intact);
	reader_iteration_end(qsv, 0);
	rte_rcu_qsbr_thread_offline(qsv, 0);
	CHECK(rte_rcu_qsbr_thread_unregister(qsv, 0) == 0);
	return 0;
}

static int
writer(void *arg)
{
	(void)arg;
	while (atomic_load(&stage) != 1)
		rte_pause();
	returned_old = publish_table(qsv, &table_b);
	atomic_store(&writer_returned, true);
	return 0;
}

int
main(void)
{
	int i;

	if (test_eal_init(3, NULL) < 0)
		return 2;
	qsv = rte_zmalloc("qsv", rte_rcu_qsbr_get_memsize(1), RTE_CACHE_LINE_SIZE);
	CHECK(qsv != NULL && rte_rcu_qsbr_init(qsv, 1) == 0);
	table_a.version = 1;
	table_b.version = 2;
	for (i = 0; i < 16; i++)
		table_a.payload[i] = i;
	rte_atomic_store_explicit(&live_table, &table_a, rte_memory_order_release);

	CHECK(rte_eal_remote_launch(reader, NULL, 1) == 0);
	CHECK(rte_eal_remote_launch(writer, NULL, 2) == 0);
	while (atomic_load(&stage) != 1)
		rte_pause();
	rte_delay_ms(50);                      /* the writer has had time to swap and to wait */
	CHECK(reader_table() == &table_b);     /* B is published ... */
	CHECK(!atomic_load(&writer_returned)); /* ... but A is not released while the reader holds it */
	atomic_store(&stage, 2);
	rte_eal_mp_wait_lcore();
	CHECK(atomic_load(&writer_returned) && returned_old == &table_a);
	printf("writer waited for the stalled reader; A was released only after it left\n");
	rte_free(qsv);
	return test_finish("rcu_table");
}
