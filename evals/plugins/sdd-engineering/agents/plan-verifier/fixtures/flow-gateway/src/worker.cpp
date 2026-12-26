#include "worker.hpp"

#include <array>
#include <cstdint>

#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_pause.h>
#include <rte_ring.h>

#include "vlan.hpp"

namespace {
constexpr unsigned int kBurst = 32;
}

void worker_loop(const Config& cfg, rte_ring* ring, WorkerStats& stats) noexcept
{
    std::array<rte_mbuf*, kBurst> pkts{};

    for (;;) {
        const unsigned int n = rte_ring_sc_dequeue_burst_elem(ring, pkts.data(), sizeof(rte_mbuf*), kBurst, nullptr);
        if (n == 0) {
            if (rx_done.load(std::memory_order_acquire))
                break;
            rte_pause();
            continue;
        }
        stats.received.add(n);
        for (unsigned int i = 0; i < n; i++) {
            if (retag(pkts[i], cfg.new_vid) == Retag::done)
                stats.retagged.add(1);
            else
                stats.unchanged.add(1);
        }
        const std::uint16_t sent = rte_eth_tx_burst(cfg.tx_port, 0, pkts.data(), static_cast<std::uint16_t>(n));
        stats.sent.add(sent);
        if (sent < n) {
            stats.dropped.add(n - sent);
            rte_pktmbuf_free_bulk(pkts.data() + sent, n - sent);
        }
    }
}
