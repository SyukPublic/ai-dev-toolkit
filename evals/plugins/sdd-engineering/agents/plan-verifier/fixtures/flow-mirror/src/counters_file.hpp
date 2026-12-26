#pragma once

#include <cstdint>
#include <system_error>

#include "counters.hpp"

// Writes the final counters as one JSON object. Call it after both lcores have ended.
[[nodiscard]] std::error_code writeCounters(const char* path, std::uint32_t every, const ForwardStats& forward,
                                            const MirrorStats& mirror);
