# ringfwd

A C11 DPDK application. One RX lcore receives bursts from port 0 and hands them to the worker
lcores over an `rte_ring`; the workers process each packet and free it. There is no TX.

- DPDK target: 25.11, pinned in `meson.build`.
- Build: `meson setup build && ninja -C build`. Tests: `meson test -C build` (virtual devices only).
- Acceptance criteria: `docs/acceptance.md`. Cite them by ID.
- Counters are per lcore, written by their own lcore only and read by the control thread
  (`src/stats.h`).
