# flowgate

A C++20 DPDK application. The main lcore receives bursts from port 0 and hands them to one worker
lcore over an `rte_ring`; the worker rewrites the VLAN ID of tagged packets and transmits on port 1.
A session log records what the application did. `tools/` holds the Python scripts.

- DPDK 25.11, pinned in `meson.build`. Compiler: GCC 14.
- Python 3.12, standard library only.
- Build: `meson setup build && ninja -C build`. Script tests: `python -m pytest tests`.
- Feature specs: `docs/specs/`. Records of runs: `docs/evidence/`.
