/*
 * A header split across two segments (datapath-code.md, block pkt_write). The 802.1Q tag control
 * information starts in the first segment and ends in the second. rte_pktmbuf_read() hands back a
 * copy; set_outer_vid() must change the VLAN ID in the packet itself, keep PCP and DEI, refuse a
 * shared (cloned) packet without touching it, and refuse untagged and too-short frames.
 */
#include <rte_byteorder.h>
#include <rte_ether.h>
#include <rte_mbuf.h>

#include "pkt_write.c"
#include "test_eal.h"

/* Bytes 0-14 in the first segment (14-byte Ethernet header + 1 byte of TCI), the rest in the second. */
static struct rte_mbuf *
make_split_frame(struct rte_mempool *pool, uint16_t tpid, uint16_t tci)
{
	uint8_t frame[64];
	struct rte_mbuf *a = rte_pktmbuf_alloc(pool), *b = rte_pktmbuf_alloc(pool);
	uint8_t *pa, *pb;
	int i;

	for (i = 0; i < 64; i++)
		frame[i] = (uint8_t)i;
	frame[12] = (uint8_t)(tpid >> 8);
	frame[13] = (uint8_t)tpid;
	frame[14] = (uint8_t)(tci >> 8);
	frame[15] = (uint8_t)tci;
	frame[16] = 0x08;                            /* inner EtherType IPv4 */
	frame[17] = 0x00;
	pa = (uint8_t *)rte_pktmbuf_append(a, 15);
	pb = (uint8_t *)rte_pktmbuf_append(b, 64 - 15);
	memcpy(pa, frame, 15);
	memcpy(pb, frame + 15, 64 - 15);
	CHECK(rte_pktmbuf_chain(a, b) == 0);
	return a;
}

static uint16_t
tci_in_packet(struct rte_mbuf *m)
{
	uint8_t hi = *rte_pktmbuf_mtod_offset(m, uint8_t *, 14);
	uint8_t lo = *rte_pktmbuf_mtod(m->next, uint8_t *);

	return (uint16_t)(hi << 8 | lo);
}

int
main(void)
{
	struct rte_mempool *pool;
	struct rte_mbuf *m, *clone, *short_m;
	struct rte_vlan_hdr copy;
	const void *p;
	const uint16_t tci = (5 << 13) | (1 << 12) | 100;   /* PCP 5, DEI 1, VID 100 */

	if (test_eal_init(1, NULL) < 0)
		return 2;
	pool = rte_pktmbuf_pool_create("seg", 1023, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
	CHECK(pool != NULL);

	m = make_split_frame(pool, RTE_ETHER_TYPE_VLAN, tci);
	CHECK(m->nb_segs == 2 && rte_pktmbuf_pkt_len(m) == 64 && m->data_len == 15);
	p = rte_pktmbuf_read(m, sizeof(struct rte_ether_hdr), sizeof(copy), &copy);
	CHECK(p == &copy);                            /* split: the read returns a copy */

	clone = rte_pktmbuf_clone(m, pool);           /* shared: no write may happen */
	CHECK(clone != NULL && set_outer_vid(m, 300) == -1 && tci_in_packet(m) == tci);
	rte_pktmbuf_free(clone);

	CHECK(set_outer_vid(m, 200) == 0);
	CHECK(tci_in_packet(m) == ((5 << 13) | (1 << 12) | 200));   /* VID changed, PCP and DEI kept */
	rte_pktmbuf_free(m);

	m = make_split_frame(pool, RTE_ETHER_TYPE_IPV4, 0);          /* untagged */
	CHECK(set_outer_vid(m, 200) == -1);
	rte_pktmbuf_free(m);

	short_m = rte_pktmbuf_alloc(pool);
	CHECK(short_m != NULL && rte_pktmbuf_append(short_m, 10) != NULL);
	CHECK(set_outer_vid(short_m, 200) == -1);
	rte_pktmbuf_free(short_m);

	CHECK(rte_mempool_in_use_count(pool) == 0);
	printf("split TCI rewritten in place; clone, untagged and short frames refused\n");
	rte_mempool_free(pool);
	return test_finish("multiseg_header");
}
