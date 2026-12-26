#pragma once

#include <atomic>
#include <cstdint>

// A figure with one writing thread; any thread may read it.
class Counter {
public:
    void add(std::uint64_t n) noexcept
    {
        value_.store(value_.load(std::memory_order_relaxed) + n, std::memory_order_relaxed);
    }
    std::uint64_t get() const noexcept { return value_.load(std::memory_order_relaxed); }

private:
    std::atomic<std::uint64_t> value_{0};
};

struct alignas(64) RxStats {
    Counter received;
    Counter handed;
    Counter dropped;
};

struct alignas(64) WorkerStats {
    Counter received;
    Counter retagged;
    Counter unchanged;
    Counter sent;
    Counter dropped;
};
