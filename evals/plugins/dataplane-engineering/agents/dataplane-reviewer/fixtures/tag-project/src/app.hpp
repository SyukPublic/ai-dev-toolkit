#pragma once

#include <atomic>
#include <cstdint>

// Set by the control thread when a stop signal arrives (AC-SIG-1).
inline std::atomic<bool> stop_requested{false};
// Set by RX after its last enqueue: nothing reaches the ring afterwards (AC-STOP-1).
inline std::atomic<bool> rx_done{false};

struct Config {
    std::uint16_t rx_port = 0;
    std::uint16_t tx_port = 1;
    std::uint16_t new_vid = 100;
};
