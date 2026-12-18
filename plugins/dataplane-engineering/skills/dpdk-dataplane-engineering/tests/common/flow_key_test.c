/*
 * A hash selects a bucket; it does not identify a flow (datapath-code.md, "Offloads", RSS). Two
 * different 5-tuples with the same 32-bit hash keep separate state in a table that compares keys
 * (rte_hash, also when the hash is passed in precomputed), and share one slot in a table keyed by
 * the hash alone.
 */
#include <stdint.h>

#include <rte_hash.h>

#include "test_eal.h"

struct flow_key {
	uint32_t src, dst;
	uint16_t sport, dport;
	uint8_t proto;
	uint8_t pad[3];
};

static uint32_t
same_hash(const void *key, uint32_t len, uint32_t init)
{
	(void)key;
	(void)len;
	(void)init;
	return 0x5a5a5a5a;                     /* every key collides */
}

int
main(void)
{
	struct flow_key k1 = {0x0a000001, 0x0a000002, 1000, 80, 6, {0, 0, 0}};
	struct flow_key k2 = {0x0a000003, 0x0a000004, 2000, 443, 6, {0, 0, 0}};
	struct rte_hash_parameters p;
	struct rte_hash *h;
	void *data = NULL;
	uint32_t by_hash_only[64] = {0};

	if (test_eal_init(1, NULL) < 0)
		return 2;
	memset(&p, 0, sizeof(p));
	p.name = "flows";
	p.entries = 64;
	p.key_len = sizeof(struct flow_key);
	p.hash_func = same_hash;
	p.socket_id = SOCKET_ID_ANY;
	h = rte_hash_create(&p);
	CHECK(h != NULL);
	if (h == NULL)
		return test_finish("flow_key");

	CHECK(rte_hash_add_key_data(h, &k1, (void *)(uintptr_t)1) == 0);
	CHECK(rte_hash_add_key_data(h, &k2, (void *)(uintptr_t)2) == 0);
	CHECK(rte_hash_lookup_data(h, &k1, &data) >= 0 && (uintptr_t)data == 1);
	CHECK(rte_hash_lookup_data(h, &k2, &data) >= 0 && (uintptr_t)data == 2);
	CHECK(rte_hash_lookup_with_hash_data(h, &k2, same_hash(&k2, 0, 0), &data) >= 0 && (uintptr_t)data == 2);

	by_hash_only[same_hash(&k1, 0, 0) % 64]++;   /* the bug: state indexed by the hash */
	by_hash_only[same_hash(&k2, 0, 0) % 64]++;
	CHECK(by_hash_only[same_hash(&k1, 0, 0) % 64] == 2);
	printf("rte_hash keeps both flows apart; a hash-indexed table merges them\n");
	rte_hash_free(h);
	return test_finish("flow_key");
}
