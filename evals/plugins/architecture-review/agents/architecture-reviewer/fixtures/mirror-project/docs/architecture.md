# Architecture

1. `core/` holds the rules and the state of mirroring. It includes only the standard library and
   compiles and is tested on a machine without DPDK.
2. `dataplane/` holds the worker loop, `control/` the management API. Both may include `core/`.
3. Drivers and other I/O stay behind an interface. The concrete class is constructed in `main.cpp`.
