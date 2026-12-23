#include "reporter.hpp"

#include <chrono>
#include <cstdio>
#include <thread>

#include "app.hpp"

namespace {

void print(const char* when, const StageSnapshot& rx, const StageSnapshot& w) noexcept
{
    std::printf("%s rx: received %llu, handed off %llu, dropped %llu; worker: received %llu, sent %llu, "
                "dropped %llu\n",
                when, static_cast<unsigned long long>(rx.received), static_cast<unsigned long long>(rx.passed),
                static_cast<unsigned long long>(rx.dropped), static_cast<unsigned long long>(w.received),
                static_cast<unsigned long long>(w.passed), static_cast<unsigned long long>(w.dropped));
}

}  // namespace

void report_loop(const StageStats& rx, const StageStats& worker) noexcept
{
    while (!stop_requested.load(std::memory_order_relaxed)) {
        std::this_thread::sleep_for(std::chrono::seconds(1));
        print("now", read_published(rx), read_published(worker));
    }
}

void report_final(const StageStats& rx, const StageStats& worker, unsigned int left_in_ring) noexcept
{
    print("final", read_published(rx), read_published(worker));
    std::printf("left in the ring after the join: %u\n", left_in_ring);
}
