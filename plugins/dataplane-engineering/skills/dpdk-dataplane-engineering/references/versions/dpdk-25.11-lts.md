# DPDK 25.11 LTS: the baseline

The skill's defaults are written for 25.11 unless a line names another branch. This file holds what
is specific to 25.11; compatibility-matrix.md compares it with 26.11. Checked on 2026-12-18 against
the 25.11.4 headers, release notes, deprecation notice and `lib/mempool/rte_mempool.c` of v25.11.

## Status

- Long-term-support branch, released November 2025, maintained until **December 2028** (the DPDK
  roadmap's stable-release table). Point releases are 25.11.x; take the newest one, they carry fixes
  only. A fix can still change a public header: the online 25.11 API pages, generated from
  25.11.5-rc1, show a C++ branch in `rte_stdatomic.h` that 25.11.4 does not have. The facts in this
  skill are from 25.11.4; read the header of the point release you build against before relying on
  one of them for another.
- The version a project builds against is in `pkg-config --modversion libdpdk`, or in `RTE_VER_YEAR`
  / `RTE_VER_MONTH` / `RTE_VER_MINOR` of `rte_build_config.h`; in code, compare `RTE_VERSION` with
  `RTE_VERSION_NUM(25, 11, 0, 0)` from `rte_version.h`.

## Build and EAL

- meson + ninja only (since 20.11); applications link with `pkg-config --cflags --libs libdpdk`.
  Makefile-era examples are obsolete. The `enable_kmods` build option was removed in 25.11: igb_uio
  lives in the separate dpdk-kmods repository.
- Cores: `-l` / `--lcores` and `-S`; the coremask options `-c` / `-s` are deprecated (still parsed).
  `--remap-lcore-ids` (`-R`) is new in 25.11 and gives contiguous lcore ids.
- Memory: `--numa-mem` / `--numa-limit` are the documented names; `--socket-mem` / `--socket-limit`
  still parse as aliases.
- Gone from the option table long before 25.11: `-w` (use `-a` / `--allow`, `-b` / `--block`) and
  `--master-lcore` (use `--main-lcore`). Lcore naming is main/worker: `rte_get_main_lcore()`,
  `RTE_LCORE_FOREACH_WORKER`.
- The `enable_stdatomic` build option (default `false`; `RTE_ENABLE_STDATOMIC` in
  `rte_build_config.h` says which) changes the installed headers: with it `RTE_ATOMIC(T)` is
  `_Atomic(T)` in C, and C++ does not compile against them with g++ (no C++ branch in
  `rte_stdatomic.h` in 25.11.4). Measured on a separate 25.11.4 build; the table is in
  datapath-code.md, "What `RTE_ATOMIC(T)` is".
- Compiled by clang, code that calls the inline ring functions needs `-fno-strict-aliasing`: on
  x86-64 25.11's `unaligned_uint64_t` is a plain `uint64_t`, and clang 18 read a dequeued slot back
  as its earlier value without the flag (datapath-code.md, "Cross-core communication: rte_ring").
  GCC 14 and the 26.11.0 headers did not show it in the same tests.

## Mempool cache rules

From `rte_mempool.c` of v25.11:

- `rte_mempool_create_empty()` fails with `EINVAL` when `cache_size > RTE_MEMPOOL_CACHE_MAX_SIZE`
  (512) or when `cache_size * 3 / 2 > n` (the flush threshold, `CALC_CACHE_FLUSHTHRESH`).
- An lcore cache keeps objects until it holds `cache_size * 3 / 2` of them, then flushes to the ring.
  Size a pool with every cache counted at that threshold, not at `cache_size`: `dpdk_budget.py
  mempool --dpdk 25.11` does. Three lcores with `cache_size` 256 can hold 1152 objects, not 768.
- `n % cache_size == 0` is advised, so no objects stay stranded in the pool. A request larger than
  the cache bypasses it.

## Removed by 25.11

- KNI (23.11): use virtio-user or the tap PMD.
- The per-queue fields of `struct rte_eth_stats` (`q_ipackets`, `q_opackets`, `q_ibytes`,
  `q_obytes`, `q_errors`), in 25.11: read per-queue counters from xstats (`rx_qN_packets`). In 25.11
  per-queue xstats cover only the first 16 queues (the `RTE_ETHDEV_QUEUE_STAT_CNTRS` build option,
  not a macro an application can read).
- The `enable_kmods` build option (25.11).

## Deprecated in 25.11

Each of these still builds on 25.11 and fails on 26.11 (compatibility-matrix.md has the replacements):

- `rte_atomicNN_*` and the `rte_atomicNN_t` types; `rte_smp_mb()`, `rte_smp_rmb()`,
  `rte_smp_wmb()`.
- `rte_eth_dev_set_rx_queue_stats_mapping()`, `rte_eth_dev_set_tx_queue_stats_mapping()`.
- `__rte_packed`. Its 25.11 definition for GCC and Clang is wrapped in parentheses, so
  `} __rte_packed;` is already a syntax error on 25.11: write
  `struct __rte_packed_begin name { ... } __rte_packed_end;`.
- The legacy pipeline API (`rte_pipeline_*`, `rte_table_*`, `rte_port_*`).
- The `version`, `ds`, `ecn` and `flow_label` bitfields of `struct rte_ipv6_hdr`. They read the
  wrong bits on little-endian hosts, so code that uses them is wrong on 25.11 already: use `vtc_flow`
  with the `RTE_IPV6_HDR_*_MASK` / `_SHIFT` macros.

Deprecated and still present in 26.11: the EAL options `-c` / `-s`, the VXLAN-GPE flow item.

## Available in 25.11, worth using

- Lcore variables `RTE_LCORE_VAR_*` (24.11, experimental) for per-lcore state.
- `RTE_CACHE_GUARD` against prefetcher-induced false sharing; `struct __rte_cache_aligned name`
  (the trailing `} __rte_cache_aligned;` of older code still compiles with GCC and Clang).
- The mbuf history debug field (`RTE_MBUF_HISTORY_DEBUG`, new in 25.11) records lifecycle states per
  mbuf.
- RCU in the FIB6 library (new in 25.11), besides `rte_hash` and `rte_lpm`.
- `rte_pmu_read()` for in-process PMU counters; `rte_seqlock_t` for a consistent multi-field
  snapshot.
- `rte_soring` (staged ordered ring) without the peek API, which arrived in 26.07.
- The SSE vector paths of i40e, iavf and ice are still there (26.03 removed them).
