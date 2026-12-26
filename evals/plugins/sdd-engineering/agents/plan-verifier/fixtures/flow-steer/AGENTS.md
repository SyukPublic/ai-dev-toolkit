# flowsteer

A C++20 DPDK application. The main lcore receives bursts from port 0 and hands them over an
`rte_ring` to one worker lcore, which counts them by size class and frees them.

- Build: `meson setup build && ninja -C build`.
- Feature specs: `docs/specs/`. Decision records: `docs/adr/`; an accepted one is binding.
- Records of runs: `docs/evidence/`.
