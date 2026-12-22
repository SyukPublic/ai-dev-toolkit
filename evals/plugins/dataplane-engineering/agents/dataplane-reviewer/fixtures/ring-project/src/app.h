#pragma once

#include <stdbool.h>
#include <stdint.h>

#include <rte_mempool.h>
#include <rte_ring.h>

void install_signal_handlers(void);
bool app_should_stop(void);
void port_init(uint16_t port, struct rte_mempool *pool);
/* After the lcores have joined: dequeue whatever is left, free and count it. */
unsigned int drain_and_count(struct rte_ring *ring);
