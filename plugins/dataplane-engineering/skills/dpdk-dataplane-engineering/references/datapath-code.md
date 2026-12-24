# Writing DPDK hot-path code

Read this before writing or modifying any per-packet code path. Everything here follows from
the hot-path contract in SKILL.md; the sections add the API-level rules that make each contract
item concrete. API semantics were checked against the 25.11 and 26.11 headers and the programmer's
guide; what differs between the two branches is in versions/compatibility-matrix.md, and every C and
C++ block below compiles against both (the skill's `tests/` check it).

## The canonical forwarding loop

Every fast DPDK worker has the same skeleton. Deviations need a stated reason.

```c fwd_loop
#include <stdatomic.h>
#include <rte_branch_prediction.h>
#include <rte_common.h>
#include <rte_ethdev.h>
#include <rte_lcore.h>
#include <rte_log.h>
#include <rte_mbuf.h>
#include <rte_prefetch.h>
#include <rte_stdatomic.h>

#define BURST_SIZE      32   /* keep it a multiple of 8: some vector PMDs need that */
#define PREFETCH_OFFSET 3    /* l3fwd's value; tune 2-4, never more than ~8 */

static atomic_bool force_quit;            /* set by the signal path only (see "Shutdown") */

struct worker_stats {                     /* one writer, the owning lcore; read live by the stats thread */
	RTE_ATOMIC(uint64_t) rx, tx, tx_drop;
};

/* One writer: a relaxed load and a relaxed store, no read-modify-write. On x86 and arm64 this is
 * the same load/add/store as a plain counter, and the live reader is no longer a data race. */
static inline void
stat_add(RTE_ATOMIC(uint64_t) *c, uint64_t n)
{
	rte_atomic_store_explicit(c, rte_atomic_load_explicit(c, rte_memory_order_relaxed) + n,
				  rte_memory_order_relaxed);
}

struct __rte_cache_aligned worker_ctx {  /* one per lcore; nothing else writes it */
	uint16_t port, rx_queue, tx_port, tx_queue;
	struct worker_stats stats;
	RTE_CACHE_GUARD;                      /* keeps the next ctx out of the adjacent-line prefetcher */
};

static inline void
handle_pkt(struct worker_ctx *ctx, struct rte_mbuf *m)
{
	/* touch headers once, no allocation, no copy, no call that may block */
	(void)ctx; (void)m;
}

static int
worker_main(void *arg)
{
	struct worker_ctx *ctx = arg;
	struct rte_mbuf *pkts[BURST_SIZE];
	int nic_socket = rte_eth_dev_socket_id(ctx->port);

	if (nic_socket >= 0 && nic_socket != (int)rte_socket_id())
		RTE_LOG(WARNING, USER1, "lcore %u polls port %u across NUMA nodes\n",
			rte_lcore_id(), ctx->port);

	while (!atomic_load_explicit(&force_quit, memory_order_relaxed)) {
		uint16_t nb_rx = rte_eth_rx_burst(ctx->port, ctx->rx_queue, pkts, BURST_SIZE);
		if (unlikely(nb_rx == 0))
			continue;                 /* busy polling: empty polls are normal */
		stat_add(&ctx->stats.rx, nb_rx);

		/* prefetch the first packets' data, then stay PREFETCH_OFFSET ahead */
		for (uint16_t i = 0; i < PREFETCH_OFFSET && i < nb_rx; i++)
			rte_prefetch0(rte_pktmbuf_mtod(pkts[i], void *));
		for (uint16_t i = 0; i < nb_rx; i++) {
			if (i + PREFETCH_OFFSET < nb_rx)
				rte_prefetch0(rte_pktmbuf_mtod(pkts[i + PREFETCH_OFFSET], void *));
			handle_pkt(ctx, pkts[i]);
		}

		uint16_t nb_tx = rte_eth_tx_burst(ctx->tx_port, ctx->tx_queue, pkts, nb_rx);
		stat_add(&ctx->stats.tx, nb_tx);
		if (unlikely(nb_tx < nb_rx)) {    /* the driver owns pkts[0..nb_tx-1] only */
			stat_add(&ctx->stats.tx_drop, nb_rx - nb_tx);
			rte_pktmbuf_free_bulk(&pkts[nb_tx], nb_rx - nb_tx);
		}
	}
	return 0;
}
```

Properties to preserve: one mbuf array reused every iteration; zero allocation and zero copies per
packet; a per-lcore context nothing else writes; counters with one writer that the stats thread may
read while the loop runs; the remainder TX did not accept freed and counted; shutdown through an
atomic flag. If `handle_pkt()` can consume or drop a packet, compact the array with a write index
before TX: never leave a freed pointer in the TX burst.

Older DPDK (before 24.03) spelled the alignment as a trailing `} __rte_cache_aligned;`, which
GCC and Clang still accept. `RTE_CACHE_GUARD` (and `RTE_CACHE_GUARD_LINES`, default 1) exist
because a next-N-lines hardware prefetcher drags a neighbouring lcore's line into your cache
even when the structs are 64-byte aligned.

### The same contract in C++20

DPDK's headers are C, and a C++ dataplane keeps the C loop's shape (raw arrays of `rte_mbuf *`,
bursts, no allocation). C++ adds two things worth having: atomics the compiler checks, and an owner
that frees an mbuf on every early return. The rule that makes RAII safe here: ownership leaves the
owner only for the packets the driver or the ring **accepted**, and the owner never touches a packet
after giving it away.

```cpp cxx_ownership
#include <array>
#include <atomic>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <memory>

#include <rte_mbuf.h>
#include <rte_ring.h>

// The signal path stores this flag; only a lock-free atomic is safe in a signal handler.
static_assert(std::atomic<bool>::is_always_lock_free);
inline std::atomic<bool> force_quit{false};

// One writer (the owning lcore), read live by the stats thread: relaxed load + relaxed store.
inline void stat_add(std::atomic<std::uint64_t>& c, std::uint64_t n) noexcept
{
    c.store(c.load(std::memory_order_relaxed) + n, std::memory_order_relaxed);
}

// Owns one mbuf: frees it unless ownership was handed on.
struct MbufFree {
    void operator()(rte_mbuf* m) const noexcept { rte_pktmbuf_free(m); }
};
using MbufPtr = std::unique_ptr<rte_mbuf, MbufFree>;  // same size as rte_mbuf*

// Success: the consumer owns the packet; release() without touching its data.
// Failure: the caller still owns it; the destructor frees it if nobody retries.
inline bool hand_off(rte_ring* ring, MbufPtr& m) noexcept
{
    if (rte_ring_sp_enqueue(ring, m.get()) != 0)
        return false;
    (void)m.release();
    return true;
}

// Owns pkts[first, n) of one burst and frees what is left when it goes out of scope: one
// free_bulk instead of a destructor per packet.
template <std::size_t N>
class MbufBurst {
public:
    MbufBurst() = default;
    MbufBurst(const MbufBurst&) = delete;
    MbufBurst& operator=(const MbufBurst&) = delete;
    ~MbufBurst() { reset(); }

    rte_mbuf** slots() noexcept { return pkts_.data(); }  // fill with rx_burst or a dequeue
    void filled(std::uint16_t n) noexcept { first_ = 0; n_ = n; }
    rte_mbuf** pending() noexcept { return pkts_.data() + first_; }
    std::uint16_t count() const noexcept { return static_cast<std::uint16_t>(n_ - first_); }
    // TX or an enqueue accepted k packets from the front: they are no longer ours.
    void release_prefix(std::uint16_t k) noexcept { first_ = static_cast<std::uint16_t>(first_ + k); }
    void reset() noexcept
    {
        if (n_ > first_)
            rte_pktmbuf_free_bulk(pkts_.data() + first_, static_cast<unsigned int>(n_ - first_));
        first_ = n_ = 0;
    }

private:
    std::array<rte_mbuf*, N> pkts_{};
    std::uint16_t first_ = 0;
    std::uint16_t n_ = 0;
};

// The ring's element is an rte_mbuf*. One constant gives its size on every enqueue and every
// dequeue, and it must equal the size the ring was created with: the ring does not record it, and
// a different size copies wrong bytes.
inline constexpr unsigned int kMbufElem = sizeof(rte_mbuf*);
static_assert(kMbufElem % 4 == 0, "the _elem API takes element sizes that are multiples of 4");
static_assert(kMbufElem == sizeof(void*), "rte_ring_create() makes pointer-sized elements");

// rte_ring_create() is rte_ring_create_elem() with sizeof(void*). Not the _elem form itself: in
// 25.11.4 and 26.11.0 rte_ring_elem.h declares it outside extern "C", and a C++ call fails to link.
inline rte_ring* create_mbuf_ring(const char* name, unsigned int count, int socket,
                                  unsigned int flags) noexcept
{
    return rte_ring_create(name, count, socket, flags);
}

// A partial burst handoff moves only the accepted prefix; the rest stays owned (retry or free it).
// The burst's own array goes to the ring: no cast, no copy into a void* array.
template <std::size_t N>
std::uint16_t hand_off_burst(rte_ring* ring, MbufBurst<N>& burst) noexcept
{
    auto k = static_cast<std::uint16_t>(rte_ring_sp_enqueue_burst_elem(
        ring, burst.pending(), kMbufElem, burst.count(), nullptr));
    burst.release_prefix(k);
    return k;
}

// Dequeue straight into an empty burst owner; what it still held would be overwritten.
template <std::size_t N>
std::uint16_t take_burst(rte_ring* ring, MbufBurst<N>& burst) noexcept
{
    assert(burst.count() == 0);
    auto n = static_cast<std::uint16_t>(rte_ring_sc_dequeue_burst_elem(
        ring, burst.slots(), kMbufElem, static_cast<unsigned int>(N), nullptr));
    burst.filled(n);
    return n;
}
```

Neither adds memory or an allocation: `MbufPtr` is the size of a raw pointer, `MbufBurst` the size of
its array plus two indices. A C++ style guide (the host project's, or `cpp-engineering:cpp-style` if
installed) governs the rest of the code; on the packet path this file's rules win.

#### A ring of `rte_mbuf*` without a cast

`rte_ring_sp_enqueue_burst()` takes `void * const *` and `rte_ring_sc_dequeue_burst()` writes into
`void **`, so an `rte_mbuf *` array reaches them only through a cast. In C, `(void **)pkts` is the
idiom DPDK's own examples use, and the C blocks in this file keep it. In C++ it is a
`reinterpret_cast`, and converting one `rte_mbuf *` to `void *` does not give the right to access an
array of `rte_mbuf *` objects through `void *` lvalues (C++ [basic.lval]); a local `NOLINT` only hides
the diagnostic. Two forms need no cast:

- **The `_elem` API for an `rte_mbuf *` array.** `rte_ring_sp_enqueue_burst_elem()` and
  `rte_ring_sc_dequeue_burst_elem()` take the table as `const void *` / `void *` plus an element size,
  so the burst's own array converts implicitly: `hand_off_burst()` and `take_burst()` above, with no
  intermediate array. Pass the same size at creation, enqueue and dequeue: `kMbufElem`, which the
  `static_assert` pins to `sizeof(void *)`, the size `rte_ring_create()` gives, so a C stage can use the
  plain API on the same ring. `rte_ring_create_elem()` would state the size at creation too, but C++
  cannot link it on 25.11.4 or 26.11.0: `rte_ring_elem.h` declares it outside `extern "C"`, and
  `rte_ring.h` includes that header before opening its own `extern "C"` block (undefined reference to
  `rte_ring_create_elem(char const*, unsigned int, ...)`). The inline enqueue and dequeue functions
  are not affected.
- **A `void *` array for a batch built one packet at a time** (a classifier choosing a ring per
  packet): the plain API takes it without a cast, and the consumer turns each element back with
  `static_cast<rte_mbuf *>`.

```cpp cxx_obj_batch
#include <array>
#include <cstddef>

#include <rte_mbuf.h>
#include <rte_ring.h>

// Packets pushed one at a time into a void* array, for a ring whose element is a pointer
// (rte_ring_create, or create_mbuf_ring of cxx_ownership).
template <std::size_t N>
class ObjBatch {
public:
    ObjBatch() = default;
    ObjBatch(const ObjBatch&) = delete;
    ObjBatch& operator=(const ObjBatch&) = delete;
    ~ObjBatch() { (void)drop_rest(); }

    bool push(rte_mbuf* m) noexcept
    {
        if (n_ == N)
            return false;
        objs_[n_++] = m;  // rte_mbuf* -> void*: an implicit conversion
        return true;
    }
    unsigned int size() const noexcept { return n_; }
    // The ring takes a prefix; the refused packets stay here, in order, for a retry or drop_rest().
    unsigned int flush(rte_ring* ring) noexcept
    {
        unsigned int k = rte_ring_sp_enqueue_burst(ring, objs_.data(), n_, nullptr);
        for (unsigned int i = k; i < n_; i++)
            objs_[i - k] = objs_[i];
        n_ -= k;
        return k;
    }
    // Frees what is left and returns how many, for the drop counter.
    unsigned int drop_rest() noexcept
    {
        unsigned int n = n_;
        for (unsigned int i = 0; i < n; i++)
            rte_pktmbuf_free(static_cast<rte_mbuf*>(objs_[i]));
        n_ = 0;
        return n;
    }

private:
    std::array<void*, N> objs_{};
    unsigned int n_ = 0;
};

// The consumer side of a void* ring: each element turned back on its own. Built by clang against
// 25.11.x, this needs -fno-strict-aliasing ("Cross-core communication: rte_ring").
template <std::size_t N>
unsigned int free_dequeued(rte_ring* ring) noexcept
{
    std::array<void*, N> objs{};
    unsigned int n = rte_ring_sc_dequeue_burst(ring, objs.data(), static_cast<unsigned int>(N), nullptr);
    for (unsigned int i = 0; i < n; i++)
        rte_pktmbuf_free(static_cast<rte_mbuf*>(objs[i]));  // work, then TX or a counted free
    return n;
}
```

On a partial enqueue both forms keep the same ownership: the ring owns the prefix it accepted, the
producer the rest (`release_prefix(k)`, `flush()`), to retry within a bound the project allows or to
free and count. What neither form claims: that it is free, or faster than the cast (both copy
pointer values into the ring, as the plain API does; measure a form on your traffic before preferring
it for speed), and anything about DPDK's own inline copy, which reads and writes the table through
`unaligned_uint64_t` pointers in every form. The cast leaves your code; what DPDK's headers do inside
is DPDK's, and on 25.11.x with clang that copy was measured to break a read of the array after a
dequeue unless the code is built with `-fno-strict-aliasing` ("Cross-core communication: rte_ring"
below).

## mbuf ownership rules (the #1 source of bugs)

- `rte_eth_rx_burst()` hands you owned mbufs. Each must eventually reach exactly one of:
  `rte_eth_tx_burst()` (and be counted as sent), a successful ring enqueue whose consumer takes
  over, or `rte_pktmbuf_free()`. Every exit path of the processing function must satisfy this,
  error paths included. The API gives no error notification on RX: after a long run of zero
  returns, check the link state instead of assuming a bug.
- `rte_eth_tx_burst(port, q, pkts, n)` returns `sent <= n`. "The rte_eth_tx_burst() function
  returns the number of packets it actually sent." The driver now owns `pkts[0..sent-1]`; do
  not touch or free them. `pkts[sent..n-1]` are still yours: free them, or retry with a
  bounded number of attempts. An unbounded retry loop stalls the RX side; dropping with a
  counter is usually right.
- The PMD frees transmitted mbufs lazily, "driven by the tx_free_thresh value", once the NIC
  reports completion. A mempool must therefore cover RX descriptors + TX descriptors in flight
  + bursts in processing + per-lcore caches, for every queue that uses it (formula in
  memory-numa.md). Undersized pools fail only under load, as `rx_nombuf`.
  `rte_eth_tx_done_cleanup()` forces the driver to release completed mbufs when you need them
  back early (packet generators, multi-destination flooding).
- `rte_pktmbuf_clone()` creates an indirect mbuf sharing the data buffer and bumps the direct
  mbuf's refcount; while that refcount is above 1 "the buffer area of a direct mbuf must be
  read-only". To modify headers, `rte_pktmbuf_copy()` a writable copy (or copy the headers out
  first). Clone for read-only fan-out only.
- `rte_pktmbuf_prepend()` and `rte_pktmbuf_append()` return NULL when there is not enough head
  or tail room "without modifying the mbuf"; `rte_pktmbuf_adj()` returns NULL when `len`
  exceeds the first segment; `rte_pktmbuf_trim()` returns -1 when `len` exceeds the last
  segment. `rte_vlan_insert()` returns -ENOSPC without enough headroom and -EINVAL on a shared or
  indirect mbuf (or a first segment too short). Check every one of them, and count the failures.
- `pkt_len` is the whole packet, `data_len` the current segment. They diverge on
  multi-segment mbufs (jumbo frames, LRO, scatter RX). Code that treats `data_len` as the
  packet length is wrong the day jumbo frames arrive. `nb_segs` and the other metadata are
  valid only in the first segment; iterate `m->next` or reject `nb_segs > 1` explicitly
  (rejecting chains is a policy the project has to allow; where it requires chains, handle them).
  `rte_pktmbuf_linearize()` exists but copies, needs tailroom in the first segment, and can fail.
- **A header can straddle two segments.** Before reading one, check the length:
  `rte_pktmbuf_read(m, off, len, buf)` returns NULL when the packet is too short, a pointer into the
  mbuf when the bytes are contiguous, and **a pointer to `buf`, a copy, when they are not**. Writing
  through the returned pointer then changes nothing in the packet. To modify such a header, make
  sure every segment you write is writable (direct, refcount 1: a clone or an external buffer is
  not) and write the bytes back segment by segment; DPDK has no write counterpart of
  `rte_pktmbuf_read()`:

```c pkt_write
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include <rte_byteorder.h>
#include <rte_common.h>
#include <rte_ether.h>
#include <rte_mbuf.h>

/* Write len bytes at offset off of the packet, across segments. Returns 0, or -1 (nothing written)
 * when the packet is too short or a segment it would touch is shared. */
static inline int
pkt_write(struct rte_mbuf *m, uint32_t off, const void *src, uint32_t len)
{
	const uint8_t *s = src;
	struct rte_mbuf *seg;
	uint32_t o, left;

	if (len == 0)
		return 0;
	if ((uint64_t)off + len > rte_pktmbuf_pkt_len(m))
		return -1;
	while (off >= m->data_len) {                    /* the segment that holds off */
		off -= m->data_len;
		m = m->next;
	}
	for (seg = m, o = off, left = len; left > 0; seg = seg->next, o = 0) {
		if (!RTE_MBUF_DIRECT(seg) || rte_mbuf_refcnt_read(seg) != 1)
			return -1;                            /* copy the packet first */
		left -= RTE_MIN(left, (uint32_t)(seg->data_len - o));
	}
	for (seg = m, o = off, left = len; left > 0; seg = seg->next, o = 0) {
		uint32_t chunk = RTE_MIN(left, (uint32_t)(seg->data_len - o));

		memcpy(rte_pktmbuf_mtod_offset(seg, uint8_t *, o), s, chunk);
		s += chunk;
		left -= chunk;
	}
	return 0;
}

/* Example: replace the VLAN ID of an 802.1Q-tagged frame, keeping PCP and DEI, wherever the tag sits. */
static inline int
set_outer_vid(struct rte_mbuf *m, uint16_t vid)
{
	struct rte_ether_hdr eth_copy;
	struct rte_vlan_hdr vlan_copy;
	const struct rte_ether_hdr *eth = rte_pktmbuf_read(m, 0, sizeof(eth_copy), &eth_copy);
	const struct rte_vlan_hdr *vh;
	rte_be16_t tci;

	if (eth == NULL || eth->ether_type != rte_cpu_to_be_16(RTE_ETHER_TYPE_VLAN))
		return -1;                                  /* too short, or not tagged */
	vh = rte_pktmbuf_read(m, sizeof(*eth), sizeof(vlan_copy), &vlan_copy);
	if (vh == NULL)
		return -1;
	/* vh may point at vlan_copy: modify a value, then write it back into the packet */
	tci = rte_cpu_to_be_16((uint16_t)((rte_be_to_cpu_16(vh->vlan_tci) & 0xf000) | (vid & 0x0fff)));
	return pkt_write(m, sizeof(*eth) + offsetof(struct rte_vlan_hdr, vlan_tci), &tci, sizeof(tci));
}
```

The same read in C++, for a two-byte field: check that both bytes exist (`rte_pktmbuf_read()`
returns `nullptr` otherwise), copy them with `std::memcpy` into a local of the field's type, which is
valid for a pointer into the segment and for the copy alike and at any alignment, then convert the
byte order. `std::memcpy` makes the access well defined; it is not a promise of one load instruction,
which is the compiler's choice (look at the generated code when it matters). Writes go back into the
segments as `pkt_write()` does (compile that block as C and declare it `extern "C"`, or port it),
never through the pointer the read returned.

```cpp cxx_header_read
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <optional>

#include <rte_byteorder.h>
#include <rte_ether.h>
#include <rte_mbuf.h>

// A big-endian 16-bit field at offset off, wherever its two bytes sit: rte_pktmbuf_read() returns
// a pointer into the segment when they are contiguous and a pointer to buf, a copy, when they
// straddle a segment boundary.
inline std::optional<std::uint16_t> read_be16(const rte_mbuf* m, std::uint32_t off) noexcept
{
    std::array<unsigned char, sizeof(rte_be16_t)> buf{};
    const void* p = rte_pktmbuf_read(m, off, sizeof(rte_be16_t), buf.data());
    if (p == nullptr)
        return std::nullopt;                          // shorter than off + 2
    rte_be16_t raw = 0;
    std::memcpy(&raw, p, sizeof(raw));
    return rte_be_to_cpu_16(raw);
}

// The VLAN ID of an 802.1Q-tagged frame, read only.
inline std::optional<std::uint16_t> outer_vid(const rte_mbuf* m) noexcept
{
    const auto type = read_be16(m, offsetof(rte_ether_hdr, ether_type));
    if (!type || *type != RTE_ETHER_TYPE_VLAN)
        return std::nullopt;
    const auto tci = read_be16(m, sizeof(rte_ether_hdr) + offsetof(rte_vlan_hdr, vlan_tci));
    if (!tci)
        return std::nullopt;
    return static_cast<std::uint16_t>(*tci & 0x0fffU);
}
```
- `rte_pktmbuf_free(NULL)` is a no-op and `rte_pktmbuf_free_bulk()` tolerates NULL entries;
  `rte_pktmbuf_alloc_bulk()` is all-or-nothing (`-ENOENT`, nothing retrieved).
- When using checksum or TSO offloads call `rte_eth_tx_prepare()` before `tx_burst` for PMDs
  that need it (where the PMD has nothing to prepare it returns n untouched); it may modify packet
  data, so the mbufs "must be safely writable" (direct, refcount 1). It returns k <= n and **stops
  at the first packet the device cannot send**: `pkts[k]` failed (`rte_errno` EINVAL for bad
  offload flags, ENOTSUP for an unsupported offload), `pkts[k+1..n-1]` were never checked, and all
  of `[k, n)` is still yours. Pass only `[0, k)` to `rte_eth_tx_burst()`. If TX then takes s, the
  driver owns `[0, s)` and you own `[s, k)` and `[k, n)`: give both a policy. Dropping the whole
  rejected tail with a counter is the simple one (below); dropping `pkts[k]` alone and preparing
  the rest again is the alternative, bounded at n rounds.

```c tx_prepare
#include <stdint.h>

#include <rte_branch_prediction.h>
#include <rte_ethdev.h>
#include <rte_mbuf.h>

struct tx_counters {           /* one writer; read live by another thread? RTE_ATOMIC + stat_add() */
	uint64_t sent, prep_drop, tx_drop;
};

/* Prepare and send pkts[0, n). On return every mbuf is the driver's, or freed and counted. */
static inline void
prepare_and_send(uint16_t port, uint16_t queue, struct rte_mbuf **pkts, uint16_t n,
		 struct tx_counters *c)
{
	uint16_t k = rte_eth_tx_prepare(port, queue, pkts, n);
	uint16_t s;

	if (unlikely(k < n)) {                          /* [k, n): rejected or unchecked, ours */
		c->prep_drop += n - k;
		rte_pktmbuf_free_bulk(&pkts[k], n - k);
	}
	s = rte_eth_tx_burst(port, queue, pkts, k);     /* only the prepared prefix */
	c->sent += s;                                   /* [0, s): the driver's now */
	if (unlikely(s < k)) {                          /* [s, k): prepared, not taken, ours */
		c->tx_drop += k - s;
		rte_pktmbuf_free_bulk(&pkts[s], k - s);
	}
}
```
- `RTE_ETH_TX_OFFLOAD_MBUF_FAST_FREE` is a contract, not a free speedup: per queue, all mbufs
  must come from one mempool, have refcount 1 and be direct. Enable it only when that is true
  (mlx5 additionally refuses it together with MPRQ).

## Prefetching

RX descriptors tell you packet addresses a burst ahead of when you touch the data; exploit
that. The l3fwd pattern above prefetches the first `PREFETCH_OFFSET` packets, then one packet
ahead of the one being processed. Prefetching the mbuf struct itself is rarely needed on the
RX lcore (the PMD just wrote it), but a consumer dequeuing mbufs from a ring misses on the
header: prefetch dequeued mbufs there. Prefetching table entries right after the lookup key is
computed is often the bigger win. Beyond ~8 packets ahead you evict your own data.

## Per-lcore state and false sharing

The EAL guide lists three ways to keep per-lcore state:

- **Lcore variables** (24.11; experimental in 25.11 and 26.11): `RTE_LCORE_VAR_HANDLE(struct
  worker_stats, stats);` then `RTE_LCORE_VAR_ALLOC(stats)` at init, `RTE_LCORE_VAR(stats)` for
  this thread's instance, `RTE_LCORE_VAR_LCORE(id, stats)` for another lcore's,
  `RTE_LCORE_VAR_FOREACH(id, value, stats)` to aggregate. Allocation is init-only and never
  freed.
- **TLS** (`RTE_DEFINE_PER_LCORE`), for very small objects only.
- **Static arrays** indexed by `rte_lcore_id()`, sized `RTE_MAX_LCORE`, each element cache
  aligned and separated with `RTE_CACHE_GUARD`. The guide calls this "largely obsolete"; it is
  still the most common pattern in the wild and fine when done that way.

Rules that go with them:

- `rte_lcore_id()` values depend on the core list: they are neither dense nor sequential.
  Use them as an array index sized `RTE_MAX_LCORE`, never as a queue id. `--remap-lcore-ids`
  (25.11) exists when contiguity matters.
- An unregistered non-EAL thread has `rte_lcore_id() == LCORE_ID_ANY`: mempool operations
  bypass the per-lcore cache, `rte_timer_manage()` is not allowed. Register control threads
  with `rte_thread_register()` or give them a user-owned cache
  (`rte_mempool_cache_create()`).
- Counters: one writer per counter, the owning lcore, and **one writer does not make a live reader
  safe** (the two correct models are in the next section). What must never be in the loop is a
  `fetch_add` on a counter other lcores write too.
- Object creation (`rte_mempool_create`, `rte_ring_create`, hash and LPM tables, memzones) is
  not thread-safe: create everything on the main lcore at init, then use from workers.
- Two cores writing the same 64-byte line, even different fields, serialise on it. A
  `struct stats[RTE_MAX_LCORE]` with 24-byte elements packs 2-3 lcores per line: pad or align.

### Counters: two models

If anything reads a counter while the workers run (a stats thread, telemetry), a plain field is a
data race: undefined behaviour in C11 and C++, and torn reads on 32-bit targets. Alignment does not
change that, and neither does a single writer: the writer and the reader still share the field. Two
models are correct; choose by how fresh the reader needs the values.

- **A. One relaxed atomic per counter.** `RTE_ATOMIC(uint64_t)` with `stat_add()` in C (the canonical
  loop), `std::atomic<std::uint64_t>` with the same relaxed load and relaxed store in C++
  (`cxx_ownership`). On x86 and arm64 that is the instructions of a plain increment, and the reader
  sees each update.
- **B. Private plain counters, published.** The owner counts in plain fields nobody else reads, and
  copies them with relaxed stores into separate atomic fields at an interval the application chooses
  (every N bursts, or when the TSC passes a deadline), and once more after its loop ends. The reader
  loads only the published fields, at most one interval old. The last periodic copy can miss the last
  bursts: the final values come from that final publication, or from the private fields read after
  the join. `rte_eal_wait_lcore()` and `rte_eal_mp_wait_lcore()` load the lcore's state with acquire,
  which the lcore stores with release after its function returns (25.11.4 and 26.11.0 sources), so
  everything the worker wrote is visible once they return.

For both:

- Relaxed fields are not one moment: received, handed off and dropped read one after another can come
  from different updates. A reader that needs them to agree (received = handed off + dropped) gets a
  snapshot, a sequence lock per lcore (`rte_seqlock_t`) or the totals after the join; otherwise it
  says that the fields are read at slightly different moments.
- Relaxed is enough because nothing else depends on the value. A counter the reader uses to decide
  that other data is ready (filled slots, a "done" count) needs a release store and an acquire load,
  like any guard.
- Keep the owner's hot fields and the published fields on different cache lines, and each lcore's
  block on lines of its own: in an array, neighbouring elements share a line unless the element type
  is aligned and sized to whole lines. In C++:

```cpp cxx_counters
#include <atomic>
#include <cstdint>

#include <rte_common.h>

// Model B. The owning lcore counts in plain fields nobody else reads, copies them into atomic
// fields for the reporter at the interval the application chooses, and once more after its loop.
struct alignas(RTE_CACHE_LINE_SIZE) RxCounts {      // owner only: written per burst
    std::uint64_t received = 0;
    std::uint64_t handed_off = 0;
    std::uint64_t dropped = 0;
};

struct alignas(RTE_CACHE_LINE_SIZE) RxPublished {   // owner writes, reporter reads
    std::atomic<std::uint64_t> received{0};
    std::atomic<std::uint64_t> handed_off{0};
    std::atomic<std::uint64_t> dropped{0};
};

struct RxStats {                                    // one per lcore, in an array
    RxCounts own;
    RxPublished shown;
    RTE_CACHE_GUARD;
};

static_assert(std::atomic<std::uint64_t>::is_always_lock_free);
static_assert(sizeof(RxCounts) == RTE_CACHE_LINE_SIZE && sizeof(RxPublished) == RTE_CACHE_LINE_SIZE,
              "the owner's line and the reporter's line are different lines");
static_assert(alignof(RxStats) == RTE_CACHE_LINE_SIZE && sizeof(RxStats) % RTE_CACHE_LINE_SIZE == 0,
              "neighbouring elements of an RxStats array never share a line");

// Owner. Each store is relaxed: every field is right on its own, and the reporter gets no single
// moment across fields.
inline void publish(RxStats& s) noexcept
{
    s.shown.received.store(s.own.received, std::memory_order_relaxed);
    s.shown.handed_off.store(s.own.handed_off, std::memory_order_relaxed);
    s.shown.dropped.store(s.own.dropped, std::memory_order_relaxed);
}

struct RxSnapshot {
    std::uint64_t received, handed_off, dropped;
};

// Reporter, while the workers run: values at most one publication old, read at slightly
// different moments. After the final publish() or the join they are the final counts.
inline RxSnapshot read_published(const RxStats& s) noexcept
{
    return {s.shown.received.load(std::memory_order_relaxed),
            s.shown.handed_off.load(std::memory_order_relaxed),
            s.shown.dropped.load(std::memory_order_relaxed)};
}
```

The alignment holds for a static array, for `new` (C++17 honours `alignas`) and for
`rte_zmalloc_socket(..., RTE_CACHE_LINE_SIZE, socket)`; not for memory from `malloc` or a byte buffer.

Publishing costs cache-line traffic, not a lock: each time the reader loads a published line, the
owner's next store to it has to fetch the line back. Publishing on every packet (a published field
updated in the per-packet loop, or on the owner's hot line) is therefore a **potential performance
risk** that grows with how often the reader looks. It is a defect only where the project's contract
fixes the interval or a measurement shows the cost: cycles per packet or throughput before and after
on the same traffic, `perf c2c` for the line. The interval itself is the application's choice.

What a review asks of every counter: who writes it, who reads it and when (live, or after the join),
how often each side touches it, and what else the reader expects to see when it sees a value. The
number of writers alone answers none of these.

## Cross-core communication: rte_ring

- Modes: SP/SC, MP/MC (the default, "can perform quite poorly on some overcommitted
  scenarios": a producer preempted between head and tail update stalls the others), MP_RTS /
  MC_RTS (relaxed tail sync; two 64-bit CAS per operation) and MP_HTS / MC_HTS (fully
  serialised head+tail, enables the peek API). Pick the narrowest mode that is true; SP/SC is
  several times cheaper than MP/MC. Use RTS or HTS when lcores can be preempted (VMs,
  containers without dedicated cores, overcommitted hosts).
- `count` is a power of two and the usable capacity is `count - 1` (one slot tells full from
  empty): `rte_ring_create("r", 1024, ...)` holds 1023 objects. With the `RING_F_EXACT_SZ` flag
  (spelled without `RTE_`) the capacity is exactly `count`, any value; the ring rounds its memory
  up. Check with `rte_ring_get_capacity()`, not by assumption.
- `bulk` is all-or-nothing; `burst` transfers what fits and returns the count. A datapath
  usually wants burst, and the un-enqueued remainder is still the producer's to free or retry.
- Count ring-full events on enqueue: a full ring means the consumer is the bottleneck, and a
  silent drop makes that invisible.
- A successful enqueue is a handoff, not a completion: the producer must not touch the mbuf
  afterwards, and the consumer stage now owns it and has to bring it to TX or a counted free,
  including at shutdown ("Stopping a pipeline" below). A failed enqueue leaves it with the
  producer: free it or retry it, never both and never neither.
- Rings move pointers. For ordered multi-stage pipelines look at `rte_soring` (staged ring; its
  peek API arrived in 26.07) or eventdev; both are heavier, so measure.
- C passes the burst as `(void **)pkts`, as DPDK's examples do. C++ code passes an `rte_mbuf *` array
  through the `_elem` API with one element size, or builds a `void *` batch, and needs no cast ("A ring
  of `rte_mbuf*` without a cast" above).
- **On 25.11.x, build ring code with `-fno-strict-aliasing` when the compiler is clang.** The enqueue
  and dequeue functions are inline, so their copy is compiled into your translation unit, and on
  25.11.x x86-64 it writes the slots through `unaligned_uint64_t`, a plain `uint64_t` there. Measured
  with clang 18.1.3 at `-O1` to `-O3` against 25.11.4, in C and C++: a slot of a `void *` array that
  the code had set to NULL read back NULL after `rte_ring_sc_dequeue_burst()` had filled it, so the
  dequeued packet is lost and leaked, or handled twice where the old value was an earlier packet.
  Type-based alias analysis took the `uint64_t` stores as unable to change a `void *` and reused the
  NULL (visible in the LLVM IR); with `-fno-strict-aliasing` every case was right. GCC 14, the 26.11.0
  headers and a 25.11.4 build with `enable_stdatomic=true` did not show it in the same tests, which
  does not prove they cannot. A cast-free caller changes nothing here: the copy is DPDK's
  (`tests/common/ring_dequeue_alias_test.c`).

## Read-mostly tables: RCU

- `rte_rcu_qsbr`: readers `rte_rcu_qsbr_thread_register()` + `rte_rcu_qsbr_thread_online()`
  once, then report `rte_rcu_qsbr_quiescent()` once per loop iteration at a point where no
  table reference is held (top or bottom of the `while` loop). Writers delete the entry, call
  `rte_rcu_qsbr_start()` and `rte_rcu_qsbr_check()` (or the blocking
  `rte_rcu_qsbr_synchronize()`), then free. `rte_rcu_qsbr_dq_*` is the deferred-free queue
  that batches this; `rte_hash`, `rte_lpm` and (since 25.11) FIB6 integrate it directly.
- Call `rte_rcu_qsbr_thread_offline()` before any blocking call on a reader lcore, or the
  grace period never ends.
- **A swapped pointer publishes; it does not reclaim.** A double-buffered table behind an
  atomically swapped pointer tells readers where the new table is and says nothing about when the
  old one is free. A reader preempted right after loading A holds it as long as the scheduler keeps
  it off the CPU, while the writer runs any number of its own iterations: neither the writer's
  loop count nor a fixed delay proves anything. The old table is neither freed nor rewritten (not
  even to become the next B) until a grace period that started after the swap has ended:

```c rcu_table
#include <stdbool.h>
#include <stdint.h>

#include <rte_rcu_qsbr.h>
#include <rte_stdatomic.h>

struct table;                                    /* the application's read-mostly table */
static RTE_ATOMIC(struct table *) live_table;

/* Writer (control thread): publish next, then wait until no reader can still hold the old one. */
static struct table *
publish_table(struct rte_rcu_qsbr *qsv, struct table *next)
{
	struct table *old = rte_atomic_exchange_explicit(&live_table, next, rte_memory_order_acq_rel);
	uint64_t token = rte_rcu_qsbr_start(qsv);

	rte_rcu_qsbr_check(qsv, token, true);    /* every registered reader passed a quiescent point */
	return old;                              /* only now may it be freed or rewritten */
}

/* Reader (worker lcore): load once per iteration, report quiescent at the iteration boundary. */
static inline const struct table *
reader_table(void)
{
	return rte_atomic_load_explicit(&live_table, rte_memory_order_acquire);
}

static inline void
reader_iteration_end(struct rte_rcu_qsbr *qsv, unsigned int thread_id)
{
	rte_rcu_qsbr_quiescent(qsv, thread_id);  /* no table pointer may be held past this point */
}
```

## Atomics and the memory model

DPDK moved to the C11 memory model. The programmer's guide's rules:

- Counters need atomicity only: relaxed ordering.
- Spinlock-style code: acquire on the compare-and-swap, release on the unlock store.
- Reader/writer handoff: the writer stores the payload relaxed, then the guard with release;
  the reader loads the guard with acquire, then the payload relaxed.
- Use `<stdatomic.h>` in application code, or DPDK's `rte_stdatomic.h` wrappers
  (`RTE_ATOMIC(type)`, `rte_atomic_load_explicit`, `rte_atomic_store_explicit`,
  `rte_atomic_fetch_add_explicit`, `rte_memory_order_relaxed` ...). The legacy `rte_atomicNN_*`
  API and the `rte_smp_mb/rmb/wmb` barriers are deprecated in 25.11 and removed in 26.11: use
  `rte_atomic_thread_fence()` or, better, the release store / acquire load the barrier stood for.
- `volatile` is not synchronisation. The l2fwd sample's `static volatile bool force_quit`
  works on the platforms it is tested on; the correct form is an atomic flag.
- On x86 the cost of a locked instruction is the whole story; on Arm a missing acquire or
  release is a real reordering bug, not a theoretical one.

### What `RTE_ATOMIC(T)` is

The macro does not make a field atomic by itself. What it expands to depends on the language, on
DPDK's `enable_stdatomic` build option (`RTE_ENABLE_STDATOMIC` is `#define`d or `#undef`ined in the
install's `rte_build_config.h`) and on the release:

| DPDK build | C | C++ |
| --- | --- | --- |
| 25.11.4 or 26.11.0, `enable_stdatomic=false`, the default (both built and tested) | `T`; `rte_atomic_*_explicit` are `__atomic` builtins; `++x` is a plain add | the same |
| 25.11.4, `enable_stdatomic=true` (built and tested separately) | `_Atomic(T)`; `++x` is a seq_cst atomic read-modify-write (`lock add` on x86-64) | `rte_stdatomic.h` has no C++ branch: g++ 14 does not compile it (C++20 or C++23); clang++ 18 does not in C++23, and in C++20 takes `_Atomic(T)` as a C11 extension (an error under `-pedantic-errors`) but then rejects an `<atomic>` included after any DPDK header that pulls it in |
| 26.11.0, `enable_stdatomic=true` (headers read, not built) | `_Atomic(T)` | `T` with `__atomic` builtins: 26.11 adds a C++ branch |

Not checked: later 25.11 point releases. The online 25.11 API pages, generated from 25.11.5-rc1, show
the C++ branch that 26.11 has; whether a final 25.11.5 keeps it is for the header of the release you
build against to say, not for this table.

In every configuration:

- Touch an `RTE_ATOMIC` field only through `rte_atomic_*_explicit` with an explicit order: a load and a
  store for a single writer, `rte_atomic_fetch_add_explicit` where several lcores write. `++`, `+=`, a
  plain assignment or a plain read is a plain access where the macro gives `T` (a data race with a
  live reader), and a seq_cst atomic operation where it gives `_Atomic(T)` (for `++` and `+=` a locked
  read-modify-write per update); neither is the single-writer counter. The scanner reports `++`,
  `--`, a compound or a plain assignment as a candidate
  (`rte-atomic-plain-op`): judge it with the language, the build's configuration, the DPDK version and
  who else touches the field.
- Your own fields in C++ are `std::atomic<std::uint64_t>` (with `is_always_lock_free` checked where it
  matters), not `RTE_ATOMIC`: its expansion changes with the configuration, and in one of them the
  code does not compile.
- Fields of DPDK's structures are reached through DPDK's API (`rte_mbuf_refcnt_read()`,
  `rte_ring_count()`), the types they have: do not change them, and do not wrap them in
  `std::atomic_ref` on your own. The macro's name promises nothing about what your access does.

## Branches, arithmetic and codegen

- `likely()` / `unlikely()` on error and empty-poll paths keep the fast path fall-through.
  Cold code (errors, slow path, logging) goes into separate `__rte_noinline` / `__rte_cold`
  functions so it does not pollute the instruction cache.
- Per-packet helpers are `static inline` in headers; `__rte_always_inline` only with evidence
  that the compiler got it wrong.
- Integer division or modulo by a non-constant costs 20-90 cycles. Power-of-two sizes let
  `& (n - 1)` replace `% n`, **but only when n is a power of two**: with three workers,
  `i & 2` never selects worker 1 and sends half the traffic to worker 2. For an arbitrary n
  (round-robin over the workers a configuration gives you) keep a wrapping index,
  `if (++next == n) next = 0;`. Rings already enforce power-of-two sizes.
- No floating point on the datapath.
- Build DPDK with `-Dplatform=native` (or the deployment target's `-Dcpu_instruction_set`) and
  the app with `-O3 -march=<deployment target>`. Vector PMD paths (AVX2, AVX-512, NEON, SVE)
  are selected at runtime; `--force-max-simd-bitwidth=512` is required for AVX-512 on Intel
  ice, and any offload the PMD marks as unsupported by its vector path silently selects the
  scalar path (check the driver's feature table). On 26.11 the i40e, iavf and ice drivers have no
  SSE path any more (removed in 26.03): a CPU without AVX2 runs them scalar.
- Verify, do not assume: `objdump -d` the loop. A `call` to memcpy, malloc, printf or a lock
  inside it is a finding.

## Offloads

- Query `rte_eth_dev_info_get()` and request only what `rx_offload_capa` / `tx_offload_capa`
  contain. Offloads set in `rte_eth_dev_configure()`'s `[rt]xmode.offloads` apply to every
  queue and cannot be disabled per queue; per-queue offloads go into
  `rte_eth_[rt]x_queue_setup()`.
- RX checksum validation: `RTE_ETH_RX_OFFLOAD_IPV4_CKSUM`, `UDP_CKSUM`, `TCP_CKSUM`; the result
  arrives in `ol_flags` (`RTE_MBUF_F_RX_IP_CKSUM_GOOD` / `BAD` / `NONE`, same for L4).
- TX checksum contract (mbuf library guide): set `l2_len` and `l3_len` (plus `l4_len` and
  `tso_segsz` for TSO), set `RTE_MBUF_F_TX_IPV4` with `RTE_MBUF_F_TX_IP_CKSUM`, zero the IP
  checksum field, put the pseudo-header checksum from `rte_ipv4_phdr_cksum()` into the L4
  checksum field and set `RTE_MBUF_F_TX_UDP_CKSUM` or `RTE_MBUF_F_TX_TCP_CKSUM`. Each flag needs
  the matching `RTE_ETH_TX_OFFLOAD_*` capability.
- RSS: `rte_eth_conf.rx_adv_conf.rss_conf.rss_hf` within `flow_type_rss_offloads`; the hash is
  in `m->hash.rss` when `RTE_MBUF_F_RX_RSS_HASH` is set. **The hash spreads load; it does not
  identify a flow.** Different keys collide on 32 bits, and `rss_hf` decides what goes into the
  hash: without the L4 types every connection between two hosts gets the same one, and tunnel
  inner headers are often left out. A flow table keys on the full tuple the application's
  semantics define and compares it on every lookup. The RSS hash may still save the hash
  computation, as the bucket selector or the precomputed signature
  (`rte_hash_lookup_with_hash()`, `rte_hash_add_key_with_hash()`), but only when the flag is set
  and every insert computes the same value (`rte_softrss()` with the NIC's RSS key over the same
  tuple); otherwise hash in software.
- `RTE_ETH_TX_OFFLOAD_MULTI_SEGS` if you ever transmit chains; `RTE_ETH_RX_OFFLOAD_SCATTER` for
  frames larger than the mbuf data room.

## Multi-queue scaling

- One lcore polls one (port, queue) pair, assigned at init. The ethdev API is lock-free: "the
  receive function of a PMD cannot be invoked in parallel on two logical cores to poll the same
  Rx queue", and the application enforces that. The same holds for TX queues: one per lcore
  per port unless the PMD advertises `RTE_ETH_TX_OFFLOAD_MT_LOCKFREE`.
- Distribution across queues is RSS's job. When specific flows must land on specific cores,
  `rte_flow` with a queue action; when flows are too few or too skewed for RSS, eventdev
  (atomic or ordered queues) or a software distributor stage. Measure before adding a stage.
- Low-rate TX paths still need batching: `rte_eth_tx_buffer()` accumulates and
  `rte_eth_tx_buffer_flush()` on a timer drains it (l2fwd drains every 100 us); set
  `rte_eth_tx_buffer_set_err_callback()` so dropped packets are counted, not leaked.

## Initialisation order (port_init)

1. `rte_eth_dev_info_get(port, &dev_info)`: intersect offloads, read `rx_desc_lim` /
   `tx_desc_lim`, `max_rx_queues`, and the PMD's `default_rxportconf` / `default_txportconf`
   recommendations.
2. `rte_eth_dev_configure(port, nb_rxq, nb_txq, &port_conf)`.
3. `rte_eth_dev_adjust_nb_rx_tx_desc(port, &nb_rxd, &nb_txd)` clamps to device limits.
4. `rte_eth_rx_queue_setup(port, q, nb_rxd, rte_eth_dev_socket_id(port), &rxconf, pool)` and
   `rte_eth_tx_queue_setup(port, q, nb_txd, socket, &txconf)` per queue, with `txconf` taken
   from `dev_info.default_txconf` plus the offloads. `rte_eth_dev_socket_id()` returns -1
   (`SOCKET_ID_ANY`, `rte_errno` 0) when the socket is unknown (vdevs, many VMs): treat that as
   "any", never index an array with it.
5. `rte_eth_dev_start()`, then `rte_eth_promiscuous_enable()` only if the app really wants
   everything, then wait for the link with `rte_eth_link_get_nowait()` in a bounded loop.
6. Launch workers: `RTE_LCORE_FOREACH_WORKER(lcore) rte_eal_remote_launch(worker_main,
   &ctx[lcore], lcore);` and `rte_eal_mp_wait_lcore()` at the end.
7. Iterate ports with `RTE_ETH_FOREACH_DEV(port)`; port ids are not contiguous.
8. Bifurcated drivers (mlx5): `rte_flow_isolate()` before configure when the kernel must keep
   receiving the traffic you do not match.

## Shutdown, errors and device events

- **Signals.** A handler may only store to a lock-free atomic (or a `volatile sig_atomic_t`):
  check it, `_Static_assert(ATOMIC_BOOL_LOCK_FREE == 2, ...)` in C,
  `static_assert(std::atomic<bool>::is_always_lock_free)` in C++. The alternative that needs no
  such check: block the signals with `pthread_sigmask()` before `rte_eal_init()` (the EAL threads
  inherit the mask) and take them with `sigwait()` in a dedicated control thread, which sets the
  flag.
- **Run to completion** (every lcore does RX, work and TX): the flag ends the loop, each worker
  finishes the burst in hand (TX it, free and count the rest) and returns. The main lcore then
  `rte_eal_mp_wait_lcore()`, and per port `rte_eth_dev_stop()` (returns `-EBUSY` when the port
  cannot be stopped in its current state), `rte_eth_dev_close()` ("the device cannot be
  restarted"), then `rte_eal_cleanup()`. Missing stop/close leaves hardware and driver state
  that breaks the next run, bifurcated drivers especially.
- **A pipeline** (RX on one lcore, work on others, rings between) needs more than a shared flag:
  a consumer that sees the flag can exit before the producer's last enqueue, and those packets,
  already handed off, belong to nobody. See the next section.
- Register `rte_eth_dev_callback_register(port, RTE_ETH_EVENT_INTR_RMV, ...)` wherever a VF can
  be revoked (Azure host servicing, SR-IOV); `RTE_ETH_EVENT_INTR_RESET` is sent to a VF on PF
  reset (passive mode: stop queues and RX/TX, then `rte_eth_dev_reset()` from the same thread);
  proactive-mode drivers signal `RTE_ETH_EVENT_ERR_RECOVERING`, `RECOVERY_SUCCESS` and
  `RECOVERY_FAILED`, and control-path calls return `-EBUSY` in between. Callbacks run on the
  interrupt thread: never close the device inside one; schedule it.
- Control threads (`rte_thread_create_control()`) run on CPUs outside the dataplane set; if
  none is free they fall back to the main lcore and compete with its polling (delayed alarms,
  missed hot-plug events, telemetry timeouts). Leave part of one core free.

### Stopping a pipeline

Stop the stages in data order, each one only after the one before it is finished:

1. The RX stage sees the flag and stops calling `rte_eth_rx_burst()`. It finishes the burst in
   hand (enqueue it, free and count what the ring did not take), and only then publishes "done"
   with a **release** store. With several producers on one ring, each one increments a count of
   finished producers instead.
2. A consumer exits only when it has seen "done" with an **acquire** load *and, after that*, got
   an empty dequeue. The order matters: an empty ring checked before reading "done" can be
   followed by the producer's last enqueue, and those packets are lost. A consumer that feeds
   another ring publishes its own "done" the same way, so a chain of stages drains front to back.
3. The main lcore joins every lcore (`rte_eal_mp_wait_lcore()`), checks that every ring is
   empty (`rte_ring_count() == 0`; drain and count anything left, it is a bug), then stops and
   closes the ports, frees the rings, then the pools, then calls `rte_eal_cleanup()`.
4. Account for every packet, per stage, after the drain: what the stage received = accepted by
   TX + handed off + processed + dropped, each outcome counted where the code decides it, and the
   pool's `rte_mempool_in_use_count()` back to its idle value. A free ends ownership and is not an
   outcome: a stage without TX frees the packets it processed as well as the ones it dropped, so
   the number of frees says nothing about losses. Count outcomes per packet, and check the
   returned segments through the pool when chains are possible. A snapshot taken while packets are
   in flight does not satisfy these equalities yet: compare the totals after the drain. A free on
   an abort or emergency path is counted the way the project decides, apart from the normal
   outcomes.

   Example, an application without TX. RX receives 10 packets; the ring takes 8 and is full for 2,
   which RX frees and counts as dropped: RX 10 = 8 handed off + 2 dropped. The workers process 7
   and drop 1 they do not support: workers 8 = 7 processed + 1 dropped. Three packets were lost,
   seven succeeded, and all ten were freed.

```c pipeline_stop
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>

#include <rte_branch_prediction.h>
#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#define STAGE_BURST 32

static atomic_bool stop_requested;               /* set by the signal path */
static atomic_bool rx_done;                      /* set by the RX stage after its last enqueue */

struct rx_stage {
	uint16_t port, queue;
	struct rte_ring *out;
	uint64_t rx, ring_full;
};

struct work_stage {
	struct rte_ring *in;
	uint64_t handled;
};

static int
rx_stage_main(void *arg)
{
	struct rx_stage *s = arg;
	struct rte_mbuf *pkts[STAGE_BURST];

	while (!atomic_load_explicit(&stop_requested, memory_order_relaxed)) {
		uint16_t n = rte_eth_rx_burst(s->port, s->queue, pkts, STAGE_BURST);
		unsigned int k;

		if (n == 0)
			continue;
		s->rx += n;
		k = rte_ring_sp_enqueue_burst(s->out, (void **)pkts, n, NULL);
		if (unlikely(k < n)) {                /* not handed off: still ours */
			s->ring_full += n - k;
			rte_pktmbuf_free_bulk(&pkts[k], n - k);
		}
	}
	/* the burst in hand is finished; nothing is enqueued after this store */
	atomic_store_explicit(&rx_done, true, memory_order_release);
	return 0;
}

static int
work_stage_main(void *arg)
{
	struct work_stage *s = arg;
	struct rte_mbuf *pkts[STAGE_BURST];

	for (;;) {
		/* read "done" first: an empty dequeue after seeing it means empty for good */
		bool done = atomic_load_explicit(&rx_done, memory_order_acquire);
		unsigned int n = rte_ring_mc_dequeue_burst(s->in, (void **)pkts, STAGE_BURST, NULL);

		if (n == 0) {
			if (done)
				break;
			continue;
		}
		s->handled += n;                      /* work, then TX or a counted free */
		rte_pktmbuf_free_bulk(pkts, n);
	}
	return 0;
}
```

## Idle cores and power

Busy polling shows 100% CPU whatever the load; that is expected, and a PMD core showing less
than 100% is a finding (something blocks the loop). To save power on purpose use PMD power
management, `rte_power_ethdev_pmgmt_queue_enable(lcore, port, queue, mode)` with
`RTE_POWER_MGMT_TYPE_MONITOR` (needs WAITPKG on x86; one queue per lcore unless
`rte_power_monitor_multi()` is available), `PAUSE` or `SCALE`, or interrupt mode
(`rte_eth_dev_rx_intr_*` with `rte_epoll_wait()`, see the l3fwd-power sample). Do not add an
ad-hoc `usleep()` on your own initiative.

**An adaptive pause the project has decided on** (a requirement, an ADR) is a legitimate policy;
the l3fwd-power sample pauses after empty polls too. Implement the record's numbers, and keep the
pause bounded:

```c idle_pause
#include <stdbool.h>
#include <stdint.h>

#include <rte_common.h>
#include <rte_cycles.h>

#define IDLE_POLLS  64       /* the record's numbers */
#define IDLE_MIN_US 1
#define IDLE_MAX_US 64

struct idle_state {
	bool     enabled;        /* off unless the record says otherwise */
	uint32_t empty_polls;
	uint32_t pause_us;
};

/* Call after every poll with the burst size it returned. */
static inline void
idle_after_poll(struct idle_state *s, uint16_t nb_rx)
{
	if (nb_rx != 0) {
		s->empty_polls = 0;              /* traffic resets both, not only the counter */
		s->pause_us = IDLE_MIN_US;
		return;
	}
	if (s->enabled && ++s->empty_polls >= IDLE_POLLS) {
		rte_delay_us_sleep(s->pause_us);
		s->pause_us = RTE_MIN(s->pause_us * 2, (uint32_t)IDLE_MAX_US);
	}
}
```

- It is a setting, off unless the record says otherwise; benchmarks run in busy polling.
- **The real pause is much longer than the nominal one.** Linux adds the thread's timer slack to
  every `nanosleep()`, 50 us by default and none for a real-time thread
  (`prctl(PR_SET_TIMERSLACK, ...)` lowers it), and then comes the wake-up latency. Measured in a
  WSL2 virtual machine: a nominal 1 us lasted 225 us, 64 us lasted 430 us (medians).
- So measure the poll gap on the target with `rte_rdtsc()` and size from that: the longest gap
  times the arrival rate has to fit into the RX descriptors. 430 us at 2 Mpps is 860 packets,
  too many for 512 descriptors. Confirm with `imissed` staying at zero when traffic returns.

## Functional checks without a NIC

Ownership, shutdown and header handling can be tested on any Linux machine, in CI too, with
virtual devices instead of a NIC: `net_ring` (rings as ports), `net_null` (an endless RX source and
a sink), `net_pcap` (`rx_pcap=` / `tx_pcap=` files), and EAL options
`--no-huge --no-pci --vdev=<dev>` (no hugepages, no device binding, no root for most cases). How these
devices and testpmd behave, by release, and which results are no evidence: virtual-devices.md.

- Check the bytes that leave, not only the counters: capture TX into a pcap file (or a ring the
  test reads), and decode it with something independent of the code under test (a second parser,
  a pcap library, fixed expected bytes). For an application with no TX, check each packet in a
  test hook before it is freed.
- Cover the edges the hot path skips in the lab: an untagged frame where a tag is expected, a
  header split across two segments (build the chain with `rte_pktmbuf_chain()`), too little
  headroom for an insertion, a shared mbuf (a clone) where a write is planned, a full ring, a stop
  between the last RX and the last enqueue.
- Assert the accounting at the end: rings empty, every received packet with exactly one outcome,
  `rte_mempool_in_use_count()` back at its idle value.
- Performance is not measured here: vdevs say nothing about a NIC's rates.

Sources: DPDK Programmer's Guide (Writing Efficient Code, Mbuf, Ring, RCU, Hash, EAL, Ethernet
Device and Power Management chapters), the `rte_ethdev.h` / `rte_mbuf.h` / `rte_mempool.h` /
`rte_ring.h` / `rte_ring_elem.h` / `rte_ether.h` / `rte_stdatomic.h` headers of 25.11 and 26.11,
`eal_common_launch.c` and `eal_common_thread.c` of both (the lcore wait), the l3fwd, l3fwd-power, l2fwd
and skeleton sample applications, `prctl(2)` on timer slack, the C11 and C++ memory models (data
races, signal handlers, [atomics.order]), C++ [basic.lval] (access through a glvalue of another type).
The `RTE_ATOMIC` table was measured on 2026-12-23 with gcc 14 and clang 18 against 25.11.4 and 26.11.0
as installed and against a separate 25.11.4 build with `enable_stdatomic=true`.
