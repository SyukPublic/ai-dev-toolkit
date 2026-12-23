/* test-flags: -fno-strict-aliasing */
// The C++20 ownership helpers of datapath-code.md (blocks cxx_ownership and cxx_obj_batch): after a
// successful enqueue the owner lets go without touching the packet, after a failed one it keeps it
// and frees it, and a partial burst handoff moves only the accepted prefix, through the _elem API
// and through a void* batch alike. No reinterpret_cast anywhere: the ring of rte_mbuf* is created,
// filled and emptied with one element size, and a void* dequeue turns each element back with
// static_cast. The pool must end where it began. Built with -fno-strict-aliasing, as the skill
// advises for ring code: without it, clang 18 against 25.11.4 read a NULL from the void* array the
// last dequeue below had filled (ring_dequeue_alias_test.c), whatever cast the caller avoids.
#include <cstdio>

#include <rte_mbuf.h>
#include <rte_ring.h>

#include "cxx_obj_batch.cpp"
#include "cxx_ownership.cpp"
#include "test_eal.h"

int main()
{
    if (test_eal_init(1, nullptr) < 0)
        return 2;
    rte_mempool* pool = rte_pktmbuf_pool_create("cxx", 1023, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
    rte_ring* ring = create_mbuf_ring("cxx", 8, SOCKET_ID_ANY, RING_F_SP_ENQ | RING_F_SC_DEQ | RING_F_EXACT_SZ);
    CHECK(pool != nullptr && ring != nullptr);
    if (test_failures != 0)
        return test_finish("cxx_ownership");

    rte_mbuf* first[16] = {};
    {   // partial burst: 16 offered, the ring takes 8, the burst's own array is what it reads
        MbufBurst<16> burst;
        CHECK(rte_pktmbuf_alloc_bulk(pool, burst.slots(), 16) == 0);
        for (int i = 0; i < 16; i++)
            first[i] = burst.slots()[i];
        burst.filled(16);
        CHECK(hand_off_burst(ring, burst) == 8);
        CHECK(burst.count() == 8 && burst.pending()[0] == first[8]);
    }   // the destructor frees the 8 the ring did not take
    CHECK(rte_ring_count(ring) == 8);

    {   // single handoff into a full ring fails and the owner keeps the packet
        MbufPtr m(rte_pktmbuf_alloc(pool));
        CHECK(m != nullptr);
        CHECK(!hand_off(ring, m));
        CHECK(m != nullptr);
    }   // ... and frees it here

    {   // dequeue into a burst owner with the same element size: the accepted prefix, in order
        MbufBurst<16> got;
        CHECK(take_burst(ring, got) == 8);
        bool same = true;
        for (int i = 0; i < 8; i++)
            same = same && got.pending()[i] == first[i];
        CHECK(same);
    }   // freed by the owner

    {   // single handoff into an empty ring succeeds and the owner lets go
        MbufPtr m(rte_pktmbuf_alloc(pool));
        rte_mbuf* raw = m.get();
        CHECK(hand_off(ring, m));
        CHECK(m == nullptr);
        void* obj = nullptr;  // a C stage's void* API on the same ring sees the same pointer
        CHECK(rte_ring_sc_dequeue(ring, &obj) == 0 && static_cast<rte_mbuf*>(obj) == raw);
        rte_pktmbuf_free(static_cast<rte_mbuf*>(obj));
    }

    {   // a void* batch built one packet at a time: 10 pushed, the ring takes 8, 2 stay, in order
        ObjBatch<16> batch;
        rte_mbuf* pushed[10] = {};
        for (int i = 0; i < 10; i++) {
            pushed[i] = rte_pktmbuf_alloc(pool);
            CHECK(pushed[i] != nullptr && batch.push(pushed[i]));
        }
        CHECK(batch.flush(ring) == 8);
        CHECK(batch.size() == 2);
        CHECK(free_dequeued<16>(ring) == 8);
        CHECK(batch.flush(ring) == 2 && batch.size() == 0);   // a retry takes the rest
        void* objs[4] = {};
        CHECK(rte_ring_sc_dequeue_burst(ring, objs, 4, nullptr) == 2);
        CHECK(static_cast<rte_mbuf*>(objs[0]) == pushed[8] && static_cast<rte_mbuf*>(objs[1]) == pushed[9]);
        for (void* o : objs)
            rte_pktmbuf_free(static_cast<rte_mbuf*>(o));      // NULL entries are a no-op
        for (int i = 0; i < 3; i++)
            CHECK(batch.push(rte_pktmbuf_alloc(pool)));
        CHECK(batch.drop_rest() == 3 && batch.size() == 0);   // the drop path frees and counts
    }

    std::atomic<std::uint64_t> counter{0};
    stat_add(counter, 3);
    stat_add(counter, 4);
    CHECK(counter.load() == 7);
    CHECK(!force_quit.load());

    CHECK(rte_ring_count(ring) == 0);
    CHECK(rte_mempool_in_use_count(pool) == 0);
    std::printf("burst prefix handed off and dequeued in order, rest freed; void* batch kept its refused tail\n");
    rte_ring_free(ring);
    rte_mempool_free(pool);
    return test_finish("cxx_ownership");
}
