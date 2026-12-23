#pragma once

#include <rte_ring.h>

#include "app.hpp"
#include "stats/stage_stats.hpp"

// Main lcore: receives on cfg.rx_port and hands bursts to the worker over `ring`.
void rx_loop(const Config& cfg, rte_ring* ring, StageStats& stats) noexcept;
