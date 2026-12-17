# Traffic mirror

C++20 and DPDK 24.11, built with CMake. One process: a worker per core mirrors packets, a control
thread serves the management API.

- Layers: `docs/architecture.md`
- Specifications: `docs/specs/`, plans: `docs/plans/`
