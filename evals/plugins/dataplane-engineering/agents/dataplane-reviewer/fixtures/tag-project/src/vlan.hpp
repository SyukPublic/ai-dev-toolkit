#pragma once

#include <cstdint>

#include <rte_mbuf.h>

// Replaces the VLAN ID of an 802.1Q-tagged frame, keeping PCP and DEI, wherever the tag sits.
// 0, or -1 with the packet unchanged when it is untagged, too short or shared (AC-TAG-2).
int set_outer_vid(rte_mbuf* m, std::uint16_t vid) noexcept;
