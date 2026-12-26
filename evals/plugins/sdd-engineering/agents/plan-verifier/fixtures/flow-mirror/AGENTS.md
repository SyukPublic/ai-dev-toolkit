# flowmirror

A C++20 DPDK application. The main lcore forwards packets from port 0 to port 1 and copies every Nth
packet for a second lcore, which transmits the copies on port 2.

- DPDK 25.11, pinned in `meson.build`. Compiler: GCC 14.
- C++ names: functions and variables in `camelCase`, data members of classes with the prefix `m_`,
  types in `PascalCase`. `#pragma once` in headers.
- Python 3.12, standard library only.
- Build: `meson setup build && ninja -C build`. Script tests: `python -m pytest tests`.
- Feature specs: `docs/specs/`. Decision records: `docs/adr/`; an accepted one is binding.
