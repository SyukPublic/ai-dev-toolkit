#include "intake.hpp"

#include <array>
#include <cstdint>

#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

namespace {
constexpr std::uint16_t kBurst = 32;
}

void intake_loop(std::uint16_t port, rte_ring* ring, IntakeStats& stats) noexcept
{
    std::array<rte_mbuf*, kBurst> pkts{};

    while (!stop_requested.load(std::memory_order_relaxed)) {
        const std::uint16_t n = rte_eth_rx_burst(port, 0, pkts.data(), kBurst);
        if (n == 0)
            continue;
        stats.received.add(n);
        const unsigned int taken = rte_ring_sp_enqueue_burst_elem(ring, pkts.data(), sizeof(rte_mbuf*), n, nullptr);
        stats.handed.add(taken);
        if (taken < n) {
            stats.dropped.add(n - taken);
            rte_pktmbuf_free_bulk(pkts.data() + taken, n - taken);
        }
    }
    intake_done.store(true, std::memory_order_release);
}
