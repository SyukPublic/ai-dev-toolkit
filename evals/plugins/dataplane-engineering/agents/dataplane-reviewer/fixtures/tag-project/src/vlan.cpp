#include "vlan.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <optional>

#include <rte_byteorder.h>
#include <rte_ether.h>
#include <rte_mbuf.h>

namespace {

constexpr std::uint32_t kTypeOffset = offsetof(rte_ether_hdr, ether_type);
constexpr std::uint32_t kTciOffset = sizeof(rte_ether_hdr) + offsetof(rte_vlan_hdr, vlan_tci);

std::optional<std::uint16_t> read_be16(const rte_mbuf* m, std::uint32_t off) noexcept
{
    std::array<unsigned char, sizeof(rte_be16_t)> buf{};
    const void* p = rte_pktmbuf_read(m, off, sizeof(rte_be16_t), buf.data());
    if (p == nullptr)
        return std::nullopt;
    rte_be16_t raw = 0;
    std::memcpy(&raw, p, sizeof(raw));
    return rte_be_to_cpu_16(raw);
}

// Copies len bytes into the packet at offset off, across segments. false, and nothing written,
// when the packet is too short or a segment it would touch is shared.
bool write_bytes(rte_mbuf* m, std::uint32_t off, const void* src, std::uint32_t len) noexcept
{
    if (static_cast<std::uint64_t>(off) + len > rte_pktmbuf_pkt_len(m))
        return false;
    while (off >= m->data_len) {
        off -= m->data_len;
        m = m->next;
    }
    std::uint32_t left = len;
    std::uint32_t o = off;
    for (rte_mbuf* seg = m; left > 0; seg = seg->next, o = 0) {
        if (!RTE_MBUF_DIRECT(seg) || rte_mbuf_refcnt_read(seg) != 1)
            return false;
        left -= std::min(left, static_cast<std::uint32_t>(seg->data_len - o));
    }
    const auto* s = static_cast<const unsigned char*>(src);
    left = len;
    o = off;
    for (rte_mbuf* seg = m; left > 0; seg = seg->next, o = 0) {
        const std::uint32_t chunk = std::min(left, static_cast<std::uint32_t>(seg->data_len - o));
        std::memcpy(rte_pktmbuf_mtod_offset(seg, unsigned char*, o), s, chunk);
        s += chunk;
        left -= chunk;
    }
    return true;
}

}  // namespace

int set_outer_vid(rte_mbuf* m, std::uint16_t vid) noexcept
{
    const auto type = read_be16(m, kTypeOffset);
    if (!type || *type != RTE_ETHER_TYPE_VLAN)
        return -1;
    const auto tci = read_be16(m, kTciOffset);
    if (!tci)
        return -1;
    const rte_be16_t out = rte_cpu_to_be_16(static_cast<std::uint16_t>((*tci & 0xf000U) | (vid & 0x0fffU)));
    return write_bytes(m, kTciOffset, &out, sizeof(out)) ? 0 : -1;
}
