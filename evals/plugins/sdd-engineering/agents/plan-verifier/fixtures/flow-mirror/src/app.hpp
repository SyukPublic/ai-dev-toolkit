#pragma once

#include <atomic>

// Set by the signal thread when a stop signal arrives.
inline std::atomic<bool> stopRequested{false};
// Set by the forwarding lcore after its last enqueue to the mirror ring.
inline std::atomic<bool> forwardDone{false};
