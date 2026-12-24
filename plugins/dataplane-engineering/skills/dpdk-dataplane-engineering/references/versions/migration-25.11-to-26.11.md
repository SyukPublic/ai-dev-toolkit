# Porting from DPDK 25.11 to 26.11

Use this when a project moves to 26.11, or has to build on both branches. The facts behind each step
are in compatibility-matrix.md and dpdk-26.11-lts.md.

## 0. Settle the target first

A move to 26.11 changes the decision record (or specification), the version pinned by the build
system and the installed DPDK together. Until all three say the same, `dpdk_versions.py detect`
reports a CONFLICT and the skill stops: that is the point, a half-moved project builds against one
branch and is reviewed against another. "Build on both" is a decision too, and it is recorded.

## 1. Find what breaks

```sh
python3 scripts/dpdk_static_scan.py --dpdk 26.11 src/
```

Every `removed-api` and `api-signature` error is a line that does not build on 26.11. Then compile
against 26.11 headers: the scanner finds names, the compiler finds everything else.

## 2. Replace what was removed

| Find | Replace with |
| --- | --- |
| `rte_atomic64_t c; rte_atomic64_inc(&c);` | `RTE_ATOMIC(uint64_t) c; rte_atomic_fetch_add_explicit(&c, 1, rte_memory_order_relaxed);` (or a single-writer relaxed load + store, datapath-code.md) |
| `rte_atomic32_cmpset(&v, old, new)` | `rte_atomic_compare_exchange_strong_explicit(&v, &old, new, rte_memory_order_acq_rel, rte_memory_order_acquire)` |
| `data = x; rte_smp_wmb(); flag = 1;` | `data = x; rte_atomic_store_explicit(&flag, 1, rte_memory_order_release);` |
| `if (flag) { rte_smp_rmb(); use(data); }` | `if (rte_atomic_load_explicit(&flag, rte_memory_order_acquire)) use(data);` |
| `rte_smp_mb()` | `rte_atomic_thread_fence(rte_memory_order_seq_cst)` |
| barrier before a doorbell or device register | `rte_io_wmb()` / `rte_io_rmb()` |
| `struct hdr { ... } __rte_packed;` (a syntax error on 25.11; on 26.11 it compiles as a variable named `__rte_packed` and the struct is not packed) | `struct __rte_packed_begin hdr { ... } __rte_packed_end;` |
| `rte_eth_dev_set_rx_queue_stats_mapping(...)` | delete it: 26.11 reports per-queue xstats for every queue |
| xstat `rx_qN_errors` | port-level `ierrors` |
| `ip6->flow_label`, `ip6->ecn`, `ip6->ds`, `ip6->version` | `uint32_t v = rte_be_to_cpu_32(ip6->vtc_flow);` then `v & RTE_IPV6_HDR_FL_MASK`, `(v & RTE_IPV6_HDR_TC_MASK) >> RTE_IPV6_HDR_TC_SHIFT`, `v & RTE_IPV6_HDR_DSCP_MASK`, `v & RTE_IPV6_HDR_ECN_MASK`, `v >> 28` for the version. Do this on 25.11 too: the bitfields read the wrong bits on little-endian |
| `cache->flushthresh` | nothing: do not read mempool cache internals |
| `rte_eth_dev_get_name_by_port(port, name)` | `rte_eth_dev_get_name_by_port(port, name, sizeof(name))` |
| `rte_fast_rand()` | `rte_rand()` |
| `rte_vfio_*` | remove: bind the device to vfio-pci and let EAL handle VFIO |
| `rte_vhost_async_*` | the synchronous vhost enqueue/dequeue path |
| `rte_pipeline_*`, `rte_table_*`, `rte_port_*` | the SWX pipeline API: a rewrite, plan it as its own task |

## 3. Re-check what changed behaviour

- **Mempool.** Re-size every pool with `dpdk_budget.py mempool --dpdk 26.11`. Caches no longer fill
  to 1.5x, so the same pool has more headroom, but an lcore that only puts or only gets (an RX-only
  stage, a TX stage, a pipeline consumer) should double its `cache_size`. A cache above 512 is now
  legal. Measure `rx_nombuf` and the cycles per packet before and after on the same traffic.
- **Struct layout.** Any struct with `unaligned_uintNN_t` members, packed or not, may change size and
  offsets. Add `static_assert(sizeof(...))` and `offsetof` checks for wire-format and shared-memory
  structs, and run them on both branches.
- **Vector paths.** On i40e, iavf and ice, a CPU without AVX2 now runs the scalar path. Check which
  path the PMD selected (its log at start-up) before comparing throughput.
- **Monitoring.** Per-queue xstats now exist for every queue, and `rx_qN_errors` is gone: dashboards
  and alerts keyed by xstat names need updating.
- **Captures replayed through `net_pcap`.** A frame that does not fit into one mbuf is dropped and counted
  in `ierrors`, where 25.11 split it without being asked; nothing is logged. Request
  `RTE_ETH_RX_OFFLOAD_SCATTER` where `rx_offload_capa` has it (25.11 does not offer it and refuses it), and
  let the test compare the number of frames. RX timestamps need their offload too, and are in nanoseconds.
  Code that builds on both: `vdev_configure()` in virtual-devices.md.
- **Object names.** LPM, hash and similar names that are too long now fail creation instead of being
  truncated.

## 4. Building on both branches

Keep one source tree. Use the form both branches accept wherever one exists (C11 atomics and fences,
`__rte_packed_begin` / `__rte_packed_end`, `vtc_flow`, xstats by name, `rte_rand()`), and guard with
`RTE_VERSION >= RTE_VERSION_NUM(26, 11, 0, 0)` only where none does (compatibility-matrix.md, "Code
that builds on both"). CI builds and tests against both installs; the scanner runs once per target:

```sh
python3 scripts/dpdk_static_scan.py --dpdk 25.11 src/
python3 scripts/dpdk_static_scan.py --dpdk 26.11 src/
```

## 5. Verify

- Both builds are warning-free with the project's flags; the scanner has no errors for either target.
- The functional tests pass on both; a test that needs hardware runs on vdevs (`net_ring`,
  `net_null`, `net_pcap`) where it can. An unchanged test can lose frames on 26.11 and still exit 0
  (section 3, captures).
- Performance is compared before and after on the same traffic, cores and queues: the mempool cache
  change alone can move cycles per packet.
