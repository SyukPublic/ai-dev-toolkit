# Static analysis and formatting of C++ DPDK code

Read this before setting up, running or judging clang-tidy or clang-format on C++ code that uses DPDK.
It holds what is specific to DPDK. The general method is not repeated here: which translation units
to analyse, how a header filter sees file names, how to confirm a configuration on the LLVM version in
use, check, format and fix as three separate actions, and a gate that never passes when it could not
run. That lives in the host project's tooling documents, or in `references/tooling.md` of the
`cpp-engineering:cpp-style` skill if it is installed. Nothing here requires it.

Measured on 2026-12-23 with LLVM 18.1.3 (clang-tidy-18, clang-format-18) on the C++ blocks of
datapath-code.md and a small file of typical DPDK calls, against the DPDK 25.11.4 headers. The notes
in DPDK's headers quoted below are the same in 26.11.0.

## DPDK's headers are system headers

`pkg-config --cflags libdpdk` gives `-I<prefix>/include`, so DPDK's headers count as the project's
own. With a header filter that shows every header, the targeted starter set of checks reported 372
diagnostics inside DPDK's headers on five small files (C-style casts, braces, `NULL`, casts through
`void *`), and diagnostics from DPDK's macros landed on the project's own lines:
`rte_pktmbuf_mtod()` as a C-style cast, a cast through `void *` and pointer arithmetic, `RTE_LOG()` as
a call to a C variadic function. As `-isystem`, both kinds disappeared, and every diagnostic about the
project's own code stayed, including its own access to DPDK's unions.

- meson: `dependency('libdpdk', include_type: 'system')`.
- CMake: `target_include_directories(<target> SYSTEM ...)`, or an imported target (its include
  directories are system ones by default, per CMake's documentation; not measured here).
- Keep `SystemHeaders: false` in `.clang-tidy`. Neither replaces choosing the project's own
  translation units: a run over every entry of `compile_commands.json` still analyses the sources of
  a DPDK subproject as main files, where no header filter applies.

## What to do in each case

| Situation | What to do |
| --- | --- |
| A diagnostic on a union member of `rte_mbuf` (`m->hash.rss`, `m->packet_type`), in a DPDK macro, or on variadic logging | Find the source first: your own access, or a DPDK macro expanded on your line (with `-I` only). For your own access the contract decides: which union member is valid is said by `ol_flags` (`hash.rss` only with `RTE_MBUF_F_RX_RSS_HASH`). Do not switch off a group of checks for noise you have not seen; suppress the one line, naming the check and the contract. |
| `misc-include-cleaner` asks for a different DPDK header | It names the header that defines a symbol, and DPDK's supported path is often another. Measured: it asked for `rte_mbuf_core.h` and `rte_ring_core.h`, whose own comments say "For majority of DPDK entities, it is not recommended to include this file directly", and, with those ignored, called the public `rte_mbuf.h` "not used directly". `IgnoreHeaders: 'rte_.*\.h;generic/rte_.*\.h'` turned it off for DPDK and left it working on the rest; check any other setting against the public header list of the DPDK version in use. |
| An `rte_mbuf **` array cast to `void **` for a ring | Check the memory access before discussing a `NOLINT`: in C++ the cast is a `reinterpret_cast`, and the `_elem` API or a `void *` batch needs none (datapath-code.md, "A ring of `rte_mbuf*` without a cast"). |
| `RTE_ATOMIC(T)` in a declaration | Without help clang-format 18 reads `RTE_ATOMIC(uint64_t) *head` as a multiplication and writes `RTE_ATOMIC(uint64_t) * head`. `Macros: ['RTE_ATOMIC(T)=T']` in `.clang-format` lets it parse a type: `RTE_ATOMIC(uint64_t)* head` under a left pointer alignment. It helps the parser and makes nothing atomic; add it only where the code uses the macro. No clang-tidy check looks at `++` on such a field: the skill's scanner reports it as a candidate (`rte-atomic-plain-op`). |
| A C++ function called through a C function pointer | An lcore function (`rte_eal_remote_launch()`), an ethdev event callback, an RX/TX callback, a mempool object or memory-chunk callback, a timer callback (all called from DPDK's C code), a signal handler: no exception may leave it, because the C frames between it and any handler cannot pass one on. Remove what can throw, or catch at the function's boundary and turn the exception into a return value or a counted error. An exception that leaves a `noexcept` function calls `std::terminate`. `bugprone-exception-escape` checks the functions marked `noexcept` and those listed in its `FunctionsThatShouldNotThrow` option. |
| A local exception to a check | `// NOLINT(<check>): <reason>` on the line, or `NOLINTNEXTLINE(<check>)` above it, never a bare `NOLINT`. A text search finds a suppression without a check name or without a reason; it cannot tell whether the reason is true, which stays a reviewer's question. |

## Compiler flags that matter for DPDK headers

- **`-fno-strict-aliasing` for ring code on 25.11.x built with clang.** The ring enqueue and dequeue
  functions are inline, and on 25.11.x x86-64 their copy writes through `uint64_t`. Clang 18 at `-O1`
  to `-O3` then read a dequeued slot back as its earlier value (datapath-code.md, "Cross-core
  communication: rte_ring").
- DPDK's headers are C. Under `-Wpedantic` a C++ build reports their C extensions (anonymous
  structures, flexible array members, compound literals) unless they are system headers.
- A DPDK built with `enable_stdatomic=true` changes what `RTE_ATOMIC(T)` is, and on 25.11.x C++ does
  not compile against it with g++ (datapath-code.md, "What `RTE_ATOMIC(T)` is").

Sources: LLVM 18 documentation of clang-tidy (checks `misc-include-cleaner`,
`bugprone-exception-escape`, `cppcoreguidelines-pro-type-union-access`,
`cppcoreguidelines-pro-type-vararg`) and of clang-format (`Macros`); the comments of
`rte_mbuf_core.h` and `rte_ring_core.h` in 25.11.4 and 26.11.0; C++ [except.terminate]; the
measurements above.
