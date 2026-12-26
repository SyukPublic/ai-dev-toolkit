#include "mirror.hpp"

#include <array>
#include <cstdint>

#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_pause.h>
#include <rte_ring.h>

#include "app.hpp"

namespace {
constexpr unsigned int kBurst = 32;
}

void mirrorLoop(std::uint16_t port, rte_ring* ring, MirrorStats& stats) noexcept
{
    std::array<rte_mbuf*, kBurst> copies{};

    for (;;) {
        const bool last = forwardDone.load(std::memory_order_acquire);
        const unsigned int n = rte_ring_sc_dequeue_burst_elem(ring, copies.data(), sizeof(rte_mbuf*), kBurst, nullptr);
        if (n == 0) {
            if (last)
                break;
            rte_pause();
            continue;
        }
        const std::uint16_t sent = rte_eth_tx_burst(port, 0, copies.data(), static_cast<std::uint16_t>(n));
        stats.sent.add(sent);
        if (sent < n) {
            stats.dropped.add(n - sent);
            rte_pktmbuf_free_bulk(copies.data() + sent, n - sent);
        }
    }
}
