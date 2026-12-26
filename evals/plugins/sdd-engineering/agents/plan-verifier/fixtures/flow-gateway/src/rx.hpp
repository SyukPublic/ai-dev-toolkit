#pragma once

#include <rte_ring.h>

#include "app.hpp"
#include "stats.hpp"

// Main lcore: receives on cfg.rx_port and hands the packets to the worker over `ring` until a stop
// is requested.
void rx_loop(const Config& cfg, rte_ring* ring, RxStats& stats) noexcept;
