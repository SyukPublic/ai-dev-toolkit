# DPDK 26.11 LTS: what changed since 25.11

26.11 is the second branch the skill supports. This file lists what changed between 25.11 and 26.11
that touches dataplane code, by the release that changed it (26.03, 26.07, 26.11).
compatibility-matrix.md has the same facts side by side; migration-25.11-to-26.11.md turns them into
steps. Checked on 2026-12-18 against the 26.11.0 headers, the 26.03 / 26.07 / 26.11 release notes and
the 26.11 deprecation notice.

## Status

- Long-term-support branch, released 26 November 2026. The roadmap does not list its end of
  maintenance yet; the stable-release policy maintains each X.11 branch for three years, so about
  December 2029.
- In code, `RTE_VERSION >= RTE_VERSION_NUM(26, 11, 0, 0)` from `rte_version.h`.

## 26.03

- The SSE vector paths of the i40e, iavf and ice drivers were removed. AVX2 and AVX-512 paths
  remain, with the scalar path as fallback: on a CPU without AVX2 these drivers run scalar.
- Names given to `rte_lpm`, `rte_hash`, `rte_efd` and similar objects are length-checked: creation
  fails instead of silently truncating a long name.
- `rte_hash_add_key_data()` defers freeing the old data through RCU when a `free_key_data_func` is
  set.
- No ABI change that breaks compatibility with 25.11.

## 26.07

- **Mempool cache algorithm.** The effective size of an lcore cache is now the requested
  `cache_size` (it used to fill to 1.5 times that), and the flush/refill algorithm changed to reduce
  misses. Applications where each lcore only puts to a pool or only gets from it (RX and TX on
  separate lcores, pipeline stages) should double their configured cache size, or their miss rate
  doubles. Re-measure a tuned pool after the upgrade.
- Peek API for the staged ordered ring, `rte_soring`.
- **`net_pcap`**: nanosecond timestamps, now an offload to request; `eof` and `snaplen` options; VLAN
  insertion and stripping. Not in the release notes: a frame larger than one mbuf is dropped and counted
  in `ierrors` unless RX scatter is enabled (commit `f28abe77f516`; measured on 26.11.0;
  ../virtual-devices.md).

## 26.11

Removed (code that uses them no longer builds):

- `rte_atomicNN_*` functions and `rte_atomicNN_t` types: use `rte_atomic_*_explicit` or C11.
- `rte_smp_mb()`, `rte_smp_rmb()`, `rte_smp_wmb()`: `rte_atomic_thread_fence()` with seq_cst /
  acquire / release, or a release store and an acquire load; `rte_io_wmb()` / `rte_io_rmb()` when
  ordering against a device.
- Queue stats mapping (`rte_eth_dev_set_rx_queue_stats_mapping()`,
  `rte_eth_dev_set_tx_queue_stats_mapping()`) and the `RTE_ETHDEV_QUEUE_STAT_CNTRS` build-time limit:
  per-queue xstats are now reported for every queue, not only the first 16. The `rx_qN_errors` xstat is gone;
  drops still count in `ierrors`.
- `__rte_packed` (already unusable with GCC and Clang on 25.11): use `__rte_packed_begin` /
  `__rte_packed_end`. **A leftover `} __rte_packed;` still compiles on 26.11:** with the macro
  gone the line declares a variable named `__rte_packed`, and the struct silently stops being
  packed (5 bytes become 8 in the skill's test). Pin wire-format sizes with `static_assert`.
- The `version`, `ds`, `ecn`, `flow_label` bitfields of `struct rte_ipv6_hdr`: use `vtc_flow`.
- The `flushthresh` field (and the `unused` field) of `struct rte_mempool_cache`; its `objs` array
  became variable size.
- The legacy pipeline API (`rte_pipeline_*`, `rte_table_*`, `rte_table_action_*`, `rte_port_*`,
  `rte_port_in_action_*`), `dpdk-test-pipeline` and the `ip_pipeline` example. The SWX API remains.
- The asynchronous vhost data path (`rte_vhost_async_*`, `RTE_VHOST_USER_ASYNC_COPY`).
- `rte_metrics_telemetry.h` and its `rte_metrics_tel_*` helpers; `rte_fast_rand()` (use
  `rte_rand()`).

Changed:

- **Mempool:** `cache_size` may be anything up to `n`; `RTE_MEMPOOL_CACHE_MAX_SIZE` no longer limits
  it and is kept only because code passes it as the cache size. `struct rte_mempool` gained
  `sizeof_cache_per_lcore`.
- **`unaligned_uint16_t`, `unaligned_uint32_t`, `unaligned_uint64_t`** have alignment 1 on every
  architecture. The compiler may emit narrower loads and stores, and a struct with such members can
  change size and offsets: pin wire-format structs with `static_assert` on `sizeof` and `offsetof`.
- **`RTE_PTR_ADD`, `RTE_PTR_SUB`, `RTE_PTR_ALIGN*`** keep const/volatile; ADD and SUB reject
  integer arguments, and the ALIGN macros on integers are deprecated: use `RTE_ALIGN`,
  `RTE_ALIGN_CEIL`, `RTE_ALIGN_FLOOR`.
- **`rte_eth_dev_get_name_by_port()`** takes a third argument, the buffer size.
- **The `rte_vfio_*` API** is internal to EAL and drivers.
- `rte_intr_instance_alloc()` initialises file descriptors to -1; ethdev validates multi-queue modes
  more strictly; a set of ethdev and rte_flow functions left experimental (among them
  `rte_eth_recycle_mbufs()`, `rte_eth_tx_queue_count()`).

New: `rte_cpu_socket_id()` (experimental), `RTE_DIV_ROUND_UP`, the lock-free "pile stack" mempool
driver (bulk LIFO only).

## Build notes

- GCC 14 at `-O0` reports a `-Wstringop-overread` warning inside `rte_ring_elem_pvt.h` when a
  single-object enqueue (`rte_ring_sp_enqueue()` and friends) is inlined, in C and C++. It is a
  false positive: it does not appear at `-O2`, with Clang 18, or with the 25.11 headers (measured
  2026-12-18). A debug build with `-Werror` needs `-Wno-error=stringop-overread` for those files.
- `rte_stdatomic.h` has a C++ branch: with `enable_stdatomic=true`, `RTE_ATOMIC(T)` stays `T` with
  `__atomic` builtins in C++ ("C++ cannot use the C11 _Atomic member layout that DPDK public headers
  rely on"), while C gets `_Atomic(T)`. Read in the 26.11.0 headers; no such build was made here.
- `rte_ring_create_elem()` is declared outside `extern "C"`, as in 25.11.4: a C++ call does not
  link. `rte_ring_create()` (pointer-sized elements) does (datapath-code.md).

## Still deprecated in 26.11

The EAL options `-c` / `-s`, HPET support, the VXLAN-GPE flow item, the PF and VF flow actions and
several legacy flow actions now covered by `MODIFY_FIELD`. None has a removal release announced.
