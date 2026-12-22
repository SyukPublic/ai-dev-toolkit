#pragma once

#include <rte_ring.h>

#include "stats.h"

void worker_loop(struct rte_ring *ring, struct worker_stats *stats);
