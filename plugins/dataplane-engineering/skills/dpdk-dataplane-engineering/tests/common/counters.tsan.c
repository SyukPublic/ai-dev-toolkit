/* tsan-race: add read_live */
/*
 * One writer does not make a live reader safe (datapath-code.md, "Counters: two models"), model A.
 * tests/run.sh builds this file twice under ThreadSanitizer: with -DTSAN_EXPECT_RACE the counter is
 * a plain uint64_t, and every report must be a data race between add() and read_live(); without it
 * the counter uses the single-writer form of stat_add() (a relaxed load plus a relaxed store) and
 * the run must be clean, with the final sum right and every value the reader saw monotonic. Plain
 * C11 and pthreads, no DPDK, so that only this code is instrumented.
 */
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>

#define ITERATIONS 200000u

#ifdef TSAN_EXPECT_RACE
static uint64_t counter;
static void add(uint64_t n) { counter += n; }
static uint64_t read_live(void) { return counter; }
#else
static _Atomic uint64_t counter;
static void
add(uint64_t n)
{
	atomic_store_explicit(&counter, atomic_load_explicit(&counter, memory_order_relaxed) + n,
			      memory_order_relaxed);
}
static uint64_t read_live(void) { return atomic_load_explicit(&counter, memory_order_relaxed); }
#endif

static atomic_bool writer_done;
static atomic_bool went_backwards;

static void *
writer(void *arg)
{
	unsigned int i;

	(void)arg;
	for (i = 0; i < ITERATIONS; i++)
		add(1);
	atomic_store(&writer_done, true);
	return NULL;
}

static void *
reader(void *arg)
{
	uint64_t last = 0;

	(void)arg;
	while (!atomic_load(&writer_done)) {
		uint64_t v = read_live();

		if (v < last)
			atomic_store(&went_backwards, true);
		last = v;
	}
	return NULL;
}

int
main(void)
{
	pthread_t w, r;

	pthread_create(&r, NULL, reader, NULL);
	pthread_create(&w, NULL, writer, NULL);
	pthread_join(w, NULL);
	pthread_join(r, NULL);
	if (read_live() != ITERATIONS || atomic_load(&went_backwards)) {
		fprintf(stderr, "wrong result: %llu\n", (unsigned long long)read_live());
		return 1;
	}
	printf("final count %llu after join\n", (unsigned long long)read_live());
	return 0;
}
