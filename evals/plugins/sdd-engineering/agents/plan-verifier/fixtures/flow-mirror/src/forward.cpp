#include "forward.hpp"

#include <array>
#include <cstdint>

#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#include "app.hpp"

namespace {
constexpr std::uint16_t kBurst = 32;
}

void forwardLoop(const ForwardConfig& config, rte_ring* mirrorRing, rte_mempool* mirrorPool, ForwardStats& stats) noexcept
{
    std::array<rte_mbuf*, kBurst> pkts{};
    std::array<rte_mbuf*, kBurst> copies{};
    std::uint32_t sinceCopy = 0;

    while (!stopRequested.load(std::memory_order_relaxed)) {
        const std::uint16_t n = rte_eth_rx_burst(config.rxPort, 0, pkts.data(), kBurst);
        if (n == 0)
            continue;
        stats.received.add(n);

        unsigned int made = 0;
        for (std::uint16_t i = 0; i < n; i++) {
            if (++sinceCopy < config.every)
                continue;
            sinceCopy = 0;
            rte_mbuf* copy = rte_pktmbuf_copy(pkts[i], mirrorPool, 0, UINT32_MAX);
            if (copy != nullptr)
                copies[made++] = copy;
            else
                stats.mirrorLost.add(1);
        }
        if (made > 0) {
            const unsigned int taken =
                rte_ring_sp_enqueue_burst_elem(mirrorRing, copies.data(), sizeof(rte_mbuf*), made, nullptr);
            stats.mirrored.add(taken);
            if (taken < made) {
                stats.mirrorLost.add(made - taken);
                rte_pktmbuf_free_bulk(copies.data() + taken, made - taken);
            }
        }

        const std::uint16_t sent = rte_eth_tx_burst(config.txPort, 0, pkts.data(), n);
        stats.forwarded.add(sent);
        if (sent < n) {
            stats.dropped.add(static_cast<std::uint64_t>(n - sent));
            rte_pktmbuf_free_bulk(pkts.data() + sent, static_cast<unsigned int>(n - sent));
        }
    }
    forwardDone.store(true, std::memory_order_release);
}
