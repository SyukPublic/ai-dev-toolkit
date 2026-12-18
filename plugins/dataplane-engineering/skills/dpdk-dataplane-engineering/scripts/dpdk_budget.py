#!/usr/bin/env python3
"""Deterministic calculators for DPDK sizing decisions. Standard library only.

    python3 dpdk_budget.py budget --link 100G --pkt 64 --ghz 3.0 --cores 4
    python3 dpdk_budget.py mempool --ports 2 --rxq 4 --rxd 1024 --txq 4 --txd 1024 --lcores 4
    python3 dpdk_budget.py mempool --ports 1 --rxq 1 --rxd 1024 --txq 0 --txd 0 --lcores 3 \\
        --ring-pkts 2046 --segs 2 --n 4096 --dpdk 25.11
    python3 dpdk_budget.py descriptors --rate 148.8 --gap-us 50 --cores 4
    python3 dpdk_budget.py descriptors --rate 10 --cores 2 --queue-rate 9 --rxd 1024
    python3 dpdk_budget.py --self-test

budget       cycles per packet per core at a link speed and frame size (line rate counts the
             20-byte preamble, SFD and inter-frame gap on the wire).
mempool      mbuf pool demand from the port/queue/descriptor/lcore shape (the l3fwd formula plus
             in-flight stages and inter-stage rings), with the cache rules of the target DPDK branch
             (--dpdk, default 25.11); --n evaluates an existing pool instead of recommending one.
             Prints "status: INVALID | SHORT | ADVICE | OK".
descriptors  RX descriptor depth per queue from the bandwidth-delay model used in Arm's Neoverse V2
             DPDK analysis (descriptors = that queue's peak rate x service gap), or the gap a depth
             tolerates.

Exit codes: 0 computed (whatever the status), 2 invalid input or self-test failure.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # no __pycache__ inside the installed skill
sys.path.insert(0, str(Path(__file__).resolve().parent))
import dpdk_versions as dv  # noqa: E402  (sibling module of this skill)

WIRE_OVERHEAD_BYTES = 20  # 7 B preamble + 1 B SFD + 12 B inter-frame gap
MBUF_HEADER_BYTES = 128   # sizeof(struct rte_mbuf): two cache lines
PKTMBUF_HEADROOM = 128    # RTE_PKTMBUF_HEADROOM
MBUF_PRIV_ALIGN = 8       # RTE_MBUF_PRIV_ALIGN: priv_size must be a multiple of it
DEFAULT_DATAROOM = 2048 + PKTMBUF_HEADROOM  # RTE_MBUF_DEFAULT_BUF_SIZE = data room + headroom
UINT16_MAX = 65535        # priv_size and data_room_size are uint16_t


def parse_link(value: str) -> float:
    """'10G', '25g', '100', '2.5G', '400G' -> Gbps as float."""
    v = value.strip().lower().rstrip("bps").rstrip("b")
    mult = 1.0
    if v.endswith("g"):
        v = v[:-1]
    elif v.endswith("m"):
        v, mult = v[:-1], 1e-3
    elif v.endswith("t"):
        v, mult = v[:-1], 1e3
    return float(v) * mult


def line_rate_pps(link_gbps: float, frame_bytes: int) -> float:
    return link_gbps * 1e9 / ((frame_bytes + WIRE_OVERHEAD_BYTES) * 8)


def next_pow2(n: float) -> int:
    n = max(1, int(math.ceil(n)))
    return 1 << (n - 1).bit_length()


def round_up(n: float, multiple: int) -> int:
    return int(math.ceil(n / multiple) * multiple)


def _number(kind, low: float | None, high: float | None, low_open: bool = False):
    """argparse type: a number within [low, high] (or (low, high] when low_open)."""

    def convert(text: str):
        try:
            value = kind(text)
        except ValueError:
            raise argparse.ArgumentTypeError(f"'{text}' is not a {'whole ' if kind is int else ''}number")
        if low is not None and (value <= low if low_open else value < low):
            raise argparse.ArgumentTypeError(f"{value} must be {'>' if low_open else '>='} {low:g}")
        if high is not None and value > high:
            raise argparse.ArgumentTypeError(f"{value} must be <= {high:g}")
        return value

    return convert


POSITIVE_INT = _number(int, 1, None)
NONNEG_INT = _number(int, 0, None)
POSITIVE_FLOAT = _number(float, 0, None, low_open=True)
UINT16 = _number(int, 0, UINT16_MAX)


def link_speed(text: str) -> float:
    try:
        value = parse_link(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"cannot parse link speed '{text}' (e.g. 10G, 25G, 100G)")
    if value <= 0:
        raise argparse.ArgumentTypeError("link speed must be > 0")
    return value


def dpdk_branch(text: str) -> str:
    try:
        return dv.supported_branch(text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc))


# --- budget -----------------------------------------------------------------------------


def cmd_budget(a: argparse.Namespace) -> int:
    gbps = a.link
    sizes = [a.pkt] if not a.table else sorted({64, 128, 256, 512, 1024, 1518, a.pkt})
    print(f"link {gbps:g} Gbps, {a.cores} core(s) at {a.ghz:g} GHz, target utilisation {a.util:.0%}")
    print(f"{'frame':>6} {'on wire':>8} {'line rate':>12} {'ns/pkt':>8} | {'per core':>12} {'ns/pkt':>8} {'cycles/pkt':>11}")
    for size in sizes:
        pps = line_rate_pps(gbps, size) * a.util
        per_core = pps / a.cores
        ns = 1e9 / pps
        ns_core = 1e9 / per_core
        cycles = ns_core * a.ghz
        print(f"{size:>6} {size + WIRE_OVERHEAD_BYTES:>8} {pps / 1e6:>9.2f} Mpps {ns:>8.2f} | "
              f"{per_core / 1e6:>9.2f} Mpps {ns_core:>8.1f} {cycles:>11.0f}")
    pps = line_rate_pps(gbps, a.pkt) * a.util
    cycles = 1e9 / (pps / a.cores) * a.ghz
    print()
    print("reading the budget (per packet, per core):")
    print(f"  {cycles:.0f} cycles. One DRAM access is 60-100 ns ({60 * a.ghz:.0f}-{100 * a.ghz:.0f} cycles), "
          f"one LLC hit 10-20 ns, a syscall hundreds of ns, a contended cache line ~100 ns per bounce.")
    if cycles < 100 * a.ghz:
        print("  -> a single cache miss per packet already breaks the budget: everything the loop touches must be in cache (prefetch, per-lcore state, small tables).")
    elif cycles < 300 * a.ghz:
        print("  -> one or two cache misses per packet are affordable; a lock, an allocation or a copy per packet is not.")
    else:
        print("  -> comfortable per-packet budget; scaling across cores and queue/NUMA topology matter more than micro-tuning.")
    return 0


# --- mempool ----------------------------------------------------------------------------


def mempool_demand(ports: int, rxq: int, rxd: int, txq: int, txd: int, lcores: int, burst: int,
                   cache: int, stages: int, extra: int, ring_pkts: int = 0, segs: int = 1,
                   branch: str = dv.BASELINE) -> dict:
    """Objects (mbufs, one per segment) that can be outstanding at once.

    Each RX descriptor holds one buffer and each TX descriptor one segment, so descriptors are not
    multiplied by segments; packets in flight and packets waiting in rings are. An lcore cache can
    hold more than cache_size where the branch lets it fill to a flush threshold (25.11: 1.5x).
    """
    rules = dv.MEMPOOL[branch]
    rx_desc = ports * rxq * rxd
    tx_desc = ports * txq * txd
    in_flight = lcores * burst * stages * segs
    rings = ring_pkts * segs
    caches_nominal = lcores * cache
    caches = lcores * rules.max_fill(cache)
    total = rx_desc + tx_desc + in_flight + rings + caches + extra
    return {"rx_descriptors": rx_desc, "tx_descriptors": tx_desc, "in_flight_bursts": in_flight,
            "rings": rings, "lcore_caches_nominal": caches_nominal, "lcore_caches": caches,
            "extra": extra, "demand": total}


def pool_findings(n: int, cache: int, priv: int, data_room: int, demand: int, branch: str) -> dict[str, list[str]]:
    """INVALID: rte_pktmbuf_pool_create() would fail; SHORT: the pool runs dry; ADVICE: worth a look."""
    rules = dv.MEMPOOL[branch]
    out: dict[str, list[str]] = {"INVALID": [], "SHORT": [], "ADVICE": []}
    if rules.cache_max is not None and cache > rules.cache_max:
        out["INVALID"].append(f"cache_size {cache} > RTE_MEMPOOL_CACHE_MAX_SIZE ({rules.cache_max}): EINVAL in DPDK {branch}")
    if rules.max_fill(cache) > n:
        bound = "cache_size * 3 / 2" if rules.fill_num != rules.fill_den else "cache_size"
        out["INVALID"].append(f"{bound} = {rules.max_fill(cache)} > n {n}: EINVAL in DPDK {branch}")
    if priv % MBUF_PRIV_ALIGN:
        out["INVALID"].append(f"priv_size {priv} is not a multiple of RTE_MBUF_PRIV_ALIGN ({MBUF_PRIV_ALIGN}): EINVAL")
    if demand > n:
        gap = demand - n
        out["SHORT"].append(f"n = {n} is {gap} objects ({gap / demand:.0%}) below the demand {demand}: "
                            "the pool runs dry under load and rx_nombuf climbs")
    if cache and branch == "25.11" and n % cache:
        out["ADVICE"].append(f"n % cache_size = {n % cache}: 25.11 advises n to be a multiple of cache_size "
                             "so no objects stay stranded in the pool")
    if cache == 0:
        out["ADVICE"].append("cache_size 0: every get/put is a CAS on the shared ring; use 256-512 on a dataplane pool")
    if data_room <= PKTMBUF_HEADROOM:
        out["ADVICE"].append(f"data_room {data_room} <= RTE_PKTMBUF_HEADROOM ({PKTMBUF_HEADROOM}): no room left for packet data")
    if branch == "26.11":
        out["ADVICE"].append("26.11: an lcore that only puts or only gets on this pool (RX-only or TX-only stage) "
                             "should double its cache_size (26.07 cache algorithm)")
    return out


def cmd_mempool(a: argparse.Namespace) -> int:
    branch = a.dpdk
    rules = dv.MEMPOOL[branch]
    d = mempool_demand(a.ports, a.rxq, a.rxd, a.txq, a.txd, a.lcores, a.burst, a.cache, a.stages, a.extra,
                       a.ring_pkts, a.segs, branch)
    seg = f" x {a.segs} segs" if a.segs > 1 else ""
    print(f"mempool demand for DPDK {branch} (objects = mbufs, one per segment, that can be outstanding at once):")
    print(f"  RX descriptors   ports x rxq x rxd      = {a.ports} x {a.rxq} x {a.rxd} = {d['rx_descriptors']}")
    print(f"  TX descriptors   ports x txq x txd      = {a.ports} x {a.txq} x {a.txd} = {d['tx_descriptors']}"
          + ("  (the PMD frees TX mbufs lazily)" if a.txq else "  (RX-only)"))
    print(f"  in-flight bursts lcores x burst x stages{seg} = {a.lcores} x {a.burst} x {a.stages}{seg} = {d['in_flight_bursts']}")
    if a.ring_pkts:
        print(f"  inter-stage rings packets{seg}          = {a.ring_pkts}{seg} = {d['rings']}")
    fill = "cache_size * 3 / 2 (25.11 flush threshold)" if rules.fill_num != rules.fill_den else "cache_size"
    print(f"  lcore caches     lcores x {fill} = {a.lcores} x {rules.max_fill(a.cache)} = {d['lcore_caches']}"
          + (f"  (nominal {d['lcore_caches_nominal']})" if d["lcore_caches"] != d["lcore_caches_nominal"] else ""))
    if a.extra:
        print(f"  extra objects (reassembly, TX buffers, clones, devices) = {d['extra']}")
    print(f"  demand = {d['demand']}")
    if a.sockets > 1:
        print(f"  {a.sockets} sockets: this is ONE pool. Run the calculator once per socket with the ports, queues "
              "and lcores of that socket, and create one pool on each.")

    recommended = max(8192, round_up(d["demand"] * (1 + a.headroom), max(a.cache, 1)))
    if a.n is not None:
        n = a.n
        print(f"given n = {n}" + (f"; the RX descriptors alone ({d['rx_descriptors']}) fill it"
                                  if n <= d["rx_descriptors"] else ""))
        print(f"recommended n for comparison = max(8192, demand x {1 + a.headroom:.2f} rounded up to a multiple of cache_size) = {recommended}")
    else:
        n = recommended
        print(f"recommended n = max(8192, demand x {1 + a.headroom:.2f} rounded up to a multiple of cache_size) = {n}")
        print(f"  create it with rte_pktmbuf_pool_create(name, {n}, {a.cache}, {a.priv}, {a.data_room}, socket_id)")

    findings = pool_findings(n, a.cache, a.priv, a.data_room, d["demand"], branch)
    status = next((s for s in ("INVALID", "SHORT", "ADVICE") if findings[s]), "OK")
    print(f"status: {status}")
    for kind in ("INVALID", "SHORT", "ADVICE"):
        for line in findings[kind]:
            print(f"  {kind}: {line}")
    print(f"  rules of DPDK {branch}: EINVAL when {rules.einval}; {rules.note}")

    obj_bytes = MBUF_HEADER_BYTES + a.priv + a.data_room
    total_mib = n * obj_bytes / (1024 * 1024)
    print(f"memory, lower bound: {n} x ({MBUF_HEADER_BYTES} header + {a.priv} priv + {a.data_room} data room) = "
          f"{total_mib:.1f} MiB -> at least {math.ceil(total_mib / 2)} x 2 MB hugepages or {math.ceil(total_mib / 1024)} "
          "x 1 GB page(s) on the pool's socket; object headers, alignment, the ring and the caches come on top")
    print("remember: the pool covers what is outstanding at once; undersizing shows up only at line rate as rx_nombuf.")
    return 0


# --- descriptors ------------------------------------------------------------------------


def queue_rate_mpps(a: argparse.Namespace) -> tuple[float, str]:
    """Peak rate of the busiest queue, and how it was obtained."""
    queues = a.cores * a.queues_per_core
    if a.queue_rate is not None:
        return a.queue_rate, f"busiest queue {a.queue_rate:g} Mpps (given)"
    even = a.rate / queues
    return even, (f"{a.rate:g} Mpps spread evenly over {queues} queue(s) = {even:g} Mpps each: an ASSUMPTION; "
                  "skewed RSS (an elephant flow, few flows) puts more on one queue, pass --queue-rate for it")


def cmd_descriptors(a: argparse.Namespace) -> int:
    q_mpps, basis = queue_rate_mpps(a)
    if q_mpps > a.rate:
        print(f"error: --queue-rate {q_mpps:g} exceeds the total --rate {a.rate:g}", file=sys.stderr)
        return 2
    print("bandwidth-delay model per RX queue (Arm Neoverse V2 DPDK analysis):")
    print(f"  rate: {basis}")
    if a.free_thresh:
        print(f"  {a.free_thresh} descriptors may be waiting for refill (rx_free_thresh; the PMD re-posts them in batches)")
    else:
        print("  upper bound: assumes every descriptor is posted; pass --free-thresh <rx_free_thresh> (often 32) "
              "for the ones awaiting refill")
    if a.service_mpps is not None and a.service_mpps <= q_mpps:
        print(f"  OVERLOAD: the queue's lcore serves {a.service_mpps:g} Mpps but receives {q_mpps:g} Mpps; no "
              "descriptor depth helps, the queue fills and imissed climbs. Cut per-packet cost or spread the load.")
    if a.rxd is not None:
        usable = a.rxd - a.free_thresh
        if usable <= 0:
            print(f"error: --free-thresh {a.free_thresh} leaves no usable descriptor of {a.rxd}", file=sys.stderr)
            return 2
        print(f"  {a.rxd} RX descriptors - {a.free_thresh} awaiting refill = {usable} absorb {usable / q_mpps:.1f} us "
              f"of arrivals at {q_mpps:g} Mpps: the longest service gap before imissed starts climbing.")
        if a.service_mpps is not None and a.service_mpps > q_mpps:
            drain_us = usable / (a.service_mpps - q_mpps)
            print(f"  after a full ring the lcore needs {drain_us:.1f} us to catch up ({a.service_mpps:g} - {q_mpps:g} Mpps).")
        print("  compare with: one burst's processing time, the longest interrupt or preemption on the core (measure the")
        print("  poll gap with rte_rdtsc()), and imissed plus the per-queue xstats the PMD actually reports.")
        return 0
    if a.gap_us is None:
        print("error: give --gap-us (service gap to cover) or --rxd (depth to evaluate)", file=sys.stderr)
        return 2
    needed = q_mpps * a.gap_us + a.free_thresh
    rounded = next_pow2(needed)
    print(f"  {q_mpps:g} Mpps x {a.gap_us:g} us + {a.free_thresh} awaiting refill = {needed:.0f} descriptors per queue "
          f"-> round up to {rounded}")
    if rounded > 4096:
        print("  -> above 4096: deep rings cost cache (Arm measured system-cache evictions and falling throughput past ~8 queues x 1024);")
        print("     shorten the gap (core isolation, smaller bursts, fewer stages per core) or add cores/queues instead of descriptors.")
    elif rounded < 512:
        print("  -> small; the sample apps default to 1024 and the PMD's default_rxportconf is the floor to compare with.")
    print("verify with rte_eth_dev_adjust_nb_rx_tx_desc() against rx_desc_lim, then measure imissed at the target rate.")
    return 0


# --- self-test --------------------------------------------------------------------------


def self_test() -> int:
    ok = True

    def check(name: str, cond: bool) -> None:
        nonlocal ok
        print(f"  {'PASS' if cond else 'FAIL'} {name}")
        ok = ok and cond

    check("10G @ 64 B = 14.88 Mpps", abs(line_rate_pps(10, 64) / 1e6 - 14.880952) < 1e-3)
    check("100G @ 64 B = 148.81 Mpps", abs(line_rate_pps(100, 64) / 1e6 - 148.809524) < 1e-3)
    check("25G @ 1518 B = 2.03 Mpps", abs(line_rate_pps(25, 1518) / 1e6 - 2.031524) < 1e-3)
    check("parse_link accepts 100G / 25g / 400", parse_link("100G") == 100 and parse_link("25g") == 25 and parse_link("400") == 400)
    d = mempool_demand(2, 4, 1024, 4, 1024, 4, 32, 256, 1, 0, branch="26.11")
    check("26.11 demand 2 ports x 4 q x 1024 rx/tx + 4 lcores", d["demand"] == 2 * 4 * 1024 * 2 + 4 * 32 + 4 * 256)
    d = mempool_demand(2, 4, 1024, 4, 1024, 4, 32, 256, 1, 0, branch="25.11")
    check("25.11 counts each cache at its flush threshold (384)", d["demand"] == 2 * 4 * 1024 * 2 + 4 * 32 + 4 * 384)
    # The audit's case: RX-only, 3 lcores, 2046 objects in rings, n = 4096 looked fine (162 spare).
    d = mempool_demand(1, 1, 1024, 0, 0, 3, 32, 256, 1, 2046, branch="25.11")
    f = pool_findings(4096, 256, 0, DEFAULT_DATAROOM, d["demand"], "25.11")
    check("audit case on 25.11: demand 4318, SHORT by 222", d["demand"] == 4318 and f["SHORT"] and "222" in f["SHORT"][0])
    d = mempool_demand(1, 1, 1024, 0, 0, 3, 32, 256, 1, 0, ring_pkts=2046, segs=2, branch="25.11")
    check("2-segment packets double the ring and in-flight objects, not the descriptors",
          d["rings"] == 4092 and d["in_flight_bursts"] == 192 and d["rx_descriptors"] == 1024)
    check("priv_size 1 is INVALID", bool(pool_findings(8192, 256, 1, DEFAULT_DATAROOM, 1000, "25.11")["INVALID"]))
    check("cache 1024 is INVALID on 25.11, valid on 26.11",
          bool(pool_findings(8192, 1024, 0, DEFAULT_DATAROOM, 1000, "25.11")["INVALID"])
          and not pool_findings(8192, 1024, 0, DEFAULT_DATAROOM, 1000, "26.11")["INVALID"])
    check("25.11 EINVAL when cache * 3 / 2 > n (n 700, cache 512)",
          bool(pool_findings(700, 512, 0, DEFAULT_DATAROOM, 10, "25.11")["INVALID"])
          and not pool_findings(768, 512, 0, DEFAULT_DATAROOM, 10, "25.11")["INVALID"])
    check("next_pow2", next_pow2(1000) == 1024 and next_pow2(1024) == 1024 and next_pow2(1025) == 2048)
    check("round_up", round_up(1000, 256) == 1024 and round_up(1024, 256) == 1024)
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        main(["descriptors", "--rate", "10", "--cores", "2", "--queue-rate", "9", "--rxd", "1024"])
    check("90/10 split: 1024 descriptors at 9 Mpps absorb 113.8 us", "113.8 us" in out.getvalue())
    for argv in (["budget", "--link", "10G", "--cores", "0"], ["descriptors", "--rate", "0", "--cores", "2", "--rxd", "1"],
                 ["mempool", "--ports", "1", "--rxq", "1", "--rxd", "1024", "--txq", "0", "--txd", "0", "--lcores", "1",
                  "--dpdk", "26.07"]):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            try:
                code = main(argv)
            except SystemExit as exc:
                code = exc.code
        check(f"invalid input is exit 2: {' '.join(argv[:3])} ... {argv[-1]}", code == 2)
    with contextlib.redirect_stdout(io.StringIO()):
        code = main(["mempool", "--ports", "1", "--rxq", "1", "--rxd", "1024", "--txq", "0", "--txd", "0", "--lcores", "1"])
    check("zero TX queues (RX-only) is valid input", code == 0)
    print("self-test PASS" if ok else "self-test FAIL")
    return 0 if ok else 2


# --- main -------------------------------------------------------------------------------


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="DPDK sizing calculators: budget, mempool, descriptors.")
    parser.add_argument("--self-test", action="store_true", help="run built-in checks and exit")
    sub = parser.add_subparsers(dest="command")

    b = sub.add_parser("budget", help="cycles per packet per core at a link speed and frame size")
    b.add_argument("--link", required=True, type=link_speed, help="link speed, e.g. 10G, 25G, 100G, 400G")
    b.add_argument("--pkt", type=_number(int, 64, UINT16_MAX), default=64,
                   help="frame size in bytes incl. FCS, without preamble/IFG (64 or more; default 64)")
    b.add_argument("--ghz", type=POSITIVE_FLOAT, default=3.0, help="core clock in GHz (default 3.0)")
    b.add_argument("--cores", type=POSITIVE_INT, default=1, help="dataplane cores sharing the load (default 1)")
    b.add_argument("--util", type=_number(float, 0, 1, low_open=True), default=1.0,
                   help="fraction of line rate targeted, in (0, 1] (default 1.0)")
    b.add_argument("--table", action="store_true", help="print the standard frame sizes too")

    m = sub.add_parser("mempool", help="mbuf pool demand from the port/queue/lcore shape")
    m.add_argument("--ports", type=POSITIVE_INT, required=True)
    m.add_argument("--rxq", type=POSITIVE_INT, required=True, help="RX queues per port")
    m.add_argument("--rxd", type=POSITIVE_INT, required=True, help="RX descriptors per queue")
    m.add_argument("--txq", type=NONNEG_INT, required=True, help="TX queues per port (0 for an RX-only application)")
    m.add_argument("--txd", type=NONNEG_INT, required=True, help="TX descriptors per queue")
    m.add_argument("--lcores", type=POSITIVE_INT, required=True, help="dataplane lcores using the pool")
    m.add_argument("--burst", type=POSITIVE_INT, default=32)
    m.add_argument("--cache", type=NONNEG_INT, default=256, help="per-lcore mempool cache_size (default 256)")
    m.add_argument("--stages", type=POSITIVE_INT, default=1,
                   help="bursts an lcore can hold at once (pipeline stages, default 1)")
    m.add_argument("--ring-pkts", type=NONNEG_INT, default=0,
                   help="packets that can wait in inter-stage rings at once (the sum of their capacities)")
    m.add_argument("--segs", type=POSITIVE_INT, default=1,
                   help="mbufs per packet from this pool (segments; multiplies in-flight and ring packets)")
    m.add_argument("--extra", type=NONNEG_INT, default=0,
                   help="further OBJECTS (mbufs, not packets) held elsewhere: reassembly, TX buffers, clones, devices")
    m.add_argument("--headroom", type=_number(float, 0, None), default=0.2,
                   help="safety margin over the demand (default 0.2)")
    m.add_argument("--sockets", type=POSITIVE_INT, default=1, help="NUMA sockets the ports/lcores span (default 1)")
    m.add_argument("--dpdk", type=dpdk_branch, default=dv.BASELINE,
                   help=f"target DPDK branch whose cache rules apply: {' or '.join(dv.SUPPORTED)} (default {dv.BASELINE})")
    m.add_argument("--n", type=POSITIVE_INT, default=None,
                   help="evaluate an existing pool size against the demand instead of recommending one")
    m.add_argument("--priv", type=UINT16, default=0, help="per-mbuf private area in bytes (multiple of 8)")
    m.add_argument("--data-room", type=UINT16, default=DEFAULT_DATAROOM,
                   help=f"data room incl. headroom (default {DEFAULT_DATAROOM})")

    d = sub.add_parser("descriptors", help="RX descriptor depth per queue from the bandwidth-delay model")
    d.add_argument("--rate", type=POSITIVE_FLOAT, required=True, help="offered packet rate in Mpps (total across queues)")
    d.add_argument("--cores", type=POSITIVE_INT, required=True, help="dataplane cores polling")
    d.add_argument("--queues-per-core", type=POSITIVE_INT, default=1)
    d.add_argument("--queue-rate", type=POSITIVE_FLOAT, default=None,
                   help="peak rate of the busiest queue in Mpps (default: --rate spread evenly, an assumption)")
    d.add_argument("--free-thresh", type=NONNEG_INT, default=0,
                   help="descriptors that may await refill (the PMD's rx_free_thresh; default 0 = upper bound)")
    d.add_argument("--service-mpps", type=POSITIVE_FLOAT, default=None,
                   help="how fast the queue's lcore serves packets, in Mpps (optional: detects overload)")
    d.add_argument("--gap-us", type=POSITIVE_FLOAT, default=None, help="service gap to cover, in microseconds")
    d.add_argument("--rxd", type=POSITIVE_INT, default=None, help="evaluate an existing depth: how long a gap it tolerates")

    a = parser.parse_args(argv)
    if a.self_test:
        return self_test()
    if a.command == "budget":
        return cmd_budget(a)
    if a.command == "mempool":
        return cmd_mempool(a)
    if a.command == "descriptors":
        return cmd_descriptors(a)
    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
