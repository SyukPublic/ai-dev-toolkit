#include "rx.hpp"

#include <array>
#include <cstdint>

#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

namespace {
constexpr std::uint16_t kBurst = 32;
}

void rx_loop(const Config& cfg, rte_ring* ring, RxStats& stats) noexcept
{
    std::array<rte_mbuf*, kBurst> pkts{};

    while (!stop_requested.load(std::memory_order_relaxed)) {
        const std::uint16_t n = rte_eth_rx_burst(cfg.rx_port, 0, pkts.data(), kBurst);
        if (n == 0)
            continue;
        stats.received.add(n);
        const unsigned int k = rte_ring_sp_enqueue_burst_elem(ring, pkts.data(), sizeof(rte_mbuf*), n, nullptr);
        stats.handed.add(k);
        if (k < n) {
            stats.dropped.add(n - k);
            rte_pktmbuf_free_bulk(pkts.data(), n - k);
        }
    }
    rx_done.store(true, std::memory_order_release);
}
