/* test-flags: -fno-strict-aliasing */
/*
 * A dequeue into a slot the compiler knows an earlier value of (datapath-code.md, "Cross-core
 * communication: rte_ring"). The ring functions are inline, and on 25.11.x x86-64 their copy writes
 * the slots through unaligned_uint64_t, a plain uint64_t there. Measured on 2026-12-23 with clang
 * 18.1.3 at -O1, -O2 and -O3 against 25.11.4: without -fno-strict-aliasing the cleared slot below
 * read back NULL after the dequeue had filled it (type-based alias analysis took the uint64_t
 * stores as unable to change a void *, and the LLVM IR reused the NULL). GCC 14, the 26.11.0
 * headers and a 25.11.4 build with enable_stdatomic=true did not show it in the same test, which
 * proves nothing either way. This test is built with the flag the skill recommends and must be
 * right with every compiler.
 */
#include <stdio.h>

#include <rte_ring.h>

#include "test_eal.h"

static int a, b;

/* A slot cleared after use and refilled by the next dequeue, as a burst loop may do. */
__attribute__((noinline)) static int
cleared_slot(struct rte_ring *r)
{
	void *objs[4];
	int ok = 1;
	int round;

	for (round = 0; round < 2; round++) {
		void *want = round ? (void *)&b : (void *)&a;
		unsigned int n;

		objs[0] = NULL;
		if (rte_ring_sp_enqueue(r, want) != 0)
			return 0;
		n = rte_ring_sc_dequeue_burst(r, objs, 4, NULL);
		ok = ok && n == 1 && objs[0] == want;
	}
	return ok;
}

/* An array initialised to NULL before the dequeue. */
__attribute__((noinline)) static int
initialised(struct rte_ring *r)
{
	void *objs[4] = {NULL, NULL, NULL, NULL};
	unsigned int n;

	if (rte_ring_sp_enqueue(r, &a) != 0 || rte_ring_sp_enqueue(r, &b) != 0)
		return 0;
	n = rte_ring_sc_dequeue_burst(r, objs, 4, NULL);
	return n == 2 && objs[0] == &a && objs[1] == &b;
}

int
main(void)
{
	struct rte_ring *r;

	if (test_eal_init(1, NULL) < 0)
		return 2;
	r = rte_ring_create("alias", 8, SOCKET_ID_ANY, RING_F_SP_ENQ | RING_F_SC_DEQ);
	CHECK(r != NULL);
	if (r != NULL) {
		CHECK(cleared_slot(r));
		CHECK(initialised(r));
		CHECK(rte_ring_count(r) == 0);
		rte_ring_free(r);
	}
	printf("dequeued pointers read back right with -fno-strict-aliasing\n");
	return test_finish("ring_dequeue_alias");
}
