#include "rx.hpp"

#include <array>
#include <cstdint>

#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

namespace {
constexpr std::uint16_t kBurst = 32;
}

void rx_loop(const Config& cfg, rte_ring* ring, StageStats& stats) noexcept
{
    std::array<rte_mbuf*, kBurst> pkts{};
    unsigned int bursts = 0;

    while (!stop_requested.load(std::memory_order_relaxed)) {
        const std::uint16_t n = rte_eth_rx_burst(cfg.rx_port, 0, pkts.data(), kBurst);
        if (n == 0)
            continue;
        add_received(stats, n);
        const unsigned int k = rte_ring_sp_enqueue_burst_elem(ring, pkts.data(), sizeof(rte_mbuf*), n, nullptr);
        add_passed(stats, k);
        if (k < n) {  // the ring is full: the rest is still ours
            add_dropped(stats, n - k);
            rte_pktmbuf_free_bulk(pkts.data() + k, n - k);
        }
        if (++bursts % kPublishEvery == 0)
            publish(stats);
    }
    publish(stats);
    rx_done.store(true, std::memory_order_release);  // after the last enqueue (AC-STOP-1)
}
