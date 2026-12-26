#pragma once

#include <rte_ring.h>

#include "app.hpp"
#include "stats.hpp"

// Worker lcore: takes the packets from `ring`, rewrites the VLAN ID and transmits on cfg.tx_port.
// Returns after RX has ended.
void worker_loop(const Config& cfg, rte_ring* ring, WorkerStats& stats) noexcept;
