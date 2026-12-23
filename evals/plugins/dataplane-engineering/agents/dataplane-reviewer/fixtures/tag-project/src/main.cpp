#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <thread>

#include <rte_debug.h>
#include <rte_eal.h>
#include <rte_ethdev.h>
#include <rte_lcore.h>
#include <rte_mbuf.h>
#include <rte_ring.h>

#include "app.hpp"
#include "reporter.hpp"
#include "rx.hpp"
#include "signals.hpp"
#include "stats/stage_stats.hpp"
#include "worker.hpp"

namespace {

constexpr unsigned int kRingSize = 1024;
constexpr unsigned int kPoolSize = 8191;

StageStats rx_stats;
StageStats worker_stats;

struct WorkerArgs {
    Config cfg;
    rte_ring* ring;
};

int worker_main(void* arg) noexcept
{
    const auto* a = static_cast<const WorkerArgs*>(arg);
    worker_loop(a->cfg, a->ring, worker_stats);
    return 0;
}

void port_init(std::uint16_t port, rte_mempool* pool)
{
    rte_eth_conf conf{};
    std::uint16_t nb_rxd = 1024;
    std::uint16_t nb_txd = 1024;
    if (rte_eth_dev_configure(port, 1, 1, &conf) != 0
        || rte_eth_dev_adjust_nb_rx_tx_desc(port, &nb_rxd, &nb_txd) != 0
        || rte_eth_rx_queue_setup(port, 0, nb_rxd, rte_eth_dev_socket_id(port), nullptr, pool) != 0
        || rte_eth_tx_queue_setup(port, 0, nb_txd, rte_eth_dev_socket_id(port), nullptr) != 0
        || rte_eth_dev_start(port) != 0)
        rte_exit(EXIT_FAILURE, "port %u\n", port);
}

// After the join: whatever is left is a bug (AC-STOP-1); free and count it.
unsigned int drain(rte_ring* ring) noexcept
{
    rte_mbuf* left[64];
    unsigned int n = 0;
    unsigned int total = 0;
    while ((n = rte_ring_sc_dequeue_burst_elem(ring, left, sizeof(rte_mbuf*), 64, nullptr)) > 0) {
        rte_pktmbuf_free_bulk(left, n);
        total += n;
    }
    return total;
}

}  // namespace

int main(int argc, char** argv)
{
    if (!block_stop_signals())
        return EXIT_FAILURE;
    const int used = rte_eal_init(argc, argv);
    if (used < 0)
        rte_exit(EXIT_FAILURE, "EAL init failed\n");
    std::thread signals(wait_for_stop_signal);

    const Config cfg;
    rte_mempool* pool = rte_pktmbuf_pool_create("mbufs", kPoolSize, 256, 0, RTE_MBUF_DEFAULT_BUF_SIZE,
                                                static_cast<int>(rte_socket_id()));
    if (pool == nullptr)
        rte_exit(EXIT_FAILURE, "mbuf pool\n");
    port_init(cfg.rx_port, pool);
    port_init(cfg.tx_port, pool);

    // One producer (RX, this lcore), one consumer (the worker); pointer-sized elements.
    rte_ring* ring = rte_ring_create("tags", kRingSize, static_cast<int>(rte_socket_id()),
                                     RING_F_SP_ENQ | RING_F_SC_DEQ);
    if (ring == nullptr)
        rte_exit(EXIT_FAILURE, "ring\n");

    WorkerArgs args{cfg, ring};
    rte_eal_remote_launch(worker_main, &args, rte_get_next_lcore(-1, 1, 0));
    std::thread reporter(report_loop, std::cref(rx_stats), std::cref(worker_stats));

    rx_loop(cfg, ring, rx_stats);

    rte_eal_mp_wait_lcore();
    const unsigned int left = drain(ring);
    reporter.join();
    signals.join();
    report_final(rx_stats, worker_stats, left);

    for (std::uint16_t port : {cfg.rx_port, cfg.tx_port}) {
        rte_eth_dev_stop(port);
        rte_eth_dev_close(port);
    }
    rte_ring_free(ring);
    rte_mempool_free(pool);
    rte_eal_cleanup();
    return left == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
