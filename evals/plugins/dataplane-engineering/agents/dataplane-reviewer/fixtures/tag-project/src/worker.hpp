#pragma once

#include <rte_ring.h>

#include "app.hpp"
#include "stats/stage_stats.hpp"

// Worker lcore: rewrites the outer VLAN ID and transmits on cfg.tx_port until RX is done and the
// ring is empty.
void worker_loop(const Config& cfg, rte_ring* ring, StageStats& stats) noexcept;
