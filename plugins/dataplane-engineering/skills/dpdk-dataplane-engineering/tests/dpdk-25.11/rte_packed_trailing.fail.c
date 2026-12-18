/*
 * The trailing __rte_packed of older code does not build on 25.11: the deprecated GCC/Clang
 * definition is wrapped in parentheses, a syntax error here. (On 26.11 the same line builds, and is
 * wrong: see dpdk-26.11/rte_packed_leftover_test.c.) Use
 * struct __rte_packed_begin name { ... } __rte_packed_end;
 */
#include <stdint.h>

#include <rte_common.h>

struct legacy_hdr {
	uint8_t a;
	uint32_t b;
} __rte_packed;

int
main(void)
{
	return (int)sizeof(struct legacy_hdr) - 5;
}
