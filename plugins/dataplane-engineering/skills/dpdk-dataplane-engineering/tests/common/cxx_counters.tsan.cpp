// tsan-race: publish_plain read_plain
//
// Model B of datapath-code.md (block cxx_counters): the owner counts in private plain fields,
// publishes them with relaxed stores at an interval and once more after its loop, and a reporter
// reads the published copy while the owner runs. tests/run.sh builds this file twice under
// ThreadSanitizer. With -DTSAN_EXPECT_RACE the published copy is a plain struct, and every report
// must be a data race between publish_plain() and read_plain(). Without it the block's own
// RxStats, publish() and read_published() are used: the run must be clean, every value the
// reporter saw monotonic, and the values after the join exact, which only the final publication
// makes them (the packet count is not a multiple of the interval). No DPDK library is linked: the
// block needs only RTE_CACHE_LINE_SIZE and RTE_CACHE_GUARD from <rte_common.h>.
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <thread>

#include "cxx_counters.cpp"

static constexpr std::uint64_t kPackets = 200003;
static constexpr std::uint64_t kEvery = 64;  // the application's interval; packets here

static RxStats stats;
static std::atomic<bool> writer_done{false};
static std::atomic<bool> went_backwards{false};

#ifdef TSAN_EXPECT_RACE
struct PlainShown {
    std::uint64_t received, handed_off, dropped;
};
static PlainShown shown_plain;

static void publish_plain(const RxCounts& own)
{
    shown_plain.received = own.received;
    shown_plain.handed_off = own.handed_off;
    shown_plain.dropped = own.dropped;
}

static RxSnapshot read_plain()
{
    return {shown_plain.received, shown_plain.handed_off, shown_plain.dropped};
}

static void publish_now() { publish_plain(stats.own); }
static RxSnapshot read_now() { return read_plain(); }
#else
static void publish_now() { publish(stats); }
static RxSnapshot read_now() { return read_published(stats); }
#endif

static void writer()
{
    for (std::uint64_t i = 1; i <= kPackets; i++) {
        stats.own.received++;
        if (i % 8 == 0)
            stats.own.dropped++;
        else
            stats.own.handed_off++;
        if (i % kEvery == 0)
            publish_now();
    }
    publish_now();  // the final publication: the last periodic one missed the last packets
    writer_done.store(true, std::memory_order_release);
}

static void reader()
{
    RxSnapshot last{0, 0, 0};
    while (!writer_done.load(std::memory_order_acquire)) {
        RxSnapshot s = read_now();
        if (s.received < last.received || s.handed_off < last.handed_off || s.dropped < last.dropped)
            went_backwards.store(true, std::memory_order_relaxed);
        last = s;
    }
}

int main()
{
    std::thread r(reader);
    std::thread w(writer);
    w.join();
    r.join();
    RxSnapshot fin = read_now();
    if (fin.received != kPackets || fin.dropped != kPackets / 8
        || fin.handed_off != kPackets - kPackets / 8 || went_backwards.load()) {
        std::fprintf(stderr, "wrong result: received %llu, handed off %llu, dropped %llu\n",
                     static_cast<unsigned long long>(fin.received),
                     static_cast<unsigned long long>(fin.handed_off),
                     static_cast<unsigned long long>(fin.dropped));
        return 1;
    }
    std::printf("published %llu after the join: exact, monotonic while running\n",
                static_cast<unsigned long long>(fin.received));
    return 0;
}
