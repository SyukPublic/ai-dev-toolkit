#pragma once

#include <atomic>
#include <cstdint>

// A figure with one writing thread; any thread may read it.
class Counter {
public:
    void add(std::uint64_t n) noexcept
    {
        m_value.store(m_value.load(std::memory_order_relaxed) + n, std::memory_order_relaxed);
    }
    std::uint64_t get() const noexcept { return m_value.load(std::memory_order_relaxed); }

private:
    std::atomic<std::uint64_t> m_value{0};
};

struct alignas(64) ForwardStats {
    Counter received;
    Counter forwarded;
    Counter dropped;
    Counter mirrored;
    Counter mirrorLost;
};

struct alignas(64) MirrorStats {
    Counter sent;
    Counter dropped;
};
