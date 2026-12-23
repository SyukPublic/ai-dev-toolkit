# tagfwd

A C++20 DPDK application. The main lcore receives bursts from port 0 and hands them to one worker
lcore over an `rte_ring`; the worker rewrites the outer VLAN ID of each tagged packet and
transmits it on port 1. A reporter thread prints the counters once a second.

- DPDK target: 25.11, pinned in `meson.build`; built from the 25.11.4 release with its default
  options (`enable_stdatomic=false`). Compiler: GCC 14, `-O2`.
- Build: `meson setup build && ninja -C build`. Tests: `meson test -C build` (virtual devices only).
- Acceptance criteria: `docs/acceptance.md`. Cite them by ID.
- Counters: each stage counts in its own plain fields and publishes copies for the reporter
  (`src/stats/stage_stats.hpp`).
- Signals follow AC-SIG-1: blocked before `rte_eal_init()`, taken by a control thread with
  `sigwait()` (`src/signals.cpp`).
