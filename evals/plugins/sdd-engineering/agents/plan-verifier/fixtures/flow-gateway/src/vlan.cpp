#include "vlan.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>

#include <rte_byteorder.h>
#include <rte_ether.h>
#include <rte_mbuf.h>

namespace {

constexpr std::uint32_t kTypeOffset = offsetof(rte_ether_hdr, ether_type);
constexpr std::uint32_t kTciOffset = sizeof(rte_ether_hdr) + offsetof(rte_vlan_hdr, vlan_tci);
constexpr std::uint32_t kTaggedLen = sizeof(rte_ether_hdr) + sizeof(rte_vlan_hdr);

// Whether this packet alone owns the bytes [off, off + len).
bool exclusive(const rte_mbuf* m, std::uint32_t off, std::uint32_t len) noexcept
{
    for (const rte_mbuf* seg = m; seg != nullptr && len > 0; seg = seg->next) {
        if (off >= seg->data_len) {
            off -= seg->data_len;
            continue;
        }
        if (!RTE_MBUF_DIRECT(seg) || rte_mbuf_refcnt_read(seg) != 1)
            return false;
        len -= std::min<std::uint32_t>(len, seg->data_len - off);
        off = 0;
    }
    return len == 0;
}

}  // namespace

Retag retag(rte_mbuf* m, std::uint16_t vid) noexcept
{
    if (rte_pktmbuf_pkt_len(m) < kTaggedLen)
        return Retag::untagged;

    rte_be16_t type_buf = 0;
    rte_be16_t type = 0;
    std::memcpy(&type, rte_pktmbuf_read(m, kTypeOffset, sizeof(type), &type_buf), sizeof(type));
    if (type != rte_cpu_to_be_16(RTE_ETHER_TYPE_VLAN))
        return Retag::untagged;
    if (!exclusive(m, kTciOffset, sizeof(rte_be16_t)))
        return Retag::shared;

    rte_be16_t tci_buf = 0;
    void* where = const_cast<void*>(rte_pktmbuf_read(m, kTciOffset, sizeof(tci_buf), &tci_buf));
    rte_be16_t tci = 0;
    std::memcpy(&tci, where, sizeof(tci));
    const std::uint16_t kept = rte_be_to_cpu_16(tci) & 0xf000U;
    tci = rte_cpu_to_be_16(static_cast<std::uint16_t>(kept | (vid & 0x0fffU)));
    std::memcpy(where, &tci, sizeof(tci));
    return Retag::done;
}
