#pragma once

#include <cstdint>

#include <rte_mbuf.h>

enum class Retag {
    done,
    untagged,  // no 802.1Q tag, or too short to hold one
    shared,    // the bytes of the tag belong to another packet too
};

// Replaces the VLAN ID of an 802.1Q-tagged packet.
Retag retag(rte_mbuf* m, std::uint16_t vid) noexcept;
