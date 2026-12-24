# DPDK 25.11 and 26.11: compatibility matrix

Read this first for any question that depends on the DPDK version, and before writing code that has
to build on both branches. The skill supports two LTS branches: **25.11 is the baseline**, 26.11 is
supported. Which one a task targets is settled by the priority order in SKILL.md ("Target DPDK
version"), not by this file.

Verified on 2026-12-18 against the installed headers of 25.11.4 and 26.11.0, their release notes and
deprecation notices, and `lib/mempool/rte_mempool.c` of v25.11; the `enable_stdatomic` row and the
ring note on 2026-12-23, against a separate 25.11.4 build with that option and with gcc 14 and
clang 18; the `net_pcap` rows on 2026-12-24, by running both releases. `scripts/dpdk_versions.py show`
prints the same data, and `scripts/dpdk_static_scan.py --dpdk <branch>` applies it to code. Details
per branch are in dpdk-25.11-lts.md and dpdk-26.11-lts.md; the porting steps in
migration-25.11-to-26.11.md.

Status words: **ok** available; **deprecated** available, announced for removal; **removed** gone;
**absent** not added yet; **internal** exists for EAL and drivers only; **changed** available with a
different signature, layout or behaviour; **experimental** behind `__rte_experimental`; **broken** defined, but no longer compiles where it
is meant to be used.

## The branches

| | 25.11 LTS | 26.11 LTS |
| --- | --- | --- |
| Released | November 2025 | 26 November 2026 |
| Maintained until | December 2028 | about December 2029 (three-year LTS policy; no date published yet) |
| Role in this skill | baseline | supported |

## What differs

| Area | Symbol or behaviour | 25.11 | 26.11 | Use instead |
| --- | --- | --- | --- | --- |
| Atomics | `rte_atomicNN_*` functions, `rte_atomic64_t` and the other `rte_atomicNN_t` types | deprecated | removed | C11: `<stdatomic.h>`, or `RTE_ATOMIC(type)` with `rte_atomic_*_explicit` |
| Barriers | `rte_smp_mb`, `rte_smp_rmb`, `rte_smp_wmb` | deprecated | removed | `rte_atomic_thread_fence()` (seq_cst / acquire / release), or a release store and an acquire load; `rte_io_wmb()` / `rte_io_rmb()` against a device |
| Atomics | `RTE_ATOMIC(T)` in C++ when DPDK is built with `enable_stdatomic=true` (`RTE_ENABLE_STDATOMIC` in `rte_build_config.h`) | broken: no C++ branch; g++ does not compile `rte_stdatomic.h`, clang++ in C++20 takes `_Atomic(T)` and then rejects a later `<atomic>` (measured on a separate build) | changed: a C++ branch where `RTE_ATOMIC(T)` is `T` with `__atomic` builtins (headers read, not built) | `std::atomic` for your own C++ fields; the default build (`enable_stdatomic=false`) gives `T` in C and C++ on both |
| Mempool | cache size limit `RTE_MEMPOOL_CACHE_MAX_SIZE` | EINVAL above 512, and when `cache_size * 3 / 2 > n` | changed: any `cache_size <= n`; the macro stays for compatibility only | size the cache by the workload; recompute the pool with `dpdk_budget.py mempool --dpdk 26.11` |
| Mempool | how full an lcore cache gets | up to its flush threshold, `cache_size * 3 / 2` | at most `cache_size` (26.07); an lcore that only puts or only gets should double its cache | count caches at 1.5x on 25.11 |
| Mempool | `flushthresh` field of `struct rte_mempool_cache` | ok | removed (and `objs` became variable size) | never read cache internals |
| Ethdev | `q_ipackets`, `q_opackets`, `q_ibytes`, `q_obytes`, `q_errors` in `struct rte_eth_stats` | removed | removed | per-queue xstats (`rx_qN_packets`, `tx_qN_packets`) |
| Ethdev | `rte_eth_dev_set_rx_queue_stats_mapping`, `rte_eth_dev_set_tx_queue_stats_mapping` | deprecated | removed | delete the mapping calls; read xstats by name |
| Ethdev | per-queue xstats and the `RTE_ETHDEV_QUEUE_STAT_CNTRS` build option (16 by default; not a macro applications can use) | only the first 16 queues report per-queue xstats | removed: every queue reports | dashboards for more than 16 queues work only on 26.11 |
| Ethdev | per-queue xstat `rx_qN_errors` | ok | removed | `ierrors` (port level) |
| Ethdev | `rte_eth_dev_get_name_by_port` | `(port_id, name)` | changed: `(port_id, name, size)` | `#if RTE_VERSION >= RTE_VERSION_NUM(26, 11, 0, 0)` around the call |
| PMDs | SSE vector paths of i40e, iavf, ice | ok | removed (26.03): AVX2, AVX-512 or scalar | check the CPU has AVX2, or expect the scalar path |
| PMDs | `net_pcap`: a frame larger than one mbuf | ok: split into segments; `RTE_ETH_RX_OFFLOAD_SCATTER` is not offered, and requesting it fails the configuration | changed (26.07, commit `f28abe77f516`, in no release note): dropped and counted in `ierrors` unless `RTE_ETH_RX_OFFLOAD_SCATTER` is enabled; without it an MTU above the data room fails the RX queue setup | request the offload where `rx_offload_capa` has it (virtual-devices.md) |
| PMDs | `net_pcap`: RX timestamp in the mbuf | ok: on every frame, in microseconds | changed: only with `RTE_ETH_RX_OFFLOAD_TIMESTAMP`, in nanoseconds (26.07) | enable the offload where it is offered, and convert the unit |
| PMDs | `net_pcap` options `eof=1` (link down at the end of the file), `snaplen=` | absent | ok (26.07) | end a test by the number of frames on both |
| EAL | `__rte_packed` | broken: deprecated, and its GCC/Clang definition no longer compiles in a struct declaration | removed, and worse: a leftover `} __rte_packed;` compiles as a variable declaration and the struct is no longer packed | `struct __rte_packed_begin name { ... } __rte_packed_end;` on both; `static_assert` the size of wire structs |
| EAL | `unaligned_uint16_t`, `unaligned_uint32_t`, `unaligned_uint64_t` | ok: natural alignment on x86, a plain `uint64_t` there, which the inline ring copy writes through (with clang, build ring code with `-fno-strict-aliasing`: datapath-code.md) | changed: alignment 1 everywhere | a struct with such members can change size and offsets: `static_assert` them |
| EAL | `RTE_PTR_ALIGN`, `RTE_PTR_ADD`, `RTE_PTR_SUB` | ok, integers accepted | changed: keep const/volatile; ADD/SUB reject integers, ALIGN on integers deprecated | `RTE_ALIGN`, `RTE_ALIGN_CEIL`, `RTE_ALIGN_FLOOR` for integers |
| EAL | `rte_vfio_*` | ok | internal | bind to vfio-pci and let EAL handle VFIO |
| EAL | `rte_cpu_socket_id` | absent | experimental | for an lcore, `rte_lcore_to_socket_id()` on both |
| EAL | `RTE_DIV_ROUND_UP` | absent | ok | `(a + b - 1) / b` on both |
| EAL | options `-c <coremask>`, `-s <service-coremask>` | deprecated | deprecated | `-l` / `--lcores`, `-S` |
| EAL | lcore variables `RTE_LCORE_VAR_*` | experimental | experimental | allowed with `ALLOW_EXPERIMENTAL_API` on both |
| Net | `rte_ipv6_hdr` bitfields `version`, `ds`, `ecn`, `flow_label` | deprecated: they read the wrong bits on little-endian hosts | removed | `vtc_flow` with `RTE_IPV6_HDR_*_MASK` / `_SHIFT`, on 25.11 too |
| Flow | `RTE_FLOW_ITEM_TYPE_VXLAN_GPE`, `rte_flow_item_vxlan_gpe` | deprecated | deprecated | `RTE_FLOW_ITEM_TYPE_VXLAN` |
| Pipeline | legacy `rte_pipeline_*`, `rte_table_*`, `rte_port_*` | deprecated | removed | the SWX API (`rte_swx_pipeline_*`) |
| Vhost | async data path `rte_vhost_async_*`, `RTE_VHOST_USER_ASYNC_COPY` | ok | removed | the synchronous vhost path |
| Metrics | `rte_metrics_tel_*` (`rte_metrics_telemetry.h`) | ok | removed | the telemetry library |
| Sched | `rte_fast_rand` | ok | removed | `rte_rand()` |
| Ring | `rte_soring` peek API | absent | ok (26.07) | the plain `rte_soring` calls on both |

## Names that exist in neither branch

The scanner reports these as errors on both targets: they appear in old code, in other projects and
in answers written from memory.

| Wrong or old name | Correct name |
| --- | --- |
| `RTE_RING_F_EXACT_SZ` (no `RTE_RING_F_*` macro exists) | `RING_F_EXACT_SZ`; the other ring flags are `RING_F_SP_ENQ`, `RING_F_SC_DEQ`, `RING_F_MP_RTS_ENQ`, ... |
| `RTE_MBUF_INDIRECT(m)` | `RTE_MBUF_CLONED(m)` for an indirect mbuf, `RTE_MBUF_HAS_EXTBUF(m)` for an external buffer, `RTE_MBUF_DIRECT(m)` for neither |
| `rte_kni` (KNI, removed in 23.11) | virtio-user or the tap PMD |
| `rte_get_master_lcore`, `RTE_LCORE_FOREACH_SLAVE`, `SKIP_MASTER` | `rte_get_main_lcore`, `RTE_LCORE_FOREACH_WORKER`, `SKIP_MAIN` |
| `PKT_RX_`, `PKT_TX_`, `DEV_TX_OFFLOAD_`, `ETH_RSS_` (pre-21.11) | `RTE_MBUF_F_RX_*`, `RTE_MBUF_F_TX_*`, `RTE_ETH_TX_OFFLOAD_*`, `RTE_ETH_RSS_*` |

## The same in both

Everything the other references describe and this table does not list behaves the same way in both
branches. Checked explicitly because answers often get them wrong: `RING_F_EXACT_SZ` and
`rte_ring_get_capacity()`; `rte_eth_tx_prepare()`, `rte_pktmbuf_read()`, `rte_vlan_insert()` and
`rte_eth_tx_done_cleanup()` semantics; `RTE_MBUF_PRIV_ALIGN` (8); `RTE_CACHE_GUARD` and the
`struct __rte_cache_aligned name` form; `rte_rcu_qsbr_*` and `rte_rcu_qsbr_dq_*`; `rte_seqlock_t`;
`rte_softrss()` and `rte_hash_lookup_with_hash()`; `rte_pmu_read()`; the PMD power management API;
the `RTE_MBUF_HISTORY_DEBUG` field (added in 25.11); on virtual devices, testpmd's flush of a capture
file, the queue maximum of `net_pcap` and the byte counters `net_ring` does not fill (virtual-devices.md).

## Code that builds on both

Prefer the form both branches accept: C11 atomics and fences, `__rte_packed_begin` /
`__rte_packed_end` (the only packing macro that compiles on either), `vtc_flow` for the IPv6 header, xstats read by name, `rte_rand()`. Guard with
`RTE_VERSION` only where no common form exists, today `rte_eth_dev_get_name_by_port()`:

```c port_name
#include <rte_ethdev.h>
#include <rte_version.h>

#if RTE_VERSION >= RTE_VERSION_NUM(26, 11, 0, 0)
#define PORT_NAME(port, buf) rte_eth_dev_get_name_by_port((port), (buf), sizeof(buf))
#else
#define PORT_NAME(port, buf) rte_eth_dev_get_name_by_port((port), (buf))
#endif
```

Then build and test against both: a project that says it supports both branches has to prove it on
both, in CI, not on the one installed on a developer's machine.
