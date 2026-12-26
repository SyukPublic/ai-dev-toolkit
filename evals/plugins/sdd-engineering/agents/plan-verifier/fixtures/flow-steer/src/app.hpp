#pragma once

#include <atomic>
#include <cstdint>

inline std::atomic<bool> stop_requested{false};
inline std::atomic<bool> intake_done{false};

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
