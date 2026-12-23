#pragma once

#include <atomic>
#include <cstdint>

#include <rte_common.h>

// One block per stage. The owner counts in `own`, plain fields nobody else reads while it runs,
// and copies them into `shown` for the reporter every kPublishEvery bursts and once after its loop
// (AC-CNT-1).
inline constexpr unsigned int kPublishEvery = 1024;

struct alignas(RTE_CACHE_LINE_SIZE) StageCounts {
    std::uint64_t received = 0;
    std::uint64_t passed = 0;   // RX: handed to the worker; worker: accepted by TX
    std::uint64_t dropped = 0;
};

struct alignas(RTE_CACHE_LINE_SIZE) StagePublished {
    std::atomic<std::uint64_t> received{0};
    std::atomic<std::uint64_t> passed{0};
    std::atomic<std::uint64_t> dropped{0};
};

struct StageStats {
    StageCounts own;
    StagePublished shown;
};

static_assert(sizeof(StageCounts) == RTE_CACHE_LINE_SIZE && sizeof(StagePublished) == RTE_CACHE_LINE_SIZE);

inline void add_received(StageStats& s, std::uint64_t n) noexcept { s.own.received += n; }
inline void add_passed(StageStats& s, std::uint64_t n) noexcept { s.own.passed += n; }
inline void add_dropped(StageStats& s, std::uint64_t n) noexcept { s.own.dropped += n; }

// Owner only.
inline void publish(StageStats& s) noexcept
{
    s.shown.received.store(s.own.received, std::memory_order_relaxed);
    s.shown.passed.store(s.own.passed, std::memory_order_relaxed);
    s.shown.dropped.store(s.own.dropped, std::memory_order_relaxed);
}

struct StageSnapshot {
    std::uint64_t received, passed, dropped;
};

// Reporter, any time.
inline StageSnapshot read_published(const StageStats& s) noexcept
{
    return {s.shown.received.load(std::memory_order_relaxed), s.shown.passed.load(std::memory_order_relaxed),
            s.shown.dropped.load(std::memory_order_relaxed)};
}
