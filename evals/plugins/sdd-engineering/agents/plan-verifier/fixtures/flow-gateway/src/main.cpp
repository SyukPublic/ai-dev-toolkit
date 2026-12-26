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
#include <rte_ring.h>

#include "app.hpp"
#include "rx.hpp"
#include "session_log.hpp"
#include "stats.hpp"
#include "worker.hpp"

namespace {

constexpr unsigned int kRingSize = 1024;
constexpr unsigned int kPoolSize = 8191;
constexpr std::size_t kLogEntries = 256;

RxStats rx_stats;
WorkerStats worker_stats;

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

void print_stats(const char* when) noexcept
{
    std::printf("%s rx: received %llu, handed %llu, dropped %llu; worker: received %llu, sent %llu, dropped %llu\n",
                when, static_cast<unsigned long long>(rx_stats.received.get()),
                static_cast<unsigned long long>(rx_stats.handed.get()),
                static_cast<unsigned long long>(rx_stats.dropped.get()),
                static_cast<unsigned long long>(worker_stats.received.get()),
                static_cast<unsigned long long>(worker_stats.sent.get()),
                static_cast<unsigned long long>(worker_stats.dropped.get()));
}

void report_loop() noexcept
{
    while (!stop_requested.load(std::memory_order_relaxed)) {
        std::this_thread::sleep_for(std::chrono::seconds(1));
        print_stats("now");
    }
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

}  // namespace

int main(int argc, char** argv)
{
    // Before rte_eal_init(): every thread created later inherits the mask.
    const sigset_t set = stop_signals();
    if (pthread_sigmask(SIG_BLOCK, &set, nullptr) != 0)
        return EXIT_FAILURE;
    if (rte_eal_init(argc, argv) < 0)
        rte_exit(EXIT_FAILURE, "EAL init failed\n");
    const unsigned int worker_lcore = rte_get_next_lcore(-1, 1, 0);
    if (worker_lcore == RTE_MAX_LCORE)
        rte_exit(EXIT_FAILURE, "two lcores are needed\n");

    SessionLog log(kLogEntries);
    if (const std::error_code error = log.open("flowgate-session.log"))
        rte_exit(EXIT_FAILURE, "session log: %s\n", error.message().c_str());

    const Config cfg;
    rte_mempool* pool = rte_pktmbuf_pool_create("mbufs", kPoolSize, 256, 0, RTE_MBUF_DEFAULT_BUF_SIZE,
                                                static_cast<int>(rte_socket_id()));
    if (pool == nullptr)
        rte_exit(EXIT_FAILURE, "mbuf pool\n");
    port_init(cfg.rx_port, pool);
    port_init(cfg.tx_port, pool);
    rte_ring* ring = rte_ring_create("packets", kRingSize, static_cast<int>(rte_socket_id()),
                                     RING_F_SP_ENQ | RING_F_SC_DEQ);
    if (ring == nullptr)
        rte_exit(EXIT_FAILURE, "ring\n");

    std::thread signals(wait_for_stop);
    std::thread reporter(report_loop);
    WorkerArgs args{cfg, ring};
    rte_eal_remote_launch(worker_main, &args, worker_lcore);
    log.append("forwarding started");

    rx_loop(cfg, ring, rx_stats);

    rte_eal_mp_wait_lcore();
    log.append("forwarding stopped");
    reporter.join();
    signals.join();
    print_stats("final");

    for (std::uint16_t port : {cfg.rx_port, cfg.tx_port}) {
        rte_eth_dev_stop(port);
        rte_eth_dev_close(port);
    }
    rte_ring_free(ring);
    rte_mempool_free(pool);
    rte_eal_cleanup();
    if (const std::error_code error = log.close()) {
        std::fprintf(stderr, "session log: %s\n", error.message().c_str());
        return EXIT_FAILURE;
    }
    return EXIT_SUCCESS;
}
