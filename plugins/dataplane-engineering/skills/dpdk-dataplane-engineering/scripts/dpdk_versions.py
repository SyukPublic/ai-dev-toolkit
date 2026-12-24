#!/usr/bin/env python3
"""Target DPDK version and per-version facts for the dpdk-dataplane-engineering skill.

The skill supports two LTS branches: 25.11 (the baseline) and 26.11. This module is the one
machine-readable record of how they differ: dpdk_static_scan.py and dpdk_budget.py import it, and
references/versions/compatibility-matrix.md is the human view of the same data (--self-test checks
that every symbol listed here appears there).

    python3 dpdk_versions.py detect [--target X.Y] [--project DIR] [--exclude PATH ...]
                                    [--env-prefix DIR | --no-env]
    python3 dpdk_versions.py show [--dpdk X.Y]
    python3 dpdk_versions.py --self-test

detect applies the skill's order of sources for the target version:
  1  a version the user named explicitly (--target)
  2  accepted decision records (ADR, SDR) and the specification
  3  the version pinned by the build system (meson, CMake, wraps, submodules, packaging, containers)
  4  the headers and libraries of the target environment (pkg-config, rte_build_config.h)
  5  the baseline, 25.11 LTS
The first source that names one version sets the target. Every other source among 1-4 has to agree
with it: the same LTS branch (25.11.4 agrees with 25.11), or a range that contains it (>=25.11 agrees
with 26.11). Any disagreement is a CONFLICT, and a version outside 25.11.x and 26.11.x is UNSUPPORTED.
In both cases the skill reports the evidence and stops before any change.

Source 2 comes from a text search, and the script cannot tell an accepted record from a proposed or a
superseded one. Read every record it lists; drop one that is not accepted with --exclude and run again.

Exit codes: 0 resolved, 3 conflict or unsupported (stop), 2 usage error or self-test failure.
Standard library only; nothing is written.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent
MATRIX = HERE.parent / "references" / "versions" / "compatibility-matrix.md"

BASELINE = "25.11"


@dataclass(frozen=True)
class Branch:
    name: str
    released: str
    maintained_until: str


BRANCHES: dict[str, Branch] = {
    "25.11": Branch("25.11", "November 2025", "December 2028"),
    "26.11": Branch("26.11", "26 November 2026",
                    "about December 2029 (three-year LTS policy; no date published yet)"),
}
SUPPORTED = tuple(BRANCHES)  # oldest first


@dataclass(frozen=True)
class MempoolRules:
    cache_max: int | None  # upper bound on cache_size, or None when only n limits it
    fill_num: int          # an lcore cache holds at most cache_size * fill_num // fill_den objects
    fill_den: int
    einval: str            # the condition rte_mempool_create_empty() rejects, as the source has it
    note: str

    def max_fill(self, cache: int) -> int:
        return cache * self.fill_num // self.fill_den


MEMPOOL: dict[str, MempoolRules] = {
    "25.11": MempoolRules(
        512, 3, 2,
        "cache_size > RTE_MEMPOOL_CACHE_MAX_SIZE (512) or cache_size * 3 / 2 > n",
        "an lcore cache fills up to its flush threshold, cache_size * 3 / 2, before it spills to the "
        "ring; n % cache_size == 0 is advised so no objects stay stranded in the pool"),
    "26.11": MempoolRules(
        None, 1, 1,
        "cache_size > n",
        "since 26.07 an lcore cache holds at most cache_size, and lcores that only put or only get "
        "(RX-only, TX-only stages) should double their cache_size; since 26.11 "
        "RTE_MEMPOOL_CACHE_MAX_SIZE no longer limits it"),
}

# Status of an API in a branch:
#   ok          available
#   deprecated  available, announced for removal
#   removed     gone (it existed in an earlier release)
#   absent      not there yet (added in a later branch)
#   internal    exists, but not for applications
#   changed     available with a different signature, layout or behaviour
#   experimental  available behind __rte_experimental
#   broken      defined, but no longer compiles where it is meant to be used
UNAVAILABLE = {"removed", "absent", "internal", "broken"}


@dataclass(frozen=True)
class ApiChange:
    key: str
    symbols: tuple[str, ...]   # names compatibility-matrix.md must mention
    status: dict[str, str]     # branch -> status
    note: str                  # what changed and what to use instead
    pattern: str | None = None  # regex dpdk_static_scan.py looks for; None: documentation only
    arity: dict[str, int] = field(default_factory=dict)  # argument count per branch, for calls


API_CHANGES: tuple[ApiChange, ...] = (
    ApiChange("kni", ("rte_kni",), {"25.11": "removed", "26.11": "removed"},
              "KNI was removed in 23.11; use virtio-user or the tap PMD",
              r"\brte_kni\w*"),
    ApiChange("eth-stats-queue-fields", ("q_ipackets", "q_opackets", "q_ibytes", "q_obytes", "q_errors"),
              {"25.11": "removed", "26.11": "removed"},
              "the per-queue fields of struct rte_eth_stats were removed in 25.11; read per-queue "
              "counters through xstats (rx_qN_packets, tx_qN_packets)",
              r"(?:\.|->)\s*q_(?:ipackets|opackets|ibytes|obytes|errors)\b"),
    ApiChange("queue-stats-mapping",
              ("rte_eth_dev_set_rx_queue_stats_mapping", "rte_eth_dev_set_tx_queue_stats_mapping",
               "RTE_ETHDEV_QUEUE_STAT_CNTRS"),
              {"25.11": "deprecated", "26.11": "removed"},
              "the queue stats mapping functions were removed in 26.11, with the RTE_ETHDEV_QUEUE_STAT_CNTRS "
              "build option (16 by default) that limited per-queue xstats to the first queues; 26.11 "
              "reports them for every queue, nothing needs mapping",
              r"\brte_eth_dev_set_(?:rx|tx)_queue_stats_mapping\b"),
    ApiChange("rx-qn-errors-xstat", ("rx_qN_errors",), {"25.11": "ok", "26.11": "removed"},
              "the rx_qN_errors xstat was removed in 26.11; drops still count in ierrors"),
    ApiChange("legacy-atomics", ("rte_atomicNN_", "rte_atomic64_t"),
              {"25.11": "deprecated", "26.11": "removed"},
              "the rte_atomicNN_* types and functions were removed in 26.11; use C11 atomics "
              "(<stdatomic.h>, or RTE_ATOMIC() with rte_atomic_*_explicit)",
              r"\brte_atomic(?:16|32|64)_\w+"),
    ApiChange("stdatomic-cxx", ("RTE_ENABLE_STDATOMIC",), {"25.11": "broken", "26.11": "changed"},
              "with DPDK built with enable_stdatomic=true (RTE_ENABLE_STDATOMIC), 25.11.x has no C++ branch "
              "in rte_stdatomic.h: g++ does not compile it, clang++ in C++20 takes _Atomic(T) and then rejects "
              "a later <atomic> (measured); 26.11 adds a C++ branch where RTE_ATOMIC(T) is T (headers read). "
              "The default build gives T in C and C++ on both; use std::atomic for your own C++ fields"),
    ApiChange("smp-barriers", ("rte_smp_mb", "rte_smp_rmb", "rte_smp_wmb"),
              {"25.11": "deprecated", "26.11": "removed"},
              "rte_smp_mb/rmb/wmb were removed in 26.11; use rte_atomic_thread_fence() with seq_cst / "
              "acquire / release, or a release store and an acquire load; against a device, "
              "rte_io_wmb() / rte_io_rmb()",
              r"\brte_smp_(?:mb|rmb|wmb)\b"),
    ApiChange("rte-packed", ("__rte_packed",), {"25.11": "broken", "26.11": "removed"},
              "__rte_packed is deprecated in 25.11, where its GCC/Clang definition no longer compiles in a "
              "struct declaration, and removed in 26.11, where a leftover '} __rte_packed;' compiles as a "
              "variable declaration and the struct silently stops being packed; write "
              "struct __rte_packed_begin name { ... } __rte_packed_end;",
              r"\b__rte_packed\b"),
    ApiChange("ipv6-hdr-bitfields", ("rte_ipv6_hdr", "flow_label", "vtc_flow"),
              {"25.11": "deprecated", "26.11": "removed"},
              "the version/ds/ecn/flow_label bitfields of struct rte_ipv6_hdr read the wrong bits on "
              "little-endian hosts and were removed in 26.11; use vtc_flow with RTE_IPV6_HDR_*_MASK "
              "and RTE_IPV6_HDR_*_SHIFT",
              r"(?:\.|->)\s*flow_label\b"),
    ApiChange("legacy-pipeline", ("rte_pipeline_", "rte_table_", "rte_port_"),
              {"25.11": "deprecated", "26.11": "removed"},
              "the legacy pipeline API (rte_pipeline_*, rte_table_*, rte_port_*) was removed in 26.11; "
              "the SWX API (rte_swx_pipeline_*) remains",
              r"\brte_(?:pipeline|table|port)_\w+"),
    ApiChange("vfio-api", ("rte_vfio_",), {"25.11": "ok", "26.11": "internal"},
              "the rte_vfio_* API is internal to EAL and drivers since 26.11; bind the device to "
              "vfio-pci and let EAL handle VFIO",
              r"\brte_vfio_\w+"),
    ApiChange("vhost-async", ("rte_vhost_async_", "RTE_VHOST_USER_ASYNC_COPY"),
              {"25.11": "ok", "26.11": "removed"},
              "the asynchronous (DMA) vhost data path was removed in 26.11",
              r"\brte_vhost_async_\w+|\brte_vhost_submit_enqueue_burst\b|"
              r"\brte_vhost_poll_enqueue_completed\b|\bRTE_VHOST_USER_ASYNC_COPY\b"),
    ApiChange("metrics-telemetry", ("rte_metrics_tel_",), {"25.11": "ok", "26.11": "removed"},
              "rte_metrics_telemetry.h and its rte_metrics_tel_* helpers were removed in 26.11",
              r"\brte_metrics_tel_\w+"),
    ApiChange("fast-rand", ("rte_fast_rand",), {"25.11": "ok", "26.11": "removed"},
              "rte_fast_rand() was removed in 26.11; use rte_rand()",
              r"\brte_fast_rand\b"),
    ApiChange("net-pcap-scatter", ("net_pcap", "RTE_ETH_RX_OFFLOAD_SCATTER"), {"25.11": "ok", "26.11": "changed"},
              "net_pcap splits a frame larger than one mbuf into segments on 25.11 and does not offer the "
              "offload; 26.11 drops the frame (ierrors) unless RTE_ETH_RX_OFFLOAD_SCATTER is enabled"),
    ApiChange("net-pcap-timestamp", ("RTE_ETH_RX_OFFLOAD_TIMESTAMP",), {"25.11": "ok", "26.11": "changed"},
              "net_pcap stamps every mbuf on 25.11 (microseconds); on 26.11 only with the offload "
              "(nanoseconds)"),
    ApiChange("mempool-flushthresh", ("flushthresh",), {"25.11": "ok", "26.11": "removed"},
              "struct rte_mempool_cache lost its flushthresh field in 26.11 (and objs became a "
              "variable-size array); do not read cache internals",
              r"(?:\.|->)\s*flushthresh\b"),
    ApiChange("mempool-cache-size", ("RTE_MEMPOOL_CACHE_MAX_SIZE",), {"25.11": "ok", "26.11": "changed"},
              "25.11 rejects cache_size above RTE_MEMPOOL_CACHE_MAX_SIZE (512); 26.11 accepts any "
              "cache_size up to n and keeps the macro only for compatibility"),
    ApiChange("get-name-by-port", ("rte_eth_dev_get_name_by_port",), {"25.11": "ok", "26.11": "changed"},
              "rte_eth_dev_get_name_by_port() takes (port_id, name) in 25.11 and "
              "(port_id, name, size) in 26.11",
              arity={"25.11": 2, "26.11": 3}),
    ApiChange("unaligned-types", ("unaligned_uint16_t", "unaligned_uint32_t", "unaligned_uint64_t"),
              {"25.11": "ok", "26.11": "changed"},
              "since 26.11 the unaligned_uintNN_t types have alignment 1 on every architecture: a "
              "struct with such members can change size and layout"),
    ApiChange("ptr-align-integers", ("RTE_PTR_ALIGN",), {"25.11": "ok", "26.11": "changed"},
              "since 26.11 the RTE_PTR_* macros keep const/volatile, RTE_PTR_ADD/SUB reject integers, "
              "and RTE_PTR_ALIGN* on integers is deprecated: use RTE_ALIGN, RTE_ALIGN_CEIL, "
              "RTE_ALIGN_FLOOR"),
    ApiChange("sse-paths", ("SSE",), {"25.11": "ok", "26.11": "removed"},
              "26.03 removed the SSE vector paths of i40e, iavf and ice; AVX2, AVX-512 and scalar "
              "remain"),
    ApiChange("cpu-socket-id", ("rte_cpu_socket_id",), {"25.11": "absent", "26.11": "experimental"},
              "rte_cpu_socket_id() is new (experimental) in 26.11",
              r"\brte_cpu_socket_id\b"),
    ApiChange("div-round-up", ("RTE_DIV_ROUND_UP",), {"25.11": "absent", "26.11": "ok"},
              "RTE_DIV_ROUND_UP is new in 26.11",
              r"\bRTE_DIV_ROUND_UP\b"),
    ApiChange("ring-flag-names", ("RTE_RING_F_EXACT_SZ", "RING_F_EXACT_SZ"),
              {"25.11": "absent", "26.11": "absent"},
              "ring flags are spelled RING_F_* (RING_F_EXACT_SZ, RING_F_SP_ENQ, RING_F_SC_DEQ, ...); "
              "there is no RTE_RING_F_* macro",
              r"\bRTE_RING_F_\w+"),
    ApiChange("mbuf-indirect-macro", ("RTE_MBUF_INDIRECT", "RTE_MBUF_CLONED"),
              {"25.11": "removed", "26.11": "removed"},
              "RTE_MBUF_INDIRECT is an old name; test RTE_MBUF_CLONED(m) for an indirect mbuf and "
              "RTE_MBUF_HAS_EXTBUF(m) for an external buffer",
              r"\bRTE_MBUF_INDIRECT\b"),
    ApiChange("master-slave-lcores",
              ("rte_get_master_lcore", "RTE_LCORE_FOREACH_SLAVE"), {"25.11": "removed", "26.11": "removed"},
              "master/slave lcore names were replaced by main/worker (rte_get_main_lcore, "
              "RTE_LCORE_FOREACH_WORKER, SKIP_MAIN)",
              r"\b(?:rte_get_master_lcore|RTE_LCORE_FOREACH_SLAVE|SKIP_MASTER|CALL_MASTER|"
              r"rte_eal_mp_wait_lcore_slave)\b"),
    ApiChange("pre-21.11-macros", ("PKT_RX_", "DEV_TX_OFFLOAD_", "ETH_RSS_"),
              {"25.11": "removed", "26.11": "removed"},
              "pre-21.11 macro names; the current names carry the RTE_ prefix (RTE_MBUF_F_RX_*, "
              "RTE_ETH_TX_OFFLOAD_*, RTE_ETH_RSS_*)",
              r"(?<![A-Za-z0-9_])(?:PKT_RX_|PKT_TX_|DEV_RX_OFFLOAD_|DEV_TX_OFFLOAD_|ETH_RSS_|"
              r"ETH_LINK_SPEED_|ETH_MQ_RX_|ETH_TXQ_FLAGS_)\w+"),
    ApiChange("vxlan-gpe-item", ("RTE_FLOW_ITEM_TYPE_VXLAN_GPE",), {"25.11": "deprecated", "26.11": "deprecated"},
              "the VXLAN-GPE flow item and its structs are deprecated; match with "
              "RTE_FLOW_ITEM_TYPE_VXLAN",
              r"\bRTE_FLOW_ITEM_TYPE_VXLAN_GPE\b|\brte_flow_item_vxlan_gpe\w*"),
    ApiChange("eal-coremask", ("-c <coremask>", "-s <service-coremask>"),
              {"25.11": "deprecated", "26.11": "deprecated"},
              "the EAL options -c and -s are deprecated; use -l / --lcores and -S"),
    ApiChange("lcore-variables", ("RTE_LCORE_VAR_",), {"25.11": "experimental", "26.11": "experimental"},
              "lcore variables (RTE_LCORE_VAR_*) are experimental in both branches"),
)


# --- versions ---------------------------------------------------------------------------

VERSION_RE = re.compile(r"^v?(\d{2})\.(\d{2})(?:\.(\d+))?(?:[-.]?rc\d+)?$")


def parse_version(text: str) -> tuple[int, int, int] | None:
    m = VERSION_RE.match(text.strip())
    if not m:
        return None
    return int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)


def branch_name(v: tuple[int, int, int]) -> str:
    return f"{v[0]}.{v[1]:02d}"


def supported_branch(text: str) -> str:
    """'25.11', '25.11.4', 'v26.11' -> the supported branch; ValueError otherwise."""
    v = parse_version(text)
    if v is None:
        raise ValueError(f"cannot parse DPDK version '{text}' (expected e.g. 25.11 or 25.11.4)")
    name = branch_name(v)
    if name not in BRANCHES:
        raise ValueError(f"DPDK {text} is not supported by this skill (supported: {', '.join(SUPPORTED)})")
    return name


def status_of(change: ApiChange, branch: str) -> str:
    return change.status.get(branch, "ok")


# --- evidence and resolution ------------------------------------------------------------

RANK_NAMES = {1: "explicit target", 2: "decision records / spec", 3: "build system",
              4: "target environment", 5: "baseline"}


@dataclass(frozen=True)
class Constraint:
    op: str  # == >= > <= <
    version: tuple[int, int, int]

    def allows(self, branch: str) -> bool:
        y, m = (int(x) for x in branch.split("."))
        low, high = (y, m, 0), (y, m, 10**6)
        if self.op == "==":
            return (y, m) == self.version[:2]
        if self.op == ">=":
            return high >= self.version
        if self.op == ">":
            return high > self.version
        if self.op == "<=":
            return low <= self.version
        if self.op == "<":
            return low < self.version
        raise ValueError(self.op)

    def __str__(self) -> str:
        v = ".".join(str(x) for x in self.version[:2]) if self.version[2] == 0 else \
            f"{self.version[0]}.{self.version[1]:02d}.{self.version[2]}"
        return v if self.op == "==" else f"{self.op}{v}"


@dataclass(frozen=True)
class Evidence:
    rank: int
    where: str
    text: str
    constraints: tuple[Constraint, ...]

    def exact_branch(self) -> str | None:
        if len(self.constraints) == 1 and self.constraints[0].op == "==":
            return branch_name(self.constraints[0].version)
        return None

    def allows(self, branch: str) -> bool:
        return all(c.allows(branch) for c in self.constraints)

    def describe(self) -> str:
        return " ".join(str(c) for c in self.constraints)


@dataclass
class Resolution:
    target: str
    source: Evidence | None  # None: the baseline
    conflicts: list[str]
    unsupported: list[str]

    @property
    def status(self) -> str:
        if self.conflicts:
            return "CONFLICT"
        if self.unsupported:
            return "UNSUPPORTED"
        return "RESOLVED"


def resolve(evidence: list[Evidence]) -> Resolution:
    ranked = sorted((e for e in evidence if e.rank <= 4), key=lambda e: e.rank)
    source: Evidence | None = None
    target = ""
    for e in ranked:
        b = e.exact_branch()
        if b:
            source, target = e, b
            break
    if source is None:
        # Only ranges, or nothing: the baseline if every range allows it, else the oldest supported
        # branch they all allow, named after the highest-ranked range.
        if all(e.allows(BASELINE) for e in ranked):
            target = BASELINE
        else:
            allowed = [b for b in SUPPORTED if all(e.allows(b) for e in ranked)]
            if allowed:
                target, source = allowed[0], ranked[0]
            else:
                target, source = BASELINE, ranked[0]
    unsupported = []
    for e in ranked:
        b = e.exact_branch()
        if b and b not in BRANCHES:
            unsupported.append(f"[{e.rank}] {e.where}: DPDK {e.describe()} is outside the supported "
                               f"branches ({', '.join(SUPPORTED)})")
    if source is not None and not source.exact_branch() and not any(source.allows(b) for b in SUPPORTED):
        unsupported.append(f"[{source.rank}] {source.where}: no supported branch satisfies {source.describe()}")
    conflicts = []
    for e in ranked:
        if e is source:
            continue
        if not e.allows(target):
            conflicts.append(f"[{e.rank}] {e.where}: {e.describe()} disagrees with the target {target}"
                             + (f" from [{source.rank}] {source.where}" if source else " (baseline)"))
    return Resolution(target, source, conflicts, unsupported)


# --- scanning a project -----------------------------------------------------------------

SKIP_DIRS = {".git", ".hg", ".svn", "node_modules", ".venv", "venv", "__pycache__", ".cache", ".idea",
             ".vscode", "dist", "out", ".tox", ".mypy_cache", ".pytest_cache"}
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_FILES = 50_000
DOC_SUFFIXES = {".md", ".markdown", ".rst", ".txt", ".adoc"}
DECISION_DIRS = {"adr", "adrs", "decisions", "decision-records", "decision_records", "architecture-decisions",
                 "sdr", "sdrs", "spec", "specs", "specification", "specifications", "requirements", ".agent-work"}
DECISION_NAME_RE = re.compile(r"(?i)(?:^|[-_ ])(?:adr|sdr)[-_ ]?\d|^(?:adr|sdr)[-_]|spec|requirement|decision")
DECISION_FILES = {"agents.md", "claude.md"}
VERSION_TOKEN = r"v?(\d{2}\.\d{2}(?:\.\d+)?)"
DOC_RE = re.compile(r"\bDPDK\b[^\n\d]{0,24}?(>=|<=|==|>|<)?\s*" + VERSION_TOKEN, re.I)
OPS = {">=": ">=", "<=": "<=", "=": "==", "==": "==", ">": ">", "<": "<", ">>": ">", "<<": "<"}


def _constraint(op: str | None, version: str) -> Constraint | None:
    v = parse_version(version)
    if v is None:
        return None
    return Constraint(OPS.get(op or "==", "=="), v)


def _line(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def _snippet(text: str, offset: int) -> str:
    start = text.rfind("\n", 0, offset) + 1
    end = text.find("\n", offset)
    return text[start:end if end >= 0 else len(text)].strip()[:110]


def _read(path: Path) -> str | None:
    try:
        if path.stat().st_size > MAX_FILE_BYTES:
            return None
        data = path.read_bytes()
    except OSError:
        return None
    if b"\0" in data[:4096]:
        return None
    return data.decode("utf-8", errors="replace")


def _is_dpdk_tree(path: Path) -> bool:
    return (path / "VERSION").is_file() and (path / "lib" / "eal").is_dir()


def _build_evidence(rel: str, name: str, text: str) -> list[Evidence]:
    """Rank-3 evidence from one build, packaging or container file."""
    found: list[Evidence] = []
    lower = name.lower()

    def add(offset: int, constraints: list[Constraint | None]) -> None:
        cs = tuple(c for c in constraints if c is not None)
        if cs:
            found.append(Evidence(3, f"{rel}:{_line(text, offset)}", _snippet(text, offset), cs))

    if lower == "meson.build":
        for m in re.finditer(r"dependency\s*\(\s*['\"]libdpdk['\"][^)]*?version\s*:\s*(\[[^\]]*\]|'[^']*'|\"[^\"]*\")",
                             text, re.S):
            parts = re.findall(r"['\"]\s*(>=|<=|==|=|>|<)?\s*" + VERSION_TOKEN + r"\s*['\"]", m.group(1))
            add(m.start(), [_constraint(op, ver) for op, ver in parts])
    if lower == "cmakelists.txt" or lower.endswith(".cmake"):
        for m in re.finditer(r"pkg_check_modules\s*\([^)]*?libdpdk\s*(>=|<=|=|>|<)\s*" + VERSION_TOKEN, text, re.I):
            add(m.start(), [_constraint(m.group(1), m.group(2))])
        for m in re.finditer(r"find_package\s*\(\s*(?:DPDK|libdpdk)\s+" + VERSION_TOKEN + r"(\s+EXACT)?", text, re.I):
            add(m.start(), [_constraint("==" if m.group(2) else ">=", m.group(1))])
    if lower.endswith(".wrap") and "dpdk" in (lower + text.lower()):
        for m in re.finditer(r"(?m)^\s*revision\s*=\s*" + VERSION_TOKEN + r"\s*$", text):
            add(m.start(), [_constraint("==", m.group(1))])
    if lower == ".gitmodules":
        for block in re.finditer(r"(?ms)^\[submodule[^\n]*\n(?:(?!^\[).)*", text):
            body = block.group(0)
            if "dpdk" not in body.lower():
                continue
            b = re.search(r"(?m)^\s*branch\s*=\s*(?:releases-|dpdk-)?" + VERSION_TOKEN + r"\s*$", body)
            if b:
                add(block.start() + b.start(), [_constraint("==", b.group(1))])
    if lower == "vcpkg.json":
        for m in re.finditer(r"\"dpdk\"[^}]*?\"version>=\"\s*:\s*\"" + VERSION_TOKEN, text, re.S):
            add(m.start(), [_constraint(">=", m.group(1))])
    if lower == "control" or lower.endswith(".spec"):
        for m in re.finditer(r"\b(?:libdpdk-dev|dpdk-dev|dpdk-devel|dpdk)\s*\(?\s*(>=|<=|>>|<<|=|>|<)\s*" + VERSION_TOKEN,
                             text):
            add(m.start(), [_constraint(m.group(1), m.group(2))])
    if lower.startswith("conanfile"):
        for m in re.finditer(r"\bdpdk/" + VERSION_TOKEN, text):
            add(m.start(), [_constraint("==", m.group(1))])
    # Containers, CI, scripts, makefiles: a pinned version variable or a release tarball.
    for m in re.finditer(r"\bDPDK_(?:VERSION|VER|RELEASE|TAG)\b\s*[:=]\s*[\"']?" + VERSION_TOKEN, text):
        add(m.start(), [_constraint("==", m.group(1))])
    for m in re.finditer(r"\bdpdk(?:-stable)?-" + VERSION_TOKEN + r"\.tar", text):
        add(m.start(), [_constraint("==", m.group(1))])
    for m in re.finditer(r"pkg-config[^\n]*?\blibdpdk\s*(>=|=)\s*" + VERSION_TOKEN, text):
        add(m.start(), [_constraint(m.group(1), m.group(2))])
    return found


BUILD_NAMES_RE = re.compile(r"(?i)^(?:meson\.build|cmakelists\.txt|.*\.cmake|.*\.wrap|\.gitmodules|vcpkg\.json|"
                            r"control|.*\.spec|conanfile\.(?:txt|py)|(?:docker|container)file.*|.*\.dockerfile|"
                            r"makefile|.*\.mk|.*\.ya?ml|.*\.sh|.*\.env)$")


def scan_project(root: Path, exclude: set[Path]) -> list[Evidence]:
    found: list[Evidence] = []
    count = 0
    for dirpath, dirnames, filenames in os.walk(root):
        here = Path(dirpath)
        if any(here == x or x in here.parents for x in exclude):
            dirnames[:] = []
            continue
        keep = []
        for d in sorted(dirnames):
            sub = here / d
            if d in SKIP_DIRS or d.startswith(("build", "cmake-build")) and d != "build-aux":
                continue
            if here.name == "subprojects":
                continue  # sources meson fetched; their .wrap files are read below
            if _is_dpdk_tree(sub):
                version = (_read(sub / "VERSION") or "").strip().splitlines()
                c = _constraint("==", version[0]) if version else None
                if c:
                    rel = (sub / "VERSION").relative_to(root).as_posix()
                    found.append(Evidence(3, rel, f"vendored DPDK source tree, VERSION {version[0]}", (c,)))
                continue
            keep.append(d)
        dirnames[:] = keep
        for name in sorted(filenames):
            path = here / name
            if path in exclude:
                continue
            count += 1
            if count > MAX_FILES:
                return found
            rel = path.relative_to(root).as_posix()
            parts = {p.lower() for p in Path(rel).parts[:-1]}
            lower = name.lower()
            if path.suffix.lower() in DOC_SUFFIXES and (
                    parts & DECISION_DIRS or DECISION_NAME_RE.search(Path(name).stem) or lower in DECISION_FILES):
                text = _read(path)
                if text:
                    for m in DOC_RE.finditer(text):
                        c = _constraint(m.group(1), m.group(2))
                        if c:
                            found.append(Evidence(2, f"{rel}:{_line(text, m.start())}", _snippet(text, m.start()), (c,)))
            if BUILD_NAMES_RE.match(name):
                text = _read(path)
                if text and "dpdk" in text.lower():
                    found.extend(_build_evidence(rel, name, text))
    return found


def env_evidence(prefix: Path | None) -> tuple[list[Evidence], str]:
    """Rank-4 evidence: rte_build_config.h under a prefix, else pkg-config."""
    if prefix is not None:
        for cfg in sorted(prefix.rglob("rte_build_config.h")):
            text = _read(cfg) or ""
            y = re.search(r"#\s*define\s+RTE_VER_YEAR\s+(\d+)", text)
            mo = re.search(r"#\s*define\s+RTE_VER_MONTH\s+(\d+)", text)
            mi = re.search(r"#\s*define\s+RTE_VER_MINOR\s+(\d+)", text)
            if y and mo:
                v = (int(y.group(1)), int(mo.group(1)), int(mi.group(1)) if mi else 0)
                return [Evidence(4, cfg.as_posix(), f"RTE_VER {v[0]}.{v[1]:02d}.{v[2]}", (Constraint("==", v),))], ""
        return [], f"no rte_build_config.h with RTE_VER_* under {prefix}"
    if not shutil.which("pkg-config"):
        return [], "pkg-config not found"
    try:
        out = subprocess.run(["pkg-config", "--modversion", "libdpdk"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError) as exc:
        return [], f"pkg-config failed: {exc}"
    if out.returncode != 0:
        return [], "pkg-config knows no libdpdk (not installed, or PKG_CONFIG_PATH unset)"
    version = out.stdout.strip()
    c = _constraint("==", version)
    if c is None:
        return [], f"pkg-config reported an unparsable version '{version}'"
    return [Evidence(4, "pkg-config --modversion libdpdk", version, (c,))], ""


# --- commands ---------------------------------------------------------------------------


def print_resolution(res: Resolution, evidence: list[Evidence], notes: dict[int, str]) -> None:
    src = res.source
    origin = f"[{src.rank}] {RANK_NAMES[src.rank]}, {src.where}" if src else "[5] baseline"
    print(f"DPDK target: {res.target} (from {origin})")
    print("evidence, in priority order:")
    for rank in (1, 2, 3, 4):
        items = [e for e in evidence if e.rank == rank]
        if not items:
            print(f"  [{rank}] {RANK_NAMES[rank]:<24} none" + (f" ({notes[rank]})" if notes.get(rank) else ""))
        for e in items:
            print(f"  [{rank}] {RANK_NAMES[rank]:<24} {e.where}  {e.describe()}  \"{e.text}\"")
    print(f"  [5] {RANK_NAMES[5]:<24} {BASELINE}")
    if any(e.rank == 2 for e in evidence):
        print("note: [2] comes from a text search. Read each record: only an accepted one counts; "
              "drop the others with --exclude PATH and run again.")
    print(f"status: {res.status}")
    for line in res.conflicts:
        print(f"  CONFLICT {line}")
    for line in res.unsupported:
        print(f"  UNSUPPORTED {line}")
    if res.status != "RESOLVED":
        print("STOP: report these sources to the user and make no change until the target version is settled.")
    else:
        b = BRANCHES[res.target]
        print(f"supported branch {b.name} LTS: released {b.released}, maintained until {b.maintained_until}")


def cmd_detect(a: argparse.Namespace) -> int:
    evidence: list[Evidence] = []
    notes: dict[int, str] = {}
    if a.target:
        c = _constraint("==", a.target)
        if c is None:
            print(f"cannot parse --target '{a.target}' (expected e.g. 25.11 or 25.11.4)", file=sys.stderr)
            return 2
        evidence.append(Evidence(1, "--target", a.target, (c,)))
    if a.project:
        root = Path(a.project).resolve()
        if not root.is_dir():
            print(f"--project {a.project}: not a directory", file=sys.stderr)
            return 2
        exclude = {Path(x).resolve() for x in a.exclude}
        evidence.extend(scan_project(root, exclude))
    else:
        notes[2] = notes[3] = "no --project given"
    if a.no_env:
        notes[4] = "not checked (--no-env)"
    else:
        found, why = env_evidence(Path(a.env_prefix) if a.env_prefix else None)
        evidence.extend(found)
        if why:
            notes[4] = why
    res = resolve(evidence)
    print_resolution(res, evidence, notes)
    return 0 if res.status == "RESOLVED" else 3


def cmd_show(a: argparse.Namespace) -> int:
    branches = SUPPORTED
    if a.dpdk:
        try:
            branches = (supported_branch(a.dpdk),)
        except ValueError as exc:
            print(exc, file=sys.stderr)
            return 2
    for name in branches:
        b, mp = BRANCHES[name], MEMPOOL[name]
        print(f"DPDK {name} LTS: released {b.released}, maintained until {b.maintained_until}")
        print(f"  mempool cache: EINVAL when {mp.einval}; {mp.note}")
    print()
    print(f"{'change':<24} " + " ".join(f"{n:<12}" for n in branches) + " note")
    for ch in API_CHANGES:
        cells = [status_of(ch, n) for n in branches]
        if len(branches) == 1 and cells[0] == "ok":
            continue
        print(f"{ch.key:<24} " + " ".join(f"{c:<12}" for c in cells) + f" {ch.note}")
    return 0


# --- self-test --------------------------------------------------------------------------


def self_test() -> int:
    ok = True

    def check(name: str, cond: bool) -> None:
        nonlocal ok
        print(f"  {'PASS' if cond else 'FAIL'} {name}")
        ok = ok and cond

    def ev(rank: int, *cs: tuple[str, str]) -> Evidence:
        return Evidence(rank, f"r{rank}", "", tuple(Constraint(op, parse_version(v) or (0, 0, 0)) for op, v in cs))

    check("parse 25.11.4 / v26.11 / 26.11.0-rc1",
          parse_version("25.11.4") == (25, 11, 4) and parse_version("v26.11") == (26, 11, 0)
          and parse_version("26.11.0-rc1") == (26, 11, 0) and parse_version("25.1") is None)
    check("supported_branch rejects 24.11", _raises(lambda: supported_branch("24.11")))
    r = resolve([])
    check("nothing -> baseline 25.11", r.target == "25.11" and r.status == "RESOLVED" and r.source is None)
    r = resolve([ev(1, ("==", "26.11")), ev(3, ("==", "25.11"))])
    check("explicit 26.11 vs pinned 25.11 -> CONFLICT", r.status == "CONFLICT" and r.target == "26.11")
    r = resolve([ev(1, ("==", "26.11")), ev(3, (">=", "25.11"))])
    check("explicit 26.11 with meson >=25.11 -> RESOLVED 26.11", r.status == "RESOLVED" and r.target == "26.11")
    r = resolve([ev(2, ("==", "25.11")), ev(4, ("==", "26.11.0"))])
    check("record 25.11 vs environment 26.11, no explicit target -> CONFLICT", r.status == "CONFLICT")
    r = resolve([ev(1, ("==", "24.11"))])
    check("explicit 24.11 -> UNSUPPORTED", r.status == "UNSUPPORTED")
    r = resolve([ev(4, ("==", "26.11.0"))])
    check("environment 26.11 only -> 26.11 from [4]", r.target == "26.11" and r.source is not None and r.source.rank == 4)
    r = resolve([ev(3, (">=", "26.11"))])
    check("meson >=26.11 only -> 26.11", r.target == "26.11" and r.status == "RESOLVED")
    r = resolve([ev(3, (">=", "25.11"), ("<", "26.11")), ev(4, ("==", "26.11"))])
    check("range [25.11, 26.11) vs environment 26.11 -> CONFLICT", r.status == "CONFLICT")
    r = resolve([ev(3, ("==", "25.11.4")), ev(3, ("==", "25.11")), ev(4, ("==", "25.11.2"))])
    check("25.11.4, 25.11 and 25.11.2 agree", r.status == "RESOLVED" and r.target == "25.11")

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "docs" / "adr").mkdir(parents=True)
        (root / "docs" / "adr" / "0004-dpdk-version.md").write_text(
            "# ADR-0004\nStatus: Accepted\nWe build on DPDK 25.11 LTS.\n", encoding="utf-8")
        (root / "meson.build").write_text(
            "project('x', 'c')\ndpdk = dependency('libdpdk', version : ['>=25.11', '<26.11'])\n", encoding="utf-8")
        (root / "subprojects").mkdir()
        (root / "subprojects" / "dpdk.wrap").write_text("[wrap-git]\nurl = https://dpdk.org/git/dpdk-stable\n"
                                                        "revision = v25.11.4\n", encoding="utf-8")
        (root / "subprojects" / "dpdk").mkdir()
        (root / "subprojects" / "dpdk" / "meson.build").write_text(
            "dependency('libdpdk', version: '>=20.11')\n", encoding="utf-8")
        (root / "Dockerfile").write_text("ARG DPDK_VERSION=25.11.4\nRUN curl -O https://fast.dpdk.org/rel/"
                                         "dpdk-25.11.4.tar.xz\n", encoding="utf-8")
        (root / "README.md").write_text("Tested with DPDK 24.11 too.\n", encoding="utf-8")
        found = scan_project(root, set())
        kinds = sorted((e.rank, e.where.split(":")[0]) for e in found)
        check("project scan finds the ADR, meson, wrap and Dockerfile, not README or subprojects/dpdk",
              (2, "docs/adr/0004-dpdk-version.md") in kinds and (3, "meson.build") in kinds
              and (3, "subprojects/dpdk.wrap") in kinds and (3, "Dockerfile") in kinds
              and not any(w.startswith("README") or w.startswith("subprojects/dpdk/") for _, w in kinds))
        r = resolve(found)
        check("that project resolves to 25.11", r.status == "RESOLVED" and r.target == "25.11")
        r = resolve(found + [Evidence(1, "--target", "26.11", (Constraint("==", (26, 11, 0)),))])
        check("the same project with --target 26.11 -> CONFLICT", r.status == "CONFLICT")
        found = scan_project(root, {(root / "docs" / "adr" / "0004-dpdk-version.md").resolve()})
        check("--exclude drops a record", not any(e.rank == 2 for e in found))
        inc = root / "prefix" / "include"
        inc.mkdir(parents=True)
        (inc / "rte_build_config.h").write_text("#define RTE_VER_YEAR 26\n#define RTE_VER_MONTH 11\n"
                                                "#define RTE_VER_MINOR 0\n", encoding="utf-8")
        envs, _ = env_evidence(root / "prefix")
        check("rte_build_config.h under a prefix -> 26.11", bool(envs) and envs[0].exact_branch() == "26.11")

    check("every branch has mempool rules", set(MEMPOOL) == set(BRANCHES))
    check("25.11 cache fill is 1.5x, 26.11 is 1x", MEMPOOL["25.11"].max_fill(256) == 384 and MEMPOOL["26.11"].max_fill(256) == 256)
    patterns_ok = True
    for ch in API_CHANGES:
        if ch.pattern:
            try:
                re.compile(ch.pattern)
            except re.error:
                patterns_ok = False
        if set(ch.status) != set(BRANCHES):
            patterns_ok = False
    check("every API change compiles and names a status for each branch", patterns_ok)
    try:
        matrix = MATRIX.read_text(encoding="utf-8")
    except OSError:
        matrix = ""
    missing = [s for ch in API_CHANGES for s in ch.symbols if s not in matrix]
    check(f"compatibility-matrix.md mentions every symbol ({len(missing)} missing: {missing[:5]})", not missing)
    print("self-test PASS" if ok else "self-test FAIL")
    return 0 if ok else 2


def _raises(fn) -> bool:
    try:
        fn()
    except ValueError:
        return True
    return False


# --- main -------------------------------------------------------------------------------


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="DPDK target version (priority order) and per-version facts.")
    parser.add_argument("--self-test", action="store_true", help="run built-in checks and exit")
    sub = parser.add_subparsers(dest="command")

    d = sub.add_parser("detect", help="resolve the target DPDK version from the priority order")
    d.add_argument("--target", help="the version the user named explicitly (source 1)")
    d.add_argument("--project", help="project root to search for decision records and build pins (sources 2-3)")
    d.add_argument("--exclude", action="append", default=[], help="file or directory to ignore (repeatable)")
    env = d.add_mutually_exclusive_group()
    env.add_argument("--env-prefix", help="DPDK install prefix of the target environment (source 4)")
    env.add_argument("--no-env", action="store_true",
                     help="do not read this machine's DPDK (it is not the target environment)")

    s = sub.add_parser("show", help="what each supported branch has, and how they differ")
    s.add_argument("--dpdk", help="one branch only (25.11 or 26.11)")

    a = parser.parse_args(argv)
    if a.self_test:
        return self_test()
    if a.command == "detect":
        return cmd_detect(a)
    if a.command == "show":
        return cmd_show(a)
    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
