#include "worker.hpp"

#include <array>
#include <cstdint>

#include <rte_ethdev.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#include "vlan.hpp"

namespace {
constexpr unsigned int kBurst = 32;
}

void worker_loop(const Config& cfg, rte_ring* ring, StageStats& stats) noexcept
{
    std::array<rte_mbuf*, kBurst> pkts{};
    unsigned int bursts = 0;

    for (;;) {
        // "done" first: an empty dequeue after it means empty for good (AC-STOP-1)
        const bool done = rx_done.load(std::memory_order_acquire);
        const unsigned int n = rte_ring_sc_dequeue_burst_elem(ring, pkts.data(), sizeof(rte_mbuf*), kBurst, nullptr);
        if (n == 0) {
            if (done)
                break;
            continue;
        }
        add_received(stats, n);
        unsigned int keep = 0;
        for (unsigned int i = 0; i < n; i++) {
            if (set_outer_vid(pkts[i], cfg.new_vid) == 0) {
                pkts[keep++] = pkts[i];
            } else {  // untagged, too short or shared (AC-TAG-2)
                add_dropped(stats, 1);
                rte_pktmbuf_free(pkts[i]);
            }
        }
        const std::uint16_t sent =
            rte_eth_tx_burst(cfg.tx_port, 0, pkts.data(), static_cast<std::uint16_t>(keep));
        add_passed(stats, sent);
        if (sent < keep) {
            add_dropped(stats, keep - sent);
            rte_pktmbuf_free_bulk(pkts.data() + sent, keep - sent);
        }
        if (++bursts % kPublishEvery == 0)
            publish(stats);
    }
    publish(stats);
}
