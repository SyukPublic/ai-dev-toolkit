// The C++20 ownership helpers of datapath-code.md (block cxx_ownership): after a successful
// enqueue the owner lets go without touching the packet, after a failed one it keeps it and frees
// it, and a partial burst handoff moves only the accepted prefix. The pool must end where it began.
#include <cstdio>

#include <rte_mbuf.h>
#include <rte_ring.h>

#include "cxx_ownership.cpp"
#include "test_eal.h"

int main()
{
    if (test_eal_init(1, nullptr) < 0)
        return 2;
    rte_mempool* pool = rte_pktmbuf_pool_create("cxx", 1023, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
    rte_ring* ring = rte_ring_create("cxx", 8, SOCKET_ID_ANY, RING_F_SP_ENQ | RING_F_SC_DEQ | RING_F_EXACT_SZ);
    CHECK(pool != nullptr && ring != nullptr);
    if (test_failures != 0)
        return test_finish("cxx_ownership");
    void* out[16];

    {   // partial burst: 16 offered, the ring takes 8
        MbufBurst<16> burst;
        CHECK(rte_pktmbuf_alloc_bulk(pool, burst.slots(), 16) == 0);
        burst.filled(16);
        CHECK(hand_off_burst(ring, burst) == 8);
        CHECK(burst.count() == 8);
    }   // the destructor frees the 8 the ring did not take
    CHECK(rte_ring_count(ring) == 8);

    {   // single handoff into a full ring fails and the owner keeps the packet
        MbufPtr m(rte_pktmbuf_alloc(pool));
        CHECK(m != nullptr);
        CHECK(!hand_off(ring, m));
        CHECK(m != nullptr);
    }   // ... and frees it here
    unsigned int n = rte_ring_sc_dequeue_burst(ring, out, 16, nullptr);
    CHECK(n == 8);
    rte_pktmbuf_free_bulk(reinterpret_cast<rte_mbuf**>(out), n);

    {   // single handoff into an empty ring succeeds and the owner lets go
        MbufPtr m(rte_pktmbuf_alloc(pool));
        CHECK(hand_off(ring, m));
        CHECK(m == nullptr);
    }
    n = rte_ring_sc_dequeue_burst(ring, out, 16, nullptr);
    CHECK(n == 1);
    rte_pktmbuf_free_bulk(reinterpret_cast<rte_mbuf**>(out), n);

    std::atomic<std::uint64_t> counter{0};
    stat_add(counter, 3);
    stat_add(counter, 4);
    CHECK(counter.load() == 7);
    CHECK(!force_quit.load());

    CHECK(rte_mempool_in_use_count(pool) == 0);
    std::printf("burst prefix handed off, rest freed; failed handoff kept and freed; success released\n");
    rte_ring_free(ring);
    rte_mempool_free(pool);
    return test_finish("cxx_ownership");
}
