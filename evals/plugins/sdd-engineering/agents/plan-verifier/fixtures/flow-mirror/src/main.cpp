#include <condition_variable>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <mutex>
#include <span>
#include <stop_token>
#include <string>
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
#include "counters.hpp"
#include "counters_file.hpp"
#include "forward.hpp"
#include "mirror.hpp"
#include "options.hpp"

namespace {

constexpr unsigned int kRingSize = 1024;
constexpr unsigned int kPoolSize = 8191;
constexpr std::uint16_t kRxPort = 0;
constexpr std::uint16_t kTxPort = 1;
constexpr std::uint16_t kMirrorPort = 2;

ForwardStats forwardStats;
MirrorStats mirrorStats;

int mirrorMain(void* ring) noexcept
{
    mirrorLoop(kMirrorPort, static_cast<rte_ring*>(ring), mirrorStats);
    return 0;
}

sigset_t stopSignals() noexcept
{
    sigset_t set;
    sigemptyset(&set);
    sigaddset(&set, SIGINT);
    sigaddset(&set, SIGTERM);
    return set;
}

void waitForStop() noexcept
{
    const sigset_t set = stopSignals();
    int sig = 0;
    sigwait(&set, &sig);
    stopRequested.store(true, std::memory_order_relaxed);
}

void printStats(const char* when) noexcept
{
    const auto n = [](const Counter& c) { return static_cast<unsigned long long>(c.get()); };
    std::printf("%s received %llu, forwarded %llu, dropped %llu; copies: mirrored %llu, lost %llu, sent %llu, dropped %llu\n",
                when, n(forwardStats.received), n(forwardStats.forwarded), n(forwardStats.dropped),
                n(forwardStats.mirrored), n(forwardStats.mirrorLost), n(mirrorStats.sent), n(mirrorStats.dropped));
}

void reportLoop(const std::stop_token& stop, std::chrono::seconds interval)
{
    std::mutex mutex;
    std::condition_variable_any wake;
    std::unique_lock lock(mutex);
    while (!wake.wait_for(lock, stop, interval, [&stop] { return stop.stop_requested(); }))
        printStats("now:");
}

void initPort(std::uint16_t port, rte_mempool* pool)
{
    rte_eth_conf conf{};
    std::uint16_t rxd = 1024;
    std::uint16_t txd = 1024;
    if (rte_eth_dev_configure(port, 1, 1, &conf) != 0 || rte_eth_dev_adjust_nb_rx_tx_desc(port, &rxd, &txd) != 0
        || rte_eth_rx_queue_setup(port, 0, rxd, rte_eth_dev_socket_id(port), nullptr, pool) != 0
        || rte_eth_tx_queue_setup(port, 0, txd, rte_eth_dev_socket_id(port), nullptr) != 0
        || rte_eth_dev_start(port) != 0)
        rte_exit(EXIT_FAILURE, "port %u\n", port);
}

}  // namespace

int main(int argc, char** argv)
{
    // Before rte_eal_init(): every thread created later inherits the mask.
    const sigset_t set = stopSignals();
    if (pthread_sigmask(SIG_BLOCK, &set, nullptr) != 0)
        return EXIT_FAILURE;
    const int used = rte_eal_init(argc, argv);
    if (used < 0)
        rte_exit(EXIT_FAILURE, "EAL init failed\n");

    std::string error;
    const auto options = parseOptions(std::span<const char* const>(argv + used + 1, argv + argc), error);
    if (!options) {
        std::fprintf(stderr, "flowmirror: %s\n%s", error.c_str(), usage().c_str());
        rte_eal_cleanup();
        return 2;
    }
    if (options->help) {
        std::printf("%s", usage().c_str());
        rte_eal_cleanup();
        return EXIT_SUCCESS;
    }

    const unsigned int mirrorLcore = rte_get_next_lcore(-1, 1, 0);
    if (mirrorLcore == RTE_MAX_LCORE)
        rte_exit(EXIT_FAILURE, "two lcores are needed\n");
    const int socket = static_cast<int>(rte_socket_id());
    rte_mempool* pool = rte_pktmbuf_pool_create("packets", kPoolSize, 256, 0, RTE_MBUF_DEFAULT_BUF_SIZE, socket);
    rte_mempool* mirrorPool = rte_pktmbuf_pool_create("copies", kPoolSize, 256, 0, RTE_MBUF_DEFAULT_BUF_SIZE, socket);
    // One producer (the main lcore), one consumer (the mirror lcore).
    rte_ring* ring = rte_ring_create("mirror", kRingSize, socket, RING_F_SP_ENQ | RING_F_SC_DEQ);
    if (pool == nullptr || mirrorPool == nullptr || ring == nullptr)
        rte_exit(EXIT_FAILURE, "mbuf pools and ring\n");
    for (std::uint16_t port : {kRxPort, kTxPort, kMirrorPort})
        initPort(port, pool);

    std::thread signals(waitForStop);
    std::jthread reporter(reportLoop, options->interval);
    rte_eal_remote_launch(mirrorMain, ring, mirrorLcore);

    forwardLoop({.rxPort = kRxPort, .txPort = kTxPort, .every = options->every}, ring, mirrorPool, forwardStats);

    rte_eal_mp_wait_lcore();
    reporter.request_stop();
    reporter.join();
    signals.join();
    printStats("final:");

    int status = EXIT_SUCCESS;
    if (!options->countersFile.empty()) {
        if (const std::error_code failed =
                writeCounters(options->countersFile.c_str(), options->every, forwardStats, mirrorStats)) {
            std::fprintf(stderr, "flowmirror: %s: %s\n", options->countersFile.c_str(), failed.message().c_str());
            status = EXIT_FAILURE;
        }
    }

    for (std::uint16_t port : {kRxPort, kTxPort, kMirrorPort}) {
        rte_eth_dev_stop(port);
        rte_eth_dev_close(port);
    }
    rte_ring_free(ring);
    rte_mempool_free(mirrorPool);
    rte_mempool_free(pool);
    rte_eal_cleanup();
    return status;
}
