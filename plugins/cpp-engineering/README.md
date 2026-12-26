# cpp-engineering

General style for modern C++ in Claude Code, targeting C++20: how to name things, shape interfaces,
express ownership and errors, use the C++20 features that make code clearer, and review C++ without
turning taste into findings.

## What's inside

| Component | Type | Description |
| --------- | ---- | ----------- |
| `cpp-style` | skill | Who decides about style, the defaults for a project without rules, the border between C++20 and C++23, and a review format in `SKILL.md`; the depth in five `references/` files read on demand; `scripts/tidy_check.py`, a read-only clang-tidy run that never reports a check that did not run as passed. |

## Installation

```
/plugin marketplace add SyukPublic/ai-dev-toolkit
/plugin install cpp-engineering@ai-dev-toolkit
```

No dependencies. If [`sdd-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/sdd-engineering)
1.7.0 or newer is installed too, its planner, implementer and test-writer load this skill for C++ code.
From 1.15.0 its `plan-verifier` does so for requirements whose verdict turns on what C++ guarantees.

## When it engages

Claude loads the skill when C++ code is written, extended, refactored, modernized or reviewed, and for
questions such as "unique_ptr or shared_ptr?", "exceptions or error codes?" or "is this C++20?".

It stays out of plain C, build-system and linker problems, choosing a test framework, software
architecture, and the packet-processing hot path of DPDK and similar code. For the last there is
[`dataplane-engineering`](https://github.com/SyukPublic/ai-dev-toolkit/tree/main/plugins/dataplane-engineering);
where both apply, the rules of the hot path win there. The configuration, tests and tools of such a
project are ordinary C++ and follow this skill.

Explicit invocation:

```
/cpp-engineering:cpp-style
Review src/session_table.cpp against our conventions.
```

## Your project comes first

The skill answers each style question from the first source that has an answer:

1. your written rules and decisions, compiler flags and language standard;
2. your `.clang-format` and `.clang-tidy`;
3. the code around the change;
4. the defaults of the skill.

Code that follows your rules is not reported, even where the skill would have chosen differently. The
limit is correctness: undefined behaviour, data races, leaks and dangling references are reported
whoever approved them. Claude also changes only what the task needs; it does not reformat or modernize
the lines around it.

To make your rules count, write them into `CLAUDE.md`, `AGENTS.md` or a style document, for example:

```
C++17, no exceptions (-fno-exceptions). Functions are camelCase, members have the prefix m_.
Errors: Status from base/status.h.
```

## The defaults

For a project that has decided nothing:

| Question | Default |
| -------- | ------- |
| Naming and layout | as in the Google C++ Style Guide: `ParseFrame()`, `source_ip`, `pending_frames_`, `kMaxFrameSize` |
| Failure to do the job | an exception derived from `std::exception` |
| Expected outcome, such as "not found" or malformed input | `std::optional` or a result type |
| Ownership | objects and containers, then `unique_ptr`, rarely `shared_ptr`; raw pointers, `span` and `string_view` only borrow |
| Ranges | algorithms freely, view pipelines of about three steps |
| Modules | not without a project decision |

The rules rest on the C++ Core Guidelines and cite their IDs. The Google guide is stricter in some
points (it bans exceptions, range views and modules); if your project follows it, say so in your rules.

## References

| File | Covers |
| ---- | ------ |
| `interfaces-and-types.md` | parameters and return values, strong types, classes and special member functions, comparison, `const` and `constexpr`, integers, headers, comments |
| `ownership-and-errors.md` | choosing an owner, wrapping C resources, lifetime of views, lambda captures, choosing an error mechanism, exceptions, projects without exceptions |
| `cpp20-features.md` | concepts, ranges, `span`, `std::format`, threads, coroutines, modules, what breaks when you move from C++17, what is really C++23, which library version has what |
| `review-checklist.md` | a review in three passes with a report format |
| `tooling.md` | the reference version (LLVM 18) and how to confirm a configuration on it, starting points for `.clang-format` and a targeted `.clang-tidy`, running clang-tidy on the project's own files without a false pass (a database it can load, a CMake tree not yet built, compiler warnings), running clang-format (`.clang-format-ignore` and `git clang-format`, scripts that write formatted text), a project's own wrapper script, warnings, sanitizers, bringing them into existing code |

## Older standards

The defaults fit C++17 and newer. What needs C++20 stands in a section of its own, which Claude skips
when your build files or rules say C++17. It does not raise the standard of a project.

## What the plugin executes

Nothing runs automatically: there are no hooks and no MCP servers. The skill ships one helper
script, which Claude invokes through `${CLAUDE_SKILL_DIR}/scripts/` when it runs clang-tidy:

| Script | What it does | Runtime |
| ------ | ------------ | ------- |
| `tidy_check.py` | Runs clang-tidy on the project's own translation units from `compile_commands.json` (or on the ones named with `--file`, which must be among them), after checking every entry of the database, verifying the configuration and listing the enabled checks, and sorts each diagnostic by its real path into the project's files and the rest. Exit 0 passed, 1 violations, 2 the check could not be run (no database or one clang-tidy cannot load, a response file not built yet, a file it cannot analyse, an empty selection, no configuration or an invalid one, a compiler error, an output line it cannot place, no clang-tidy, an internal error); 2 is never a pass, and it wins over 1. `--self-test` tests it; `--self-test --e2e` also runs a real clang-tidy on a small project in a temporary directory. | Python 3.10+, standard library only; runs the clang-tidy you name |

It never passes clang-tidy an option that writes files (`--fix`, `--export-fixes`), runs no shell,
writes nothing outside the temporary directory of its self-test, and installs nothing. Claude may
also run your project's own build and `clang-format`, with the usual permission prompts.

## How the content was checked

Every C++ example in the references compiles with GCC 14 and Clang 18 at
`-std=c++20 -Wall -Wextra -Wpedantic -pedantic-errors` without a warning, except the examples marked
`BAD`. Every feature the skill calls C++23 was compiled in strict C++20 mode too: both compilers reject
them all except `[[assume]]`, and GCC also lets the `uz` suffix through. The `.clang-format` and
`.clang-tidy` samples pass `clang-format --dump-config` and `clang-tidy --verify-config` of LLVM
18.1.3. The `.clang-tidy` sample reports nothing in the examples of the references except the two
marked `BAD` that it is meant to catch (a view of a dying string, a view of a local), and the
statements in `tooling.md` about how clang-tidy 18 names headers, exits, treats a configuration
that does not parse or a database it cannot load, and names static members were measured with it, as
were those about clang-format 18 and `.clang-format-ignore`. The CMake statements were measured with
CMake 3.28.3, Ninja 1.11.1, Clang 18 and GCC 14, and the shell examples ran with bash 5.2 and GNU
grep, findutils and xargs on Ubuntu 24.04. `tidy_check.py --self-test --e2e` passes with
clang-tidy 18.1.3 on Linux, and its other checks on Python 3.12 (Linux) and 3.13 (Windows); undoing
any of its 1.2.0 fixes makes a check of the self-test fail.
The examples about lifetime and threads also ran: `Join` over a view that makes its strings and the
dangling loop over a temporary owner under AddressSanitizer, and `Heartbeat` with a `send` that throws,
an empty `send` and a stop while it waits, under AddressSanitizer and ThreadSanitizer.

## Sources

- [C++ Core Guidelines](https://isocpp.github.io/CppCoreGuidelines/), edition of 14 June 2026 (MIT-style
  license). Rules are cited by ID.
- [Google C++ Style Guide](https://google.github.io/styleguide/cppguide.html) (CC BY 3.0), the source of
  the naming and layout defaults. Nothing is copied from its text.
- The C++20 status pages of [libstdc++](https://gcc.gnu.org/onlinedocs/libstdc++/manual/status.html),
  [libc++](https://libcxx.llvm.org/Status/Cxx20.html) and [Clang](https://clang.llvm.org/cxx_status.html).

## Versioning

SemVer per [RELEASES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/RELEASES.md);
release notes in [CHANGELOG.md](CHANGELOG.md). How this plugin fits the wider set:
[docs/DEPENDENCIES.md](https://github.com/SyukPublic/ai-dev-toolkit/blob/main/docs/DEPENDENCIES.md).
