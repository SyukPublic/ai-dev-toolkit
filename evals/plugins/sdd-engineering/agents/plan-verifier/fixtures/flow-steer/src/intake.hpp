#pragma once

#include <cstdint>

#include <rte_ring.h>

#include "app.hpp"

struct alignas(64) IntakeStats {
    Counter received;
    Counter handed;
    Counter dropped;
};

// Main lcore: receives on `port` and hands the packets to the worker until a stop is requested.
void intake_loop(std::uint16_t port, rte_ring* ring, IntakeStats& stats) noexcept;
