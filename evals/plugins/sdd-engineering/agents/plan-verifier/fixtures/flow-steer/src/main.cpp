#include <array>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <thread>

#include <pthread.h>

#include <rte_debug.h>
#include <rte_eal.h>
#include <rte_ethdev.h>
#include <rte_launch.h>
#include <rte_lcore.h>
#include <rte_mbuf.h>
#include <rte_pause.h>
#include <rte_ring.h>

#include "app.hpp"
#include "intake.hpp"
#include "pool.hpp"

namespace {

constexpr unsigned int kRingSize = 1024;
constexpr std::uint16_t kDescriptors = 1024;
constexpr std::uint16_t kPort = 0;
constexpr unsigned int kBurst = 32;

IntakeStats intake_stats;
struct alignas(64) WorkerStats {
    Counter small;  // up to 128 bytes
    Counter large;
} worker_stats;

int worker_main(void* arg) noexcept
{
    auto* ring = static_cast<rte_ring*>(arg);
    std::array<rte_mbuf*, kBurst> pkts{};
    for (;;) {
        const bool last = intake_done.load(std::memory_order_acquire);
        const unsigned int n = rte_ring_sc_dequeue_burst_elem(ring, pkts.data(), sizeof(rte_mbuf*), kBurst, nullptr);
        if (n == 0) {
            if (last)
                return 0;
            rte_pause();
            continue;
        }
        for (unsigned int i = 0; i < n; i++)
            (rte_pktmbuf_pkt_len(pkts[i]) <= 128 ? worker_stats.small : worker_stats.large).add(1);
        rte_pktmbuf_free_bulk(pkts.data(), n);
    }
}

sigset_t stop_signals() noexcept
{
    sigset_t set;
    sigemptyset(&set);
    sigaddset(&set, SIGINT);
    sigaddset(&set, SIGTERM);
    return set;
}

void wait_for_stop() noexcept
{
    const sigset_t set = stop_signals();
    int sig = 0;
    sigwait(&set, &sig);
    stop_requested.store(true, std::memory_order_relaxed);
}

void print_stats() noexcept
{
    std::printf("received %llu, handed %llu, dropped %llu; small %llu, large %llu\n",
                static_cast<unsigned long long>(intake_stats.received.get()),
                static_cast<unsigned long long>(intake_stats.handed.get()),
                static_cast<unsigned long long>(intake_stats.dropped.get()),
                static_cast<unsigned long long>(worker_stats.small.get()),
                static_cast<unsigned long long>(worker_stats.large.get()));
}

void report_loop() noexcept
{
    while (!stop_requested.load(std::memory_order_relaxed)) {
        std::this_thread::sleep_for(std::chrono::seconds(1));
        print_stats();
    }
}

}  // namespace

int main(int argc, char** argv)
{
    const sigset_t set = stop_signals();
    if (pthread_sigmask(SIG_BLOCK, &set, nullptr) != 0)
        return EXIT_FAILURE;
    if (rte_eal_init(argc, argv) < 0)
        rte_exit(EXIT_FAILURE, "EAL init failed\n");
    const unsigned int worker = rte_get_next_lcore(-1, 1, 0);
    if (worker == RTE_MAX_LCORE)
        rte_exit(EXIT_FAILURE, "two lcores are needed\n");

    rte_mempool* pool = create_pool(kDescriptors, kRingSize);
    rte_ring* ring = rte_ring_create("packets", kRingSize, static_cast<int>(rte_socket_id()),
                                     RING_F_SP_ENQ | RING_F_SC_DEQ);
    const rte_eth_conf conf{};
    if (pool == nullptr || ring == nullptr || rte_eth_dev_configure(kPort, 1, 0, &conf) != 0
        || rte_eth_rx_queue_setup(kPort, 0, kDescriptors, rte_eth_dev_socket_id(kPort), nullptr, pool) != 0
        || rte_eth_dev_start(kPort) != 0)
        rte_exit(EXIT_FAILURE, "setup\n");

    std::thread signals(wait_for_stop);
    std::thread reporter(report_loop);
    rte_eal_remote_launch(worker_main, ring, worker);
    intake_loop(kPort, ring, intake_stats);
    rte_eal_mp_wait_lcore();
    reporter.join();
    signals.join();
    print_stats();

    rte_eth_dev_stop(kPort);
    rte_eth_dev_close(kPort);
    rte_ring_free(ring);
    rte_mempool_free(pool);
    rte_eal_cleanup();
    return EXIT_SUCCESS;
}
