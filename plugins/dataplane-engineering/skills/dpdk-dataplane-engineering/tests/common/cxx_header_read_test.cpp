// The C++ header read of datapath-code.md (block cxx_header_read) on fields split across two
// segments. The VLAN ID is read right when the tag control information straddles the boundary,
// and when the EtherType does; rte_pktmbuf_read() hands back the caller's buffer there and a
// pointer into the segment when the field is contiguous. Untagged and too-short frames give no
// VLAN ID. The pool must end where it began.
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>

#include <rte_ether.h>
#include <rte_mbuf.h>

#include "cxx_header_read.cpp"
#include "test_eal.h"

// A 64-byte frame whose first segment holds `split` bytes and the second the rest.
static rte_mbuf* make_frame(rte_mempool* pool, std::uint16_t tpid, std::uint16_t tci, std::uint16_t split)
{
    std::array<unsigned char, 64> frame{};
    for (std::size_t i = 0; i < frame.size(); i++)
        frame[i] = static_cast<unsigned char>(i);
    frame[12] = static_cast<unsigned char>(tpid >> 8);
    frame[13] = static_cast<unsigned char>(tpid);
    frame[14] = static_cast<unsigned char>(tci >> 8);
    frame[15] = static_cast<unsigned char>(tci);
    rte_mbuf* a = rte_pktmbuf_alloc(pool);
    rte_mbuf* b = rte_pktmbuf_alloc(pool);
    char* pa = rte_pktmbuf_append(a, split);
    char* pb = rte_pktmbuf_append(b, static_cast<std::uint16_t>(frame.size() - split));
    std::memcpy(pa, frame.data(), split);
    std::memcpy(pb, frame.data() + split, frame.size() - split);
    CHECK(rte_pktmbuf_chain(a, b) == 0);
    return a;
}

int main()
{
    if (test_eal_init(1, nullptr) < 0)
        return 2;
    rte_mempool* pool = rte_pktmbuf_pool_create("hdr", 1023, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, SOCKET_ID_ANY);
    CHECK(pool != nullptr);
    if (test_failures != 0)
        return test_finish("cxx_header_read");
    const std::uint16_t tci = (5U << 13) | (1U << 12) | 100U;   // PCP 5, DEI 1, VID 100
    std::array<unsigned char, 2> buf{};

    rte_mbuf* m = make_frame(pool, RTE_ETHER_TYPE_VLAN, tci, 15);   // TCI: one byte in each segment
    CHECK(m->nb_segs == 2 && m->data_len == 15);
    CHECK(rte_pktmbuf_read(m, 14, 2, buf.data()) == buf.data());     // the read returns the copy
    CHECK(outer_vid(m) == std::optional<std::uint16_t>{100});
    rte_pktmbuf_free(m);

    m = make_frame(pool, RTE_ETHER_TYPE_VLAN, tci, 13);              // the EtherType is split
    CHECK(rte_pktmbuf_read(m, 12, 2, buf.data()) == buf.data());
    CHECK(outer_vid(m) == std::optional<std::uint16_t>{100});
    rte_pktmbuf_free(m);

    m = make_frame(pool, RTE_ETHER_TYPE_VLAN, tci, 32);              // all in the first segment
    CHECK(rte_pktmbuf_read(m, 14, 2, buf.data()) != buf.data());     // a pointer into the mbuf
    CHECK(outer_vid(m) == std::optional<std::uint16_t>{100});
    rte_pktmbuf_free(m);

    m = make_frame(pool, RTE_ETHER_TYPE_IPV4, 0, 15);                // untagged
    CHECK(!outer_vid(m).has_value());
    rte_pktmbuf_free(m);

    m = rte_pktmbuf_alloc(pool);                                     // too short for a tag
    CHECK(m != nullptr && rte_pktmbuf_append(m, 15) != nullptr);
    std::memset(rte_pktmbuf_mtod(m, char*), 0, 15);
    *rte_pktmbuf_mtod_offset(m, unsigned char*, 12) = 0x81;
    CHECK(!outer_vid(m).has_value());
    rte_pktmbuf_free(m);

    CHECK(rte_mempool_in_use_count(pool) == 0);
    std::printf("VLAN ID read across split TCI and split EtherType; untagged and short frames refused\n");
    rte_mempool_free(pool);
    return test_finish("cxx_header_read");
}
