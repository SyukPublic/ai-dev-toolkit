#pragma once

// Before rte_eal_init(): every thread created afterwards inherits the mask (AC-SIG-1).
bool block_stop_signals() noexcept;
// The control thread's body: waits for a stop signal and asks the dataplane to stop.
void wait_for_stop_signal() noexcept;
