/*
 * 26.11 removed __rte_packed, and a leftover trailing one still compiles in C: the line
 * "} __rte_packed;" now declares a variable named __rte_packed, and the struct is no longer packed.
 * This test pins that silent layout change (5 bytes packed, 8 bytes now), which is why the scanner
 * reports __rte_packed as an error for a 26.11 target and the migration says to check sizeof.
 */
#include <stdint.h>
#include <stdio.h>

#include <rte_common.h>

struct legacy_hdr {
	uint8_t a;
	uint32_t b;
} __rte_packed;

struct __rte_packed_begin current_hdr {
	uint8_t a;
	uint32_t b;
} __rte_packed_end;

int
main(void)
{
	int bad = 0;

	if (sizeof(struct legacy_hdr) != 8 || sizeof(__rte_packed) != 8)
		bad = 1;                       /* not packed, and __rte_packed is a variable */
	if (sizeof(struct current_hdr) != 5)
		bad = 1;
	printf("26.11: leftover __rte_packed gives sizeof %zu (unpacked); __rte_packed_begin/end gives %zu\n",
	       sizeof(struct legacy_hdr), sizeof(struct current_hdr));
	return bad;
}
