#!/usr/bin/env python3
"""Heuristic scanner for DPDK dataplane C/C++ code.

Reports review CANDIDATES, not verdicts. Every hit needs the surrounding code read, and zero hits
is not an acceptance criterion. The rules mirror the anti-pattern table in SKILL.md and the
checklist in references/review-checklist.md; the version rules come from dpdk_versions.py.

Usage:
    python3 dpdk_static_scan.py <path> [<path> ...] [--dpdk 25.11|26.11] [--fail-on error|warning|info|none]
    python3 dpdk_static_scan.py --self-test

--dpdk is the target DPDK branch (default 25.11, the skill's baseline): an API the target does not
have is an error, a deprecated one a warning, and one the other supported branch lacks an info.
Output: one line per hit, "SEVERITY path:line [rule] message", then a summary line.
Exit codes: 0 scanned (and the --fail-on threshold was not reached), 1 threshold reached,
2 usage error (a path that does not exist, an unsupported --dpdk) or self-test failure.
Standard library only; no file is modified.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import re
import sys
from dataclasses import dataclass
from pathlib import Path

sys.dont_write_bytecode = True  # no __pycache__ inside the installed skill
sys.path.insert(0, str(Path(__file__).resolve().parent))
import dpdk_versions as dv  # noqa: E402  (sibling module of this skill)

SOURCE_SUFFIXES = {".c", ".cc", ".cpp", ".cxx", ".h", ".hpp", ".hh", ".hxx"}
# How far past an rte_eth_rx_burst() call still counts as "the RX processing window" when the
# enclosing block does not close earlier. Generous on purpose: the goal is recall.
RX_WINDOW_CHARS = 4000
SEVERITY_RANK = {"error": 3, "warning": 2, "info": 1}


@dataclass(frozen=True)
class Issue:
    severity: str
    path: Path
    line: int
    rule: str
    message: str


# --- text helpers -----------------------------------------------------------------------


def iter_files(paths: list[Path]) -> tuple[list[Path], list[Path]]:
    """Files to scan, and the given paths that do not exist."""
    files: list[Path] = []
    missing: list[Path] = []
    for path in paths:
        if path.is_file():
            files.append(path)
        elif path.is_dir():
            for child in sorted(path.rglob("*")):
                if child.is_file() and child.suffix.lower() in SOURCE_SUFFIXES:
                    files.append(child)
        else:
            missing.append(path)
    return files, missing


def read_text(path: Path) -> str | None:
    try:
        data = path.read_bytes()
    except OSError:
        return None
    if b"\0" in data[:4096]:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode("latin-1", errors="replace")


def strip_comments_and_strings(text: str) -> str:
    """Blank out comments and string/char literals, preserving length and newlines.

    Offsets and line numbers stay valid, and format strings ("%d"), commented-out code and
    the word "memcpy" inside a log message stop producing hits.
    """
    out: list[str] = []
    i, n = 0, len(text)
    state = "code"
    while i < n:
        c = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if state == "code":
            if c == "/" and nxt == "*":
                state, i = "block", i + 2
                out.append("  ")
                continue
            if c == "/" and nxt == "/":
                state, i = "line", i + 2
                out.append("  ")
                continue
            if c == '"':
                state = "str"
            elif c == "'":
                state = "chr"
            out.append(c)
            i += 1
            continue
        if state == "block":
            if c == "*" and nxt == "/":
                state, i = "code", i + 2
                out.append("  ")
                continue
            out.append("\n" if c == "\n" else " ")
            i += 1
            continue
        if state == "line":
            if c == "\n":
                state = "code"
                out.append("\n")
            else:
                out.append(" ")
            i += 1
            continue
        # string or char literal
        if c == "\\":
            out.append("  " if nxt != "\n" else " \n")
            i += 2
            continue
        if (state == "str" and c == '"') or (state == "chr" and c == "'"):
            state = "code"
            out.append(c)
        else:
            out.append("\n" if c == "\n" else " ")
        i += 1
    return "".join(out)


def line_of(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def split_args(argstr: str) -> list[str]:
    args: list[str] = []
    depth = 0
    current: list[str] = []
    for ch in argstr:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == "," and depth == 0:
            args.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    tail = "".join(current).strip()
    if tail or args:
        args.append(tail)
    return args


def find_calls(code: str, name: str):
    """Yield (offset, args) for every call of `name` with balanced parentheses."""
    for m in re.finditer(r"\b" + re.escape(name) + r"\s*\(", code):
        start = m.end()
        depth, i = 1, start
        while i < len(code) and depth:
            if code[i] == "(":
                depth += 1
            elif code[i] == ")":
                depth -= 1
            i += 1
        if depth:
            return
        yield m.start(), split_args(code[start : i - 1])


def rx_windows(code: str):
    """Yield (start, end) spans that begin at an rte_eth_rx_burst() call and end where the
    enclosing block closes or after RX_WINDOW_CHARS, whichever comes first."""
    for m in re.finditer(r"\brte_eth_rx_burst\s*\(", code):
        start = m.start()
        end = min(len(code), start + RX_WINDOW_CHARS)
        depth, i = 0, start
        while i < end:
            ch = code[i]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth < 0:
                    break
            i += 1
        yield start, i


def resolve_int(token: str, text: str) -> int | None:
    token = token.strip()
    if re.fullmatch(r"\d+[uUlL]*", token):
        return int(re.match(r"\d+", token).group(0))
    if re.fullmatch(r"[A-Za-z_]\w*", token):
        m = re.search(r"#\s*define\s+" + re.escape(token) + r"\s+\(?\s*(\d+)", text)
        if m:
            return int(m.group(1))
    return None


def matching_open(code: str, close: int) -> int:
    """Offset of the '(' that the ')' at `close` closes, or -1."""
    depth = 0
    for i in range(close, -1, -1):
        if code[i] == ")":
            depth += 1
        elif code[i] == "(":
            depth -= 1
            if depth == 0:
                return i
    return -1


CAST_RE = re.compile(r"(?:const\s+|volatile\s+|unsigned\s+|signed\s+|struct\s+|enum\s+)*[A-Za-z_][\w:]*[\s*&]*")


def result_ignored(code: str, offset: int) -> bool:
    """True when the call that starts at `offset` is a whole statement, so its value is discarded.

    Looks at the token before the call instead of at the start of the line: `n =` on the previous
    line, `return`, a cast `(uint16_t)` or an argument position means the value is used; `;`, a brace,
    a label, `else`, `do`, an `if (...)` / `while (...)` / `for (...)` head or a `(void)` cast mean it is not.
    """
    i = offset - 1
    while True:
        while i >= 0 and code[i].isspace():
            i -= 1
        if i >= 1 and code[i] == ":" and code[i - 1] == ":":  # C++ ::name
            i -= 2
            continue
        if i < 0:
            return True
        ch = code[i]
        if ch in ";{}":
            return True
        if ch == ":":  # label or case (a ternary ':' is rare before a statement-level call)
            return True
        if ch == ")":
            j = matching_open(code, i)
            if j < 0:
                return False
            inner = code[j + 1 : i].strip()
            if inner == "void":
                return True
            before = code[:j].rstrip()
            if re.search(r"\b(?:if|while|for|switch)$", before):
                return True
            if CAST_RE.fullmatch(inner):
                i = j - 1  # a cast: what precedes it decides
                continue
            return False
        word = re.search(r"([A-Za-z_]\w*)$", code[: i + 1])
        if word and word.group(1) in ("else", "do"):
            return True
        return False


def base_identifier(arg: str) -> str | None:
    """'(void *)m' -> 'm', '&pkts[0]' -> 'pkts', '(void **)burst' -> 'burst', 'ctx->pkts' -> 'ctx->pkts'."""
    s = arg.strip()
    while True:
        m = re.match(r"\(\s*[^()]*\)\s*(.*)$", s, re.S)  # leading cast
        if not m or not m.group(1):
            break
        s = m.group(1).strip()
    s = s.lstrip("&").strip()
    m = re.match(r"[A-Za-z_]\w*(?:\s*(?:->|\.)\s*[A-Za-z_]\w*)*", s)
    return re.sub(r"\s+", "", m.group(0)) if m else None


def statement_end(code: str, offset: int) -> int:
    """Offset just past the ';' that ends the statement containing `offset` (paren-aware)."""
    depth = 0
    for i in range(offset, len(code)):
        ch = code[i]
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        elif ch == ";" and depth <= 0:
            return i + 1
        elif ch == "}" and depth <= 0:
            return i
    return len(code)


def version_guarded_spans(code: str) -> list[tuple[int, int]]:
    """(start, end) of every #if ... #endif group whose condition tests the DPDK version
    (RTE_VERSION, RTE_VER_*): code meant for one branch inside a guard is not an error."""
    spans: list[tuple[int, int]] = []
    stack: list[tuple[int, bool]] = []
    for m in re.finditer(r"(?m)^[ \t]*#[ \t]*(if|ifdef|ifndef|elif|else|endif)\b([^\n]*)", code):
        kind, cond = m.group(1), m.group(2)
        versioned = bool(re.search(r"\bRTE_VER(?:SION|_[A-Z]+)\b", cond))
        if kind in ("if", "ifdef", "ifndef"):
            stack.append((m.start(), versioned))
        elif kind == "elif" and stack and versioned:
            stack[-1] = (stack[-1][0], True)
        elif kind == "endif" and stack:
            start, was_versioned = stack.pop()
            if was_versioned:
                spans.append((start, m.end()))
    return spans


def inside_condition(code: str, offset: int) -> bool:
    """True when `offset` sits inside the parentheses of an if/while/for/switch head."""
    depth = 0
    for i in range(offset - 1, -1, -1):
        ch = code[i]
        if ch == ")":
            depth += 1
        elif ch == "(":
            if depth == 0:
                if re.search(r"\b(?:if|while|for|switch)\s*$", code[:i]):
                    return True
                return inside_condition(code, i)
            depth -= 1
        elif ch in ";{}" and depth == 0:
            return False
    return False


def block_end(code: str, offset: int, limit: int = 1500) -> int:
    """Offset of the '}' that closes the block containing `offset`, or offset + limit."""
    depth = 0
    end = min(len(code), offset + limit)
    for i in range(offset, end):
        if code[i] == "{":
            depth += 1
        elif code[i] == "}":
            depth -= 1
            if depth < 0:
                return i
    return end


# --- rules ------------------------------------------------------------------------------

WINDOW_RULES = [
    (
        "warning",
        "alloc-in-rx-window",
        r"\b(rte_pktmbuf_alloc|rte_pktmbuf_alloc_bulk|rte_mempool_get|rte_mempool_get_bulk|rte_malloc|rte_zmalloc|rte_malloc_socket|rte_zmalloc_socket|malloc|calloc|realloc)\s*\(",
        "allocation inside the RX processing window: per-packet allocation, or a copy pipeline? RX already handed over owned mbufs",
    ),
    (
        "warning",
        "copy-in-rx-window",
        r"\b(memcpy|rte_memcpy|rte_pktmbuf_copy)\s*\(",
        "packet copy inside the RX processing window: forward the RX mbuf itself unless the packet really goes two places",
    ),
    (
        "warning",
        "print-in-rx-window",
        r"\b(printf|fprintf|puts|fputs|RTE_LOG|rte_log|syslog|fflush)\s*\(",
        "logging/printing inside the RX processing window: syscall and formatting in the per-packet budget; use per-lcore counters and a reporting thread",
    ),
    (
        "warning",
        "lock-in-rx-window",
        r"\b(rte_spinlock_lock|rte_spinlock_trylock|rte_spinlock_recursive_lock|pthread_mutex_lock|pthread_spin_lock|rte_rwlock_read_lock|rte_rwlock_write_lock|rte_atomic(?:16|32|64)_(?:inc|dec|add|sub|add_return|sub_return|cmpset|exchange)|__atomic_(?:fetch_add|add_fetch|fetch_sub|sub_fetch|exchange_n|compare_exchange_n)|atomic_fetch_(?:add|sub)(?:_explicit)?|rte_atomic_fetch_(?:add|sub)_explicit)\s*\(",
        "lock or read-modify-write atomic inside the RX processing window: shared state on the hot path serialises cores; make it per-lcore",
    ),
    (
        "warning",
        "sleep-in-rx-window",
        r"\b(usleep|nanosleep|sched_yield|sleep|rte_delay_us|rte_delay_ms|rte_delay_us_block|rte_delay_us_sleep)\s*\(",
        "sleep/yield inside the poll loop: latency spikes and cold caches. If an accepted project decision asks for an adaptive pause, check its threshold, cap and reset; otherwise use PMD power management or interrupt mode",
    ),
    (
        "info",
        "division-in-rx-window",
        r"(?<![/*])/(?![/*])\s*[A-Za-z_(]|%\s*[A-Za-z_(]",
        "integer division or modulo by a non-constant near the hot path (20-90 cycles): power-of-two sizes and masks if this is per packet",
    ),
]

def version_rules(target: str) -> list[tuple[str, str, re.Pattern[str], str]]:
    """(severity, rule, pattern, message) for every API change dpdk_versions.py records.

    Unavailable in the target (removed, absent, internal) -> error; deprecated in the target ->
    warning; available in the target but unavailable or deprecated in the other supported branch ->
    info, so code meant for both branches sees what will break on the other one.
    """
    rules = []
    for ch in dv.API_CHANGES:
        if not ch.pattern:
            continue
        here = dv.status_of(ch, target)
        others = {b: dv.status_of(ch, b) for b in dv.SUPPORTED if b != target}
        if here in dv.UNAVAILABLE:
            rules.append(("error", "removed-api", re.compile(ch.pattern),
                          f"not available to applications in DPDK {target} ({here}): {ch.note}"))
        elif here == "deprecated":
            rules.append(("warning", "deprecated-api", re.compile(ch.pattern),
                          f"deprecated in DPDK {target}: {ch.note}"))
        else:
            worse = {b: s for b, s in others.items() if s in dv.UNAVAILABLE or s == "deprecated"}
            if worse:
                where = ", ".join(f"{s} in {b}" for b, s in worse.items())
                rules.append(("info", "portability-api", re.compile(ch.pattern),
                              f"fine in DPDK {target}, {where}: {ch.note}"))
    return rules


RING_ENQUEUE_RE = re.compile(r"\brte_ring_(?:(?:mp|sp|mp_rts|mp_hts)_)?enqueue(_bulk|_burst)?(?:_elem)?\s*\(")
FREE_CALL = r"\brte_pktmbuf_free(?:_bulk|_seg)?\s*\(\s*(?:\([^()]*\)\s*)?&?\s*{ident}\b"
BRANCH_TOKEN_RE = re.compile(r"\b(?:if|else|switch|return|goto|break|continue)\b|\?")
# RTE_ATOMIC(type) followed by its declarators, up to the end of the declaration or parameter.
RTE_ATOMIC_DECL_RE = re.compile(r"\bRTE_ATOMIC\s*\((?:[^()]|\([^()]*\))*\)\s*([^;{}()]*)")
ASSIGN_OP = r"(?:\+\+|--|(?:[-+*/%&|^]|<<|>>)?=(?!=))"
RTE_ATOMIC_MESSAGE = (
    "plain {op} on '{name}', declared RTE_ATOMIC: where RTE_ATOMIC(T) is plain T (DPDK built with "
    "enable_stdatomic=false, the default, and C++ on 25.11 and 26.11) this is a plain access, a data race "
    "if another thread reads the field while this one writes it; where it is _Atomic(T) (C with "
    "enable_stdatomic=true) a seq_cst atomic read-modify-write, a locked instruction per update. Use "
    "rte_atomic_load/store_explicit (one writer) or rte_atomic_fetch_add_explicit (several writers). A "
    "candidate: judge it with the language, the build's enable_stdatomic, the DPDK version and who else "
    "touches the field")


def rte_atomic_names(code: str) -> tuple[set[str], set[str]]:
    """Names declared with RTE_ATOMIC(type): (objects, pointers to such objects).

    In a declaration every declarator counts (`RTE_ATOMIC(uint64_t) rx, tx;`); in a parameter list
    only the first one does, because the next comma starts another parameter.
    """
    objects: set[str] = set()
    pointers: set[str] = set()
    for m in RTE_ATOMIC_DECL_RE.finditer(code):
        rest = m.group(1)
        after = code[m.end(1) : m.end(1) + 1]
        declarators = rest.split(",") if after == ";" else rest.split(",")[:1]
        for d in declarators:
            d = d.split("=")[0].split("[")[0].strip()
            name = re.match(r"(\*\s*)?(?:const\s+)?([A-Za-z_]\w*)$", d)
            if name:
                (pointers if name.group(1) else objects).add(name.group(2))
    return objects, pointers


PLAIN_SCALAR = (r"\b(?:u?int(?:8|16|32|64)_t|unsigned(?:\s+(?:int|long))*|int|long(?:\s+long)?|size_t|bool|_Bool|"
                r"std::u?int(?:8|16|32|64)_t)\s+(?:\**\s*\w+\s*(?:=[^,;]*)?,\s*)*\**\s*{name}\b")


def declared_plain(code: str, names: set[str]) -> set[str]:
    """The names this file declares with a plain integer or bool type: a field of the same name
    declared RTE_ATOMIC in another file is not the one this file touches."""
    return {n for n in names if re.search(PLAIN_SCALAR.format(name=re.escape(n)), code)}


def rte_atomic_plain_ops(code: str, objects: set[str], pointers: set[str]):
    """Yield (offset, operator, name) for ++, --, a compound or a plain assignment on such a name."""
    for name in sorted(objects):
        n = re.escape(name)
        # a member (s->rx, s.rx) or a plain variable, not a designated initialiser (.rx = 0)
        access = r"(?:(?:->|(?<=[\w\])])\s*\.)\s*|(?<![\w.>]))"
        for m in re.finditer(r"(\+\+|--)\s*(?:[\w\]\[)(]+\s*(?:->|\.)\s*)*" + n + r"\b", code):
            yield m.start(), m.group(1), name
        for m in re.finditer(access + n + r"\s*(" + ASSIGN_OP + r")", code):
            stmt_start = max(code.rfind(";", 0, m.start()), code.rfind("{", 0, m.start()),
                             code.rfind("}", 0, m.start()))
            if re.search(r"\bRTE_ATOMIC\s*\(", code[stmt_start + 1 : m.start()]):
                continue  # the declaration itself, with its initialiser
            yield m.start(), m.group(1), name
    for name in sorted(pointers):
        n = re.escape(name)
        for m in re.finditer(r"(?:\(\s*\*\s*" + n + r"\s*\)|(?<![\w)\]])\*\s*" + n + r"\b)\s*(" + ASSIGN_OP + r")", code):
            yield m.start(), m.group(1), "*" + name
        for m in re.finditer(r"(\+\+|--)\s*\(?\s*\*\s*" + n + r"\b", code):
            yield m.start(), m.group(1), "*" + name


def scan_source(path: Path, text: str, target: str = dv.BASELINE,
                atomic_names: tuple[set[str], set[str]] | None = None) -> list[Issue]:
    """Scan one file. atomic_names: RTE_ATOMIC names declared in the other scanned files."""
    issues: list[Issue] = []
    seen: set[tuple[str, int]] = set()
    code = strip_comments_and_strings(text)

    def add(severity: str, offset: int, rule: str, message: str) -> None:
        line = line_of(code, offset)
        if (rule, line) in seen:
            return
        seen.add((rule, line))
        issues.append(Issue(severity, path, line, rule, message))

    # 1. RX burst size.
    for offset, args in find_calls(code, "rte_eth_rx_burst"):
        if len(args) < 4:
            continue
        value = resolve_int(args[3], text)
        if value is None:
            continue
        if value < 8:
            add("warning", offset, "rx-burst-size",
                f"RX burst of {value}: no amortisation of the per-call cost and no vector RX path; burst 32-64 into an array")
        elif value % 8:
            add("info", offset, "rx-burst-size",
                f"RX burst of {value} is not a multiple of 8; some vector PMDs need that")

    # 2. Things inside the RX processing window.
    for start, end in rx_windows(code):
        window = code[start:end]
        for severity, rule, pattern, message in WINDOW_RULES:
            for m in re.finditer(pattern, window):
                add(severity, start + m.start(), rule, message)

    # 3. tx_burst return value discarded, or unsent remainder never freed.
    for m in re.finditer(r"\brte_eth_tx_burst\s*\(", code):
        if result_ignored(code, m.start()):
            add("error", m.start(), "tx-burst-return-ignored",
                "rte_eth_tx_burst() return value ignored: the driver owns only the packets it returns as accepted; every mbuf it did not accept leaks until rx_nombuf climbs under load")
        after = code[m.end() : block_end(code, m.end())]
        if not re.search(r"\brte_pktmbuf_free(?:_bulk|_seg)?\s*\(|\brte_eth_tx_buffer|\brte_mempool_put", after):
            add("info", m.start(), "tx-unsent-not-freed",
                "no rte_pktmbuf_free() after this rte_eth_tx_burst() in the same block: confirm the packets it did not accept (pkts[sent..n-1]) are freed or retried")
    for m in re.finditer(r"\brte_eth_tx_prepare\s*\(", code):
        if result_ignored(code, m.start()):
            add("warning", m.start(), "tx-prepare-return-ignored",
                "rte_eth_tx_prepare() result ignored: it stops at the first packet the device cannot send (rte_errno); pass only the prepared prefix [0, k) to rte_eth_tx_burst() and give pkts[k..n-1] a policy (count and free, or drop pkts[k] and prepare the rest again)")

    # 3b. Ring enqueue: result discarded, or the object freed after a handoff that may have succeeded.
    for m in RING_ENQUEUE_RE.finditer(code):
        name = m.group(0).rstrip("( \t\r\n")
        if result_ignored(code, m.start()):
            what = "the objects it did not take" if m.group(1) == "_burst" else "a failed enqueue's objects (the producer still owns them)"
            add("warning", m.start(), "ring-enqueue-return-ignored",
                f"{name}() result ignored: {what} are leaked or handed over twice; check it, and free or retry only what was not enqueued")
        if m.group(1) or inside_condition(code, m.start()):
            continue  # bulk/burst: freeing the remainder afterwards is right; in a condition the branch decides
        call = next((args for _, args in find_calls(code[m.start():], name)), None)
        ident = base_identifier(call[1]) if call and len(call) > 1 else None
        if not ident:
            continue
        stmt_end = statement_end(code, m.end())
        stop = block_end(code, stmt_end, 600)
        free = re.search(FREE_CALL.format(ident=re.escape(ident)), code[stmt_end:stop])
        if free and not BRANCH_TOKEN_RE.search(code[stmt_end : stmt_end + free.start()]):
            add("warning", stmt_end + free.start(), "free-after-enqueue",
                f"'{ident}' is freed right after {name}() with no branch on its result: after a successful enqueue the consumer owns it (use-after-free, double free). Free it only when the enqueue failed")

    # 4. Mempool and queue setup arguments.
    pool_calls = [
        ("rte_pktmbuf_pool_create", 2, 5),
        ("rte_pktmbuf_pool_create_by_ops", 2, 5),
        ("rte_mempool_create", 3, 9),
    ]
    for name, cache_idx, socket_idx in pool_calls:
        for offset, args in find_calls(code, name):
            if len(args) > cache_idx and re.fullmatch(r"0[uUlL]*", args[cache_idx]):
                add("warning", offset, "mempool-cache-zero",
                    f"{name}() with cache_size 0: every alloc/free becomes a CAS on the shared ring; use 256-512 on dataplane pools")
            if len(args) > socket_idx:
                sock = args[socket_idx]
                if re.fullmatch(r"0[uUlL]*", sock):
                    add("warning", offset, "hardcoded-socket-0",
                        f"{name}() on socket 0 literally: remote-socket memory for every core on another socket; use rte_eth_dev_socket_id()/rte_lcore_to_socket_id()")
                elif "SOCKET_ID_ANY" in sock:
                    add("info", offset, "socket-id-any",
                        f"{name}() with SOCKET_ID_ANY: fine on one socket, silently remote on a multi-socket box")
    for name in ("rte_eth_rx_queue_setup", "rte_eth_tx_queue_setup"):
        for offset, args in find_calls(code, name):
            if len(args) > 3 and re.fullmatch(r"0[uUlL]*", args[3]):
                add("warning", offset, "hardcoded-socket-0",
                    f"{name}() with socket_id 0 literally; use rte_eth_dev_socket_id(port)")

    # 5. Unchecked mbuf manipulation and allocation results.
    for m in re.finditer(r"\brte_pktmbuf_(append|prepend|adj|trim)\s*\(", code):
        if result_ignored(code, m.start()):
            add("warning", m.start(), "unchecked-pktmbuf-op",
                f"rte_pktmbuf_{m.group(1)}() result ignored: it returns NULL/-1 when there is not enough room, without modifying the mbuf")
    for m in re.finditer(r"\b([A-Za-z_]\w*)\s*=\s*rte_pktmbuf_(append|prepend|adj|alloc|clone|copy)\s*\(", code):
        ident, fn = m.group(1), m.group(2)
        following = code[m.end() : m.end() + 400]
        checked = re.search(
            r"\bif\s*\(\s*(?:unlikely\s*\(\s*)?!?\s*" + re.escape(ident) + r"\b|\b" + re.escape(ident) + r"\s*[!=]=\s*NULL\b|\bNULL\s*[!=]=\s*" + re.escape(ident) + r"\b",
            following,
        )
        if not checked:
            rule = "unchecked-alloc" if fn in ("alloc", "clone", "copy") else "unchecked-pktmbuf-op"
            what = "NULL when the pool is empty (or rx_nombuf-style exhaustion under load)" if fn in ("alloc", "clone", "copy") else "NULL when there is not enough room"
            add("warning", m.start(), rule,
                f"'{ident}' from rte_pktmbuf_{fn}() is used without a NULL check: it returns {what}")

    # 6. Queue id derived from the lcore id, directly or through a local copy.
    lcore_aliases = {m.group(1) for m in re.finditer(r"\b([A-Za-z_]\w*)\s*=\s*rte_lcore_id\s*\(\s*\)", code)}
    alias_re = "|".join(re.escape(a) for a in sorted(lcore_aliases)) if lcore_aliases else None
    patterns = [r"rte_lcore_id\s*\(\s*\)\s*%", r"\bqueue\w*\s*=\s*\(?\s*(?:\(\s*uint16_t\s*\)\s*)?rte_lcore_id\s*\(\s*\)"]
    if alias_re:
        patterns.append(r"\bqueue\w*\s*=\s*\(?\s*(?:\(\s*uint16_t\s*\)\s*)?(?:" + alias_re + r")\b\s*(?:%|[;)])")
    for pattern in patterns:
        for m in re.finditer(pattern, code):
            add("warning", m.start(), "queue-from-lcore-id",
                "queue id derived from rte_lcore_id(): lcore ids depend on the core list and are neither dense nor sequential; two lcores can end up polling one queue")

    # 7. Loop flag that is a plain variable.
    for m in re.finditer(r"\bwhile\s*\(\s*!?\s*([A-Za-z_]\w*)\s*\)", code):
        ident = m.group(1)
        decl = re.search(
            r"(?m)^[ \t]*((?:static\s+)?(?:volatile\s+)?(?:_Atomic\s+)?(?:const\s+)?(?:bool|_Bool|int|unsigned|unsigned int|uint8_t|uint16_t|uint32_t|uint64_t|sig_atomic_t|atomic_bool|atomic_int|atomic_uint|RTE_ATOMIC\([^)]*\))\s+(?:volatile\s+)?"
            + re.escape(ident)
            + r"\b)",
            code,
        )
        if not decl:
            continue
        decl_text = decl.group(1)
        if re.search(r"_Atomic|atomic_|RTE_ATOMIC\(", decl_text):
            continue
        if "volatile" in decl_text:
            add("info", m.start(), "stop-flag-volatile",
                f"loop flag '{ident}' is volatile: volatile is not synchronisation; a C11 atomic with relaxed ordering costs the same and is correct")
        else:
            add("warning", m.start(), "stop-flag-not-atomic",
                f"loop flag '{ident}' is a plain variable: the compiler may hoist the load out of the loop, and it is a data race; use a C11 atomic flag")

    # 8. Lifecycle hints (per file).
    if re.search(r"\brte_eal_init\s*\(", code):
        if not re.search(r"\brte_eal_cleanup\s*\(", code):
            add("info", 0, "eal-lifecycle", "rte_eal_init() without rte_eal_cleanup(): hugepage files and device state are left behind on exit")
        if not re.search(r"\bargc\s*-=", code):
            add("info", 0, "eal-lifecycle", "argc/argv are not shifted by rte_eal_init()'s return value: application options after '--' are parsed from the wrong offset")
    if re.search(r"\brte_eth_dev_start\s*\(", code):
        if not re.search(r"\brte_eth_dev_stop\s*\(", code) or not re.search(r"\brte_eth_dev_close\s*\(", code):
            add("info", 0, "eal-lifecycle", "rte_eth_dev_start() without matching rte_eth_dev_stop()/rte_eth_dev_close(): the NIC is left in a state that can break the next run (bifurcated drivers especially)")

    # 9. Per-lcore arrays without cache alignment.
    if re.search(r"\[\s*RTE_MAX_LCORE\s*\]", code) and not re.search(r"__rte_cache_aligned|RTE_CACHE_GUARD|alignas\s*\(|__rte_aligned\s*\(", code):
        m = re.search(r"\[\s*RTE_MAX_LCORE\s*\]", code)
        add("info", m.start(), "shared-stats-array",
            "per-lcore array without cache-line alignment or RTE_CACHE_GUARD: adjacent lcores share cache lines (false sharing)")

    # 10. Hardcoded offload masks without a capability query.
    if re.search(r"\.offloads\s*\|?=\s*RTE_ETH_(?:RX|TX)_OFFLOAD_", code) and not re.search(r"rte_eth_dev_info_get|offload_capa", code):
        m = re.search(r"\.offloads\s*\|?=\s*RTE_ETH_(?:RX|TX)_OFFLOAD_", code)
        add("info", m.start(), "offload-hardcoded",
            "offloads requested without consulting rte_eth_dev_info_get(): an unsupported offload fails configure, or knocks the PMD off its vector path")

    # 11. Deprecated, removed and branch-specific APIs for the target version (dpdk_versions.py).
    # Inside an RTE_VERSION conditional each branch is meant for one version: report it as info.
    guarded = version_guarded_spans(code)

    def is_guarded(offset: int) -> bool:
        return any(start <= offset < end for start, end in guarded)

    guard_note = ("inside an RTE_VERSION conditional: check that this branch is the one compiled for "
                  "DPDK {target} and that the other branch suits the other version")
    for severity, rule, pattern, message in version_rules(target):
        for m in pattern.finditer(code):
            if is_guarded(m.start()):
                add("info", m.start(), "version-guarded", guard_note.format(target=target) + f" ({message})")
            else:
                add(severity, m.start(), rule, message)
    for ch in dv.API_CHANGES:
        if not ch.arity:
            continue
        name = ch.symbols[0]
        want = ch.arity.get(target)
        for offset, args in find_calls(code, name):
            if is_guarded(offset):
                add("info", offset, "version-guarded", guard_note.format(target=target) + f" ({ch.note})")
            elif want is not None and len(args) != want:
                add("error", offset, "api-signature",
                    f"{name}() takes {want} arguments in DPDK {target}, this call passes {len(args)}: {ch.note}")
            elif any(n != len(args) for b, n in ch.arity.items() if b != target):
                add("info", offset, "portability-api", f"{name}(): {ch.note}")

    # 12. A plain operation on a field or variable declared RTE_ATOMIC, here or in another file.
    objects, pointers = rte_atomic_names(code)
    if atomic_names:
        # names from other files, unless this file declares the same name as a plain scalar
        others = (atomic_names[0] | atomic_names[1]) - objects - pointers
        shadowed = declared_plain(code, others)
        objects |= atomic_names[0] - shadowed
        pointers |= atomic_names[1] - shadowed
    for offset, op, name in rte_atomic_plain_ops(code, objects, pointers):
        what = "assignment" if op == "=" else op
        add("warning", offset, "rte-atomic-plain-op", RTE_ATOMIC_MESSAGE.format(op=what, name=name))

    return issues


# --- self-test --------------------------------------------------------------------------

BAD_SAMPLE = r"""
#include <rte_ethdev.h>
#include <rte_kni.h>
#define RX_BURST 1
static int running = 1;
struct stats { uint64_t rx, tx, drops; } stats[RTE_MAX_LCORE];
static rte_spinlock_t stats_lock;

static int fwd_loop(void *arg)
{
	uint16_t port = *(uint16_t *)arg;
	unsigned lcore = rte_lcore_id();
	uint16_t queue = lcore % 3;
	struct rte_mbuf *m;
	uint64_t cnt = 0;
	while (running) {
		uint16_t n = rte_eth_rx_burst(port, queue, &m, RX_BURST);
		if (n == 0)
			continue;
		struct rte_mbuf *copy = rte_pktmbuf_alloc(pool);
		char *dst = rte_pktmbuf_append(copy, m->pkt_len);
		memcpy(dst, rte_pktmbuf_mtod(m, void *), m->pkt_len);
		rte_pktmbuf_free(m);
		rte_spinlock_lock(&stats_lock);
		stats[lcore].rx++;
		rte_spinlock_unlock(&stats_lock);
		rte_eth_tx_burst(port ^ 1, queue, &copy, 1);
		if (cnt % stride == 0)
			printf("fwd %lu\n", cnt);
		rte_atomic64_inc(&global);
		usleep(1);
	}
	return 0;
}

int main(int argc, char **argv)
{
	int ret = rte_eal_init(argc, argv);
	struct rte_mempool *pool = rte_pktmbuf_pool_create("P", 8192, 0, 0, RTE_MBUF_DEFAULT_BUF_SIZE, 0);
	rte_eth_rx_queue_setup(0, 0, 1024, 0, NULL, pool);
	rte_eth_dev_start(0);
	printf("%d %s\n", stats[0].rx, "q_ipackets in a string must not fire");
	return s.q_ipackets;
}
"""

BAD_EXPECTED = {
    "rx-burst-size",
    "alloc-in-rx-window",
    "copy-in-rx-window",
    "print-in-rx-window",
    "lock-in-rx-window",
    "sleep-in-rx-window",
    "division-in-rx-window",
    "tx-burst-return-ignored",
    "mempool-cache-zero",
    "hardcoded-socket-0",
    "unchecked-pktmbuf-op",
    "unchecked-alloc",
    "queue-from-lcore-id",
    "stop-flag-not-atomic",
    "eal-lifecycle",
    "shared-stats-array",
    "deprecated-api",
    "removed-api",
}

GOOD_SAMPLE = r"""
#include <stdatomic.h>
#include <rte_ethdev.h>
#define BURST_SIZE 32
static atomic_bool force_quit;
struct __rte_cache_aligned worker_ctx {
	uint16_t port, rx_queue, tx_port, tx_queue;
	uint64_t rx, tx, tx_drop;
	RTE_CACHE_GUARD;
};
static int worker_main(void *arg)
{
	struct worker_ctx *ctx = arg;
	struct rte_mbuf *pkts[BURST_SIZE];
	while (!atomic_load_explicit(&force_quit, memory_order_relaxed)) {
		uint16_t nb_rx = rte_eth_rx_burst(ctx->port, ctx->rx_queue, pkts, BURST_SIZE);
		if (unlikely(nb_rx == 0))
			continue;
		ctx->rx += nb_rx;
		uint16_t nb_tx = rte_eth_tx_burst(ctx->tx_port, ctx->tx_queue, pkts, nb_rx);
		ctx->tx += nb_tx;
		if (unlikely(nb_tx < nb_rx)) {
			ctx->tx_drop += nb_rx - nb_tx;
			rte_pktmbuf_free_bulk(&pkts[nb_tx], nb_rx - nb_tx);
		}
	}
	return 0;
}
int main(int argc, char **argv)
{
	int ret = rte_eal_init(argc, argv);
	if (ret < 0)
		rte_exit(EXIT_FAILURE, "EAL init failed\n");
	argc -= ret;
	argv += ret;
	/* memcpy(a, b, n) in a comment must not fire */
	struct rte_eth_dev_info dev_info;
	rte_eth_dev_info_get(0, &dev_info);
	struct rte_mempool *pool = rte_pktmbuf_pool_create("P", 16384, 256, 0, RTE_MBUF_DEFAULT_BUF_SIZE, rte_eth_dev_socket_id(0));
	rte_eth_rx_queue_setup(0, 0, 1024, rte_eth_dev_socket_id(0), NULL, pool);
	rte_eth_dev_start(0);
	rte_eth_dev_stop(0);
	rte_eth_dev_close(0);
	rte_eal_cleanup();
	return 0;
}
"""


# Regression samples: (name, source, target, rules that must fire, rules that must not fire).
REGRESSIONS = [
    ("tx_burst assigned on the line before the call",
     "void f(uint16_t p, uint16_t q, struct rte_mbuf **b, uint16_t k)\n{\n\tunsigned n =\n"
     "\t    rte_eth_tx_burst(p,q,b,k);\n\trte_pktmbuf_free_bulk(b+n,k-n);\n}\n",
     "25.11", set(), {"tx-burst-return-ignored"}),
    ("tx_burst behind a cast, a return and an if",
     "uint16_t a(void) { uint16_t n = (uint16_t)rte_eth_tx_burst(0, 0, b, k); return n; }\n"
     "uint16_t c(void) { return rte_eth_tx_burst(0, 0, b, k); }\n"
     "void d(void) { if (go) rte_eth_tx_burst(0, 0, b, k); }\n",
     "25.11", {"tx-burst-return-ignored"}, set()),
    ("enqueue result ignored, then the object freed",
     "void g(struct rte_ring *r, struct rte_mbuf *m)\n{\n\trte_ring_enqueue(r,m);\n\trte_pktmbuf_free(m);\n}\n",
     "25.11", {"ring-enqueue-return-ignored", "free-after-enqueue"}, set()),
    ("enqueue result stored, then the object freed anyway",
     "void g(struct rte_ring *r, struct rte_mbuf *m)\n{\n\tint ret = rte_ring_sp_enqueue(r, (void *)m);\n"
     "\trte_pktmbuf_free(m);\n\t(void)ret;\n}\n",
     "25.11", {"free-after-enqueue"}, {"ring-enqueue-return-ignored"}),
    ("free only when the enqueue failed",
     "void g(struct rte_ring *r, struct rte_mbuf *m)\n{\n\tif (unlikely(rte_ring_sp_enqueue(r, m) != 0))\n"
     "\t\trte_pktmbuf_free(m);\n}\n"
     "void h(struct rte_ring *r, struct rte_mbuf **p, unsigned n)\n{\n"
     "\tunsigned k = rte_ring_sp_enqueue_burst(r, (void **)p, n, NULL);\n\trte_pktmbuf_free_bulk(&p[k], n - k);\n}\n",
     "25.11", set(), {"free-after-enqueue", "ring-enqueue-return-ignored"}),
    ("tx_prepare result ignored",
     "void t(void) { rte_eth_tx_prepare(0, 0, pkts, n); uint16_t s = rte_eth_tx_burst(0, 0, pkts, n); (void)s; }\n",
     "25.11", {"tx-prepare-return-ignored"}, set()),
    ("names that are not DPDK macros",
     "struct rte_ring *r = rte_ring_create(\"r\", 1024, 0, RTE_RING_F_EXACT_SZ);\n"
     "int ind = RTE_MBUF_INDIRECT(m);\n",
     "25.11", {"removed-api"}, set()),
    ("25.11 target: legacy atomics and barriers are deprecated, removed in 26.11",
     "rte_atomic64_t g; void x(void) { rte_atomic64_inc(&g); rte_smp_wmb(); }\n"
     "void y(char *n) { rte_eth_dev_get_name_by_port(0, n); }\n",
     "25.11", {"deprecated-api"}, {"removed-api", "api-signature"}),
    ("26.11 target: the same code no longer builds",
     "rte_atomic64_t g; void x(void) { rte_atomic64_inc(&g); rte_smp_wmb(); }\n"
     "void y(char *n) { rte_eth_dev_get_name_by_port(0, n); }\n",
     "26.11", {"removed-api", "api-signature"}, set()),
    ("an RTE_VERSION guard covering both branches is not an error on either",
     "#include <rte_version.h>\n#if RTE_VERSION >= RTE_VERSION_NUM(26, 11, 0, 0)\n"
     "#define PORT_NAME(p, b) rte_eth_dev_get_name_by_port((p), (b), sizeof(b))\n#else\n"
     "#define PORT_NAME(p, b) rte_eth_dev_get_name_by_port((p), (b))\n#endif\n"
     "#if RTE_VERSION < RTE_VERSION_NUM(26, 11, 0, 0)\nstatic rte_atomic64_t legacy;\n#endif\n",
     "26.11", {"version-guarded"}, {"api-signature", "removed-api"}),
    ("26.11-only API used with a 25.11 target",
     "int s = rte_cpu_socket_id(3); unsigned q = RTE_DIV_ROUND_UP(a, b);\n",
     "25.11", {"removed-api"}, set()),
    ("++, += and = on RTE_ATOMIC fields, and += through a pointer to one",
     "struct st { RTE_ATOMIC(uint64_t) rx, tx; };\n"
     "void f(struct st *p) { p->rx++; }\nvoid g(struct st *p) { ++p->tx; }\n"
     "void h(struct st *p, uint64_t n) { p->rx += n; }\nvoid z(struct st *p) { p->tx = 0; }\n"
     "void k(RTE_ATOMIC(uint64_t) *c, uint64_t n) { *c += n; }\n",
     "25.11", {"rte-atomic-plain-op"}, set()),
    ("RTE_ATOMIC through its functions, a declaration with an initialiser, a designated initialiser",
     "static RTE_ATOMIC(bool) stop = false;\nstruct st { RTE_ATOMIC(uint64_t) rx; uint64_t plain; };\n"
     "static struct st zero = { .rx = 0 };\n"
     "void f(struct st *p, uint64_t n) {\n"
     "\trte_atomic_store_explicit(&p->rx, rte_atomic_load_explicit(&p->rx, rte_memory_order_relaxed) + n,\n"
     "\t\trte_memory_order_relaxed);\n\tif (p->rx == 0 || p->rx >= n || p->rx != n) p->plain++;\n}\n"
     "void s(RTE_ATOMIC(uint64_t) *c, uint64_t n) { rte_atomic_fetch_add_explicit(c, n, rte_memory_order_relaxed); }\n",
     "25.11", set(), {"rte-atomic-plain-op"}),
]


def self_test() -> int:
    bad = scan_source(Path("bad.c"), BAD_SAMPLE)
    good = scan_source(Path("good.c"), GOOD_SAMPLE)
    bad_rules = {i.rule for i in bad}
    missing = BAD_EXPECTED - bad_rules
    unexpected_good = [i for i in good if i.severity != "info"]
    ok = not missing and not unexpected_good
    print(f"bad sample: {len(bad)} hits, rules {sorted(bad_rules)}")
    if missing:
        print(f"  MISSING expected rules: {sorted(missing)}")
    print(f"good sample: {len(good)} hits (warnings/errors: {len(unexpected_good)})")
    for issue in unexpected_good:
        print(f"  UNEXPECTED {issue.severity} line {issue.line} [{issue.rule}] {issue.message}")
    for name, source, target, must, must_not in REGRESSIONS:
        rules = {i.rule for i in scan_source(Path("r.c"), source, target)}
        passed = must <= rules and not (must_not & rules)
        ok = ok and passed
        print(f"  {'PASS' if passed else 'FAIL'} {name}" + ("" if passed else f" (got {sorted(rules)})"))
    hits = [i for i in scan_source(Path("ops.c"), "struct st { RTE_ATOMIC(uint64_t) rx, tx; };\n"
                                   "void f(struct st *p) { p->rx++; ++p->tx; p->rx += 2; p->tx = 0; }\n")
            if i.rule == "rte-atomic-plain-op"]
    passed = len(hits) == 1 and hits[0].line == 2  # one line, one candidate (deduplicated per line)
    ok = ok and passed
    print(f"  {'PASS' if passed else 'FAIL'} four plain operations on one line give one candidate")
    header = "#include <rte_stdatomic.h>\nstruct rx_stats { RTE_ATOMIC(uint64_t) received; };\n"
    user = "void f(struct rx_stats *s, unsigned n) { s->received += n; }\n"
    alone = {i.rule for i in scan_source(Path("rx.c"), user)}
    across = {i.rule for i in scan_source(Path("rx.c"), user, atomic_names=rte_atomic_names(header))}
    passed = "rte-atomic-plain-op" not in alone and "rte-atomic-plain-op" in across
    ok = ok and passed
    print(f"  {'PASS' if passed else 'FAIL'} a field declared RTE_ATOMIC in another scanned file is found")
    own = "struct rx_stage { uint16_t port; uint64_t rx, received; };\nvoid g(struct rx_stage *s) { s->received += 4; }\n"
    rules = {i.rule for i in scan_source(Path("stage.c"), own, atomic_names=rte_atomic_names(header))}
    passed = "rte-atomic-plain-op" not in rules
    ok = ok and passed
    print(f"  {'PASS' if passed else 'FAIL'} a plain field of the same name in this file is not that field")
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        code = main(["--fail-on", "error", "no-such-path-for-the-self-test"])
    passed = code == 2
    ok = ok and passed
    print(f"  {'PASS' if passed else 'FAIL'} a path that does not exist is a usage error (exit {code})")
    print("self-test PASS" if ok else "self-test FAIL")
    return 0 if ok else 2


# --- main -------------------------------------------------------------------------------


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Heuristic DPDK dataplane code scanner (candidates, not verdicts).")
    parser.add_argument("paths", nargs="*", type=Path, help="files or directories to scan")
    parser.add_argument("--dpdk", default=dv.BASELINE,
                        help=f"target DPDK branch: {' or '.join(dv.SUPPORTED)} (default {dv.BASELINE})")
    parser.add_argument("--fail-on", choices=["none", "error", "warning", "info"], default="none",
                        help="exit 1 when an issue at this severity or higher is found")
    parser.add_argument("--self-test", action="store_true", help="run the built-in samples and exit")
    args = parser.parse_args(argv)

    if args.self_test:
        return self_test()
    if not args.paths:
        parser.error("give at least one path, or --self-test")
    try:
        target = dv.supported_branch(args.dpdk)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    files, missing = iter_files(args.paths)
    if missing:
        for path in missing:
            print(f"error: no such file or directory: {path.as_posix()}", file=sys.stderr)
        return 2
    issues: list[Issue] = []
    skipped: list[Path] = []
    texts: dict[Path, str] = {}
    atomic_objects: set[str] = set()
    atomic_pointers: set[str] = set()
    for path in files:
        text = read_text(path)
        if text is None:
            skipped.append(path)
            continue
        texts[path] = text
        objects, pointers = rte_atomic_names(strip_comments_and_strings(text))
        atomic_objects |= objects
        atomic_pointers |= pointers
    for path, text in texts.items():
        issues.extend(scan_source(path, text, target, (atomic_objects, atomic_pointers)))

    for issue in sorted(issues, key=lambda i: (i.path.as_posix(), i.line, -SEVERITY_RANK[i.severity])):
        print(f"{issue.severity.upper()} {issue.path.as_posix()}:{issue.line} [{issue.rule}] {issue.message}")
    for path in skipped:
        print(f"SKIPPED {path.as_posix()}: unreadable or binary")
    counts = {s: sum(1 for i in issues if i.severity == s) for s in SEVERITY_RANK}
    print(f"Scanned {len(files) - len(skipped)} of {len(files)} files for DPDK {target}; {len(issues)} candidates "
          f"({counts['error']} error, {counts['warning']} warning, {counts['info']} info). "
          "Read the code around each hit before reporting it; zero hits proves nothing.")

    if args.fail_on == "none":
        return 0
    threshold = SEVERITY_RANK[args.fail_on]
    return 1 if any(SEVERITY_RANK[i.severity] >= threshold for i in issues) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
