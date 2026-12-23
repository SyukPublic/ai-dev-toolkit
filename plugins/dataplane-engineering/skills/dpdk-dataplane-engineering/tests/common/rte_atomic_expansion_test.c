/*
 * What RTE_ATOMIC(T) is in C on this install (datapath-code.md, "What RTE_ATOMIC(T) is"), pinned at
 * compile time: plain T without enable_stdatomic, so `++` on such a field is a plain read-modify-
 * write; _Atomic(T) with it. The run prints which of the two this install is.
 */
#include <stdint.h>
#include <stdio.h>

#include <rte_stdatomic.h>

struct counters {
	RTE_ATOMIC(uint64_t) rx;
};

/* Compared through pointers: GCC ignores a top-level _Atomic in __builtin_types_compatible_p. */
#define FIELD_IS(type) __builtin_types_compatible_p(__typeof__(&((struct counters *)0)->rx), type *)

#ifdef RTE_ENABLE_STDATOMIC
_Static_assert(FIELD_IS(_Atomic uint64_t) && !FIELD_IS(uint64_t),
	       "enable_stdatomic=true: RTE_ATOMIC(T) is _Atomic(T) in C");
#define WHAT "_Atomic(T) (enable_stdatomic=true): ++ is a seq_cst atomic read-modify-write"
#else
_Static_assert(FIELD_IS(uint64_t) && !FIELD_IS(_Atomic uint64_t),
	       "enable_stdatomic=false: RTE_ATOMIC(T) is plain T");
#define WHAT "T (enable_stdatomic=false): ++ is a plain read-modify-write"
#endif

int
main(void)
{
	printf("C: RTE_ATOMIC(uint64_t) is %s\n", WHAT);
	return 0;
}
