#include "pool.hpp"

#include <rte_common.h>
#include <rte_lcore.h>
#include <rte_mbuf.h>

namespace {
constexpr unsigned int kBurst = 32;
constexpr unsigned int kCache = 256;
}

rte_mempool* create_pool(unsigned int descriptors, unsigned int ring_size)
{
    const unsigned int in_flight = descriptors + ring_size + 2 * kBurst + 2 * kCache * 3 / 2;
    const unsigned int bursts = RTE_DIV_ROUND_UP(in_flight, kBurst);
    return rte_pktmbuf_pool_create("packets", bursts * kBurst, kCache, 0, RTE_MBUF_DEFAULT_BUF_SIZE,
                                   static_cast<int>(rte_socket_id()));
}
