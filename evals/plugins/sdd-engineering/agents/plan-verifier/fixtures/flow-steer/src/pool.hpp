#pragma once

#include <rte_mempool.h>

// The packet pool for `descriptors` RX descriptors, a ring of `ring_size` and the bursts in work.
rte_mempool* create_pool(unsigned int descriptors, unsigned int ring_size);
