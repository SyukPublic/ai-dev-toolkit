#pragma once

#include <cstdint>

#include <rte_mbuf.h>
#include <rte_ring.h>

#include "counters.hpp"

struct ForwardConfig {
    std::uint16_t rxPort;
    std::uint16_t txPort;
    std::uint32_t every;  // at least 1
};

// Main lcore: forwards rxPort to txPort and hands a copy of every Nth packet to `mirrorRing` until a
// stop is requested. The copies come from `mirrorPool`.
void forwardLoop(const ForwardConfig& config, rte_ring* mirrorRing, rte_mempool* mirrorPool, ForwardStats& stats) noexcept;
