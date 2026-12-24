/* Synthetic captures for the net_pcap tests: written and counted here, without libpcap. */
#ifndef DPDK_SKILL_TEST_PCAP_H
#define DPDK_SKILL_TEST_PCAP_H

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <rte_byteorder.h>
#include <rte_ether.h>
#include <rte_mbuf.h>

#define PCAP_FILE_HDR 24 /* the whole of a capture without packets */

/* A new directory for this run, and the current one from here on: relative names go into --vdev. */
static inline int
test_enter_new_dir(char *dir, size_t size)
{
	const char *tmp = getenv("TMPDIR");

	snprintf(dir, size, "%s/dpdk-skill-pcap.XXXXXX", tmp != NULL ? tmp : "/tmp");
	return mkdtemp(dir) != NULL && chdir(dir) == 0 ? 0 : -1;
}

static inline FILE *
test_pcap_create(const char *name)
{
	const uint32_t magic = 0xa1b2c3d4, zero = 0, snaplen = 262144, ethernet = 1;
	const uint16_t version[2] = { 2, 4 };
	FILE *f = fopen(name, "wb");

	if (f == NULL)
		return NULL;
	fwrite(&magic, 4, 1, f);
	fwrite(version, 2, 2, f);
	fwrite(&zero, 4, 1, f);
	fwrite(&zero, 4, 1, f);
	fwrite(&snaplen, 4, 1, f);
	fwrite(&ethernet, 4, 1, f);
	return f;
}

#define TEST_FRAME_MAX 16384

/* The first `size` bytes of synthetic frame `id`. A byte of the payload depends on the frame and on its
 * place, without a period: frames or segments that change places, or a lost part, change the bytes. */
static inline void
test_frame(uint8_t *data, uint32_t id, uint32_t size)
{
	const struct rte_ether_hdr eth = {
		.dst_addr.addr_bytes = { 2, 0, 0, 0, 0, 2 },
		.src_addr.addr_bytes = { 2, 0, 0, 0, 0, 1 },
		.ether_type = RTE_BE16(0x88b5), /* local experimental */
	};

	for (uint32_t i = 0; i < size; i++)
		data[i] = i < sizeof(eth) ? ((const uint8_t *)&eth)[i]
					  : (uint8_t)((((id << 20) + i) * 2654435761u) >> 24);
}

/* One record: `caplen` bytes captured of frame `id`, which was `len` bytes long; `written` of them are in
 * the file (less than caplen: the file was cut there). */
static inline void
test_pcap_record(FILE *f, uint32_t id, uint32_t caplen, uint32_t len, uint32_t written)
{
	static uint8_t data[TEST_FRAME_MAX];
	const uint32_t rec[4] = { 1, 0, caplen, len };

	if (written > sizeof(data))
		abort();
	test_frame(data, id, written);
	fwrite(rec, 4, 4, f);
	fwrite(data, 1, written, f);
}

/* Whether the packet is the first `size` bytes of frame `id`: every byte, over all of its segments. */
static inline int
test_frame_intact(const struct rte_mbuf *pkt, uint32_t id, uint32_t size)
{
	static uint8_t want[TEST_FRAME_MAX];
	uint32_t at = 0, segs = 0;

	if (size > sizeof(want) || pkt->pkt_len != size)
		return 0;
	test_frame(want, id, size);
	for (const struct rte_mbuf *seg = pkt; seg != NULL; seg = seg->next, segs++) {
		if (seg->data_len > size - at || memcmp(rte_pktmbuf_mtod(seg, const uint8_t *), want + at, seg->data_len) != 0)
			return 0;
		at += seg->data_len;
	}
	return at == size && segs == pkt->nb_segs;
}

/* The control of test_frame_intact(): with one byte changed, the last of the packet, it must say no. */
static inline int
test_frame_change_seen(struct rte_mbuf *pkt, uint32_t id, uint32_t size)
{
	struct rte_mbuf *last = rte_pktmbuf_lastseg(pkt);
	uint8_t *byte = rte_pktmbuf_mtod_offset(last, uint8_t *, last->data_len - 1);
	int seen;

	*byte ^= 1;
	seen = !test_frame_intact(pkt, id, size);
	*byte ^= 1;
	return seen;
}

static inline long
test_file_size(const char *name)
{
	FILE *f = fopen(name, "rb");
	long size;

	if (f == NULL)
		return -1;
	fseek(f, 0, SEEK_END);
	size = ftell(f);
	fclose(f);
	return size;
}

#endif
