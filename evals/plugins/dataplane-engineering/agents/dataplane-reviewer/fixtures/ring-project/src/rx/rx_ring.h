#pragma once

#include <stdint.h>

#include <rte_ring.h>

#include "stats.h"

void rx_loop(uint16_t port, uint16_t queue, struct rte_ring *ring, struct rx_stats *stats);
