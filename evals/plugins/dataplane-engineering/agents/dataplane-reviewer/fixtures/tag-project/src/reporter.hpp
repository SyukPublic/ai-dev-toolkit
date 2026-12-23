#pragma once

#include "stats/stage_stats.hpp"

// The reporter thread: prints both stages' published counters once a second until the stop.
void report_loop(const StageStats& rx, const StageStats& worker) noexcept;
// After the join: the final counts.
void report_final(const StageStats& rx, const StageStats& worker, unsigned int left_in_ring) noexcept;
