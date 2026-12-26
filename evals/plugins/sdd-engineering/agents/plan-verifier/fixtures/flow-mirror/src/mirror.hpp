#pragma once

#include <cstdint>

#include <rte_ring.h>

#include "counters.hpp"

// Mirror lcore: transmits the copies from `ring` on `port`. Returns when forwarding has ended and the
// ring is empty.
void mirrorLoop(std::uint16_t port, rte_ring* ring, MirrorStats& stats) noexcept;
