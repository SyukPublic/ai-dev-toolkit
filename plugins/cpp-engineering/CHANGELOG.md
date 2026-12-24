# Changelog

## 1.2.1 - 2026-12-23

- `SKILL.md` points third-party dependencies in CMake (pinning a version and its hash, `FetchContent`,
  a dependency's options, `SYSTEM` and `EXCLUDE_FROM_ALL`) to `build-engineering:build-dependencies`,
  if it is installed. Nothing else changes: the description, and so when the skill engages, stay the
  same, and no plugin is required.

## 1.2.0 - 2026-12-23

A false pass in `tidy_check.py` fixed, and what clang-tidy, clang-format and the scripts around them
do when part of the work did not run. Measured with LLVM 18.1.3, CMake 3.28.3, Ninja 1.11.1, GCC 14
and bash 5.2 on Ubuntu 24.04.

- **Fix: `tidy_check.py` passed a run that clang-tidy made without the build's flags.** One
  `compile_commands.json` entry clang-tidy cannot read (no `command` or `arguments`, an unknown key, no
  `directory`) makes clang-tidy 18 drop the whole database, print "Running without flags." and exit 0
  when the files compile without flags; 1.1.0 reported `PASS`. The script now checks every entry as
  clang-tidy reads it (also an empty `directory`, which crashed clang-tidy, and an `arguments` list
  that does not start with the compiler, whose first flag clang-tidy dropped), and a run or a
  `--list-checks` that still reports a database it could not load is not checked (exit 2).
- **Fix: the output is read by the place of each line.** clang-tidy 18 quotes the source line under
  a diagnostic; a violation on a line with a literal such as `"Error while processing"` was reported
  as a run that did not complete (2) instead of a violation (1). Quoted source is skipped and
  clang-tidy's own messages count only at the start of a line. A diagnostic header without a check
  name (an unparsable nested `.clang-tidy`, with exit 0) is not checked.
- **Fix: compiler warnings.** A warning that the project's `WarningsAsErrors` raised keeps its check
  name and is a finding under `--errors`, no longer a compiler error; a warning that `-Werror` in the
  compile command made an error still is one.
- **Fix: an internal error exits 2.** An exception in one run is reported for that unit with its
  traceback and the other results are kept; any other exception ends with exit 2, where Python would
  have exited 1, the code for violations.
- `tidy_check.py` also: says to build first when a unit's command reads a response file that does not
  exist yet (CMake 3.28+ writes `<object>.modmap` during the build when it scans C++20 sources,
  CMP0155); reads a `command` by the platform's rules (Windows or POSIX quoting) without running it;
  runs a file once per compile command and resolves the header names of each against that command's
  directory. 2 wins over 1 whatever the order in which the parallel runs finish. `--self-test` now has
  86 checks, `--e2e` 20 more; each fix has its own case, and each case fails when its fix is undone.
- **Fix: static data members in the `.clang-tidy` sample.** clang-tidy 18 sorts a non-constant static
  member as a class member whatever its access, so `pending_count_`, named as the skill asks, was
  reported. `ClassMemberCase: lower_case` with `ClassMemberIgnoredRegexp:
  '^[a-z][a-z0-9]*(_[a-z0-9]+)*_$'` lets it pass and still reports a double or a leading underscore;
  the suffix of a static member stays with the review.
- `tooling.md`:
  - **`git clang-format` 18 empties a file listed in `.clang-format-ignore`** when it has a changed
    line (it takes the file's empty output and writes it), while `-i` and `--dry-run` skip the file and
    standard input formats it. How to choose the exclusion policy, and how a script that writes
    formatted text protects a non-empty original from an empty result.
  - A database clang-tidy can load; a CMake 3.28 tree configured but not built; why a database for GCC
    is no input for clang-tidy; `Checks: -*` removes the compiler's warnings and `WarningsAsErrors`
    enables nothing; reading the output by the place of a message.
  - `clang-format --dry-run --Werror` exits 1 for a difference and for a configuration it cannot use.
  - POSIX headers under `modernize-deprecated-headers`: keep `<signal.h>` for POSIX declarations,
    with a local exception naming the check where the project allows one.
  - New section "A project's own wrapper script": three results with 2 over 1; the generator inside
    `< <(...)` fails unseen, `pipefail` or not; grep's no match (1) against a read error (2); GNU
    xargs folds 1 and 2 into 123; one policy for symbolic links; a table of failure cases to test.
- Evals: four retrieval cases (the emptied ignored file, a wrapper that passes a partial list, a CMake
  tree not yet built, a static member reported as a variable). Haiku 5/5, 3/5, 2/5 and 3/5, sonnet
  3/3 on the three with haiku reds; every run reached `tooling.md`.

## 1.1.0 - 2026-12-22

Running clang-tidy without a false pass. Every statement about clang-tidy below was measured with
LLVM 18.1.3, now the reference version of the tooling samples.

- **Fix: the `.clang-tidy` sample's `HeaderFilterRegex: '(include|src)/'`** matched third-party
  headers (`.../src/project/build/_deps/lib/include/...`). It is gone from the file: which headers are
  the project's depends on how the run names them. With the relative `-I` paths meson writes, clang-tidy
  names a header relative to the build directory, so a filter anchored to the absolute root hides every
  diagnostic in the project's own headers. `tooling.md` explains both traps.
- **New `scripts/tidy_check.py`**, read-only, Python 3.10+ standard library: runs clang-tidy on the
  project's own translation units from `compile_commands.json`, verifies the configuration and lists
  the enabled checks first, and sorts every diagnostic by its real path. Exit 0 passed, 1 violations,
  2 the check could not run (no database, a requested file outside it or a header, an empty selection,
  no `.clang-tidy` or one that does not parse, no enabled or mandatory check, a compiler error, no
  clang-tidy).
  It never passes `--fix` or `--export-fixes`, runs no shell and installs nothing. `--self-test` (36
  checks) and `--self-test --e2e` (10 more against a real clang-tidy) test it.
- **Targeted starter set** in the `.clang-tidy` sample: narrowing, sizes, exception escape, dangerous
  casts, missing braces, naming, and the lifetime and class rules of the skill. The broad groups
  (`bugprone-*`, `clang-analyzer-*`, `concurrency-*`, `performance-*`) became an optional second step,
  one group at a time on representative files. The naming options are unchanged.
- `tooling.md`: how to confirm a configuration on the version in use (`--dump-config`,
  `--verify-config`, `--list-checks`, a planted violation) and what 18 does with one that does not
  parse (skips it, runs the default checks, exits 0); the project's own translation units as an
  explicit list; third-party include directories as system ones (meson `include_type: 'system'`);
  check, format and fix as three separate actions, with no global `--fix`; local `NOLINT` exceptions;
  `bugprone-exception-escape` and `FunctionsThatShouldNotThrow` for callbacks a C library calls.
- `SKILL.md`: clang-tidy runs through the script, and its exit 2 is reported as not run.

## 1.0.1 - 2026-12-18

Fixes from an external audit of 1.0.0. The defects in the examples were reproduced with GCC 14, under
AddressSanitizer or by a run that ended in `std::terminate`, before they were fixed, and the fixed
examples ran under AddressSanitizer and ThreadSanitizer.

- Two examples were wrong. `Join` in `cpp20-features.md` read a destroyed string when its range makes
  the strings (a `transform` view): the loop element is now `auto&&`. `Heartbeat` let an exception of
  `send` leave the thread function, which ends the program: it now catches at the thread boundary and
  hands the exception to its owner through `failure()`, and the text says what a blocking `send` does
  to the destructor.
- Borrows (`SKILL.md`, `ownership-and-errors.md`): a `span` or `string_view` returned by value does not
  keep its owner alive, so `for (auto& x : Load().items())` dangles unless `items()` returns a
  container; a borrow is never returned from a by-value parameter that owns; a parameter used during
  the call is safe only while the call does not invalidate it; naming `this` in a capture does not keep
  the object alive, and unregistering a callback must wait for a call in progress.
- `noexcept`: no longer "always" on moves and `swap`. Let the compiler infer it, check a hand-written
  one, make it conditional in a template; a forced `noexcept` over a member whose move can throw ends
  the program. The reason given for `std::vector` is corrected.
- Errors: one failure is reported one way, but another kind of failure (`std::bad_alloc`) may take the
  other. A thread function lets no exception out. Without exceptions, allocation failure needs a policy.
- Ranges: a stored `filter` pipeline does not promise to see later changes, `transform` runs on every
  read, `owning_view` needs a library with P2415R2, `ranges::dangling` explained. Coroutines: C++20 has
  `<coroutine>`, and a view passed by value is still a borrow.
- `CountNegative` counted in an `int`, which can overflow, and used an index it did not need: it now
  returns `std::ptrdiff_t` from `ranges::count_if`. Further corrections: `const shared_ptr<T>&` has a
  use (R.36), `double` can be sorted when no NaN occurs, the empty deleter of `unique_ptr` is usually
  free but not promised, the header example includes `<cstddef>`.
- Library table: `std::chrono` time zones and `utc_clock` from libstdc++ 13, `chrono::parse` from 14
  (was 14 for all), with links to the status pages. `std::format` in `SKILL.md` names the library
  versions.
- The references mark what needs C++20, and `SKILL.md` tells a C++17 project to skip it there too.
- Review checklist: project rules excuse style, never a defect; new rows for a range-`for` over a
  `transform` view, an exception leaving a thread and a hand-written `noexcept` move; shared data
  read only after `join()` needs no lock; a moved-from object may be assigned.
- Tooling: the naming configuration covers only part of the naming table (method names, the macro
  prefix), clang-tidy takes flags after `--` without a compile database, and which warnings find
  which dangling borrows.
- Scope: only the hot path of DPDK and similar code is left to its own rules; the configuration, tests
  and tools of such a project follow this skill. The description says so.
- A link between two reference files used `${CLAUDE_SKILL_DIR}`, which is replaced only in `SKILL.md`;
  it is relative now.
- A new eval case reviews a file with these traps: a `string_view` loop element over a `transform`
  view, a loop over the `span` of a temporary owner, an exception that escapes a thread and a
  `noexcept` move over a member that can throw. With → without the skill: `claude-sonnet-5` 3/3 → 1/3,
  `claude-haiku-4-5` 1/4 → 0/4. The case found a gap in the first draft of this release: two of five
  Sonnet reviews called the `jthread` loop correct and never looked at what it calls. `SKILL.md` now
  says that a correct `jthread` does not settle it, and lists termination among the defects; after
  that, 8 of 8 Sonnet reviews passed.
- The six earlier content cases pass on `claude-sonnet-5` in all 3 runs of each (two with the first
  draft of this release, one with the final text), the two "project rules win" cases included.
  Activation is unchanged in 3 runs: both C++ prompts engage the skill, and the DPDK, CMake and C near
  misses do not.

## 1.0.0 - 2026-12-17

Initial release.

- `cpp-style` skill: general style for modern C++, targeting C++20. The always-loaded `SKILL.md` holds
  the order of authority (the project's decisions, its tools, the surrounding code, then the defaults of
  the skill), the defaults for a project without rules, the border between C++20 and C++23 with a
  replacement for each feature, a review format and the closing checks. Five `references/` files are read
  on demand: `interfaces-and-types.md`, `ownership-and-errors.md`, `cpp20-features.md`,
  `review-checklist.md` and `tooling.md` (starting points for `.clang-format` and `.clang-tidy`).
- The rules cite the C++ Core Guidelines by ID. Naming and layout defaults follow the Google C++ Style
  Guide. Exceptions and range views are allowed, which that guide forbids; modules are left to a project
  decision.
- For a project on C++17 the skill leaves its C++20 section out, in code and in advice.
- No scripts, no hooks, no MCP servers, no dependencies.
- Measured with the six content cases of the marketplace's evals, without → with the skill:
  - `claude-sonnet-5`, 3 runs per case (5 for the review of a C++17 project): 16/18 → 20/20. Sonnet finds
    the planted defects and knows the border to C++23 by itself. What the skill adds is consistency: in a
    new project without rules, naming, `[[nodiscard]]` and the form of the error result now come out the
    same every time (1/3 → 3/3).
  - `claude-haiku-4-5`: the same new-project case 0/3 → 3/3, the review without project rules 0/3 → 2/3.
    In the review of a project with its own rules Haiku passed 6/6 without the skill and 4/5 with it: once
    it proposed to return a value where that project writes to an output pointer.
  - A draft did harm, and the evals caught it: with the skill, 4 of 9 Sonnet reviews of a C++17 project
    recommended `std::ranges`, without it none of 3. The C++20 rules then got a section of their own, and
    the skill ends with a check of the advice. After that none of 5 did so.
  - Activation on `claude-sonnet-5`: 6/6 C++ prompts engage the skill; 9/9 near misses (DPDK drops, a
    CMake linker error, a C kernel driver) do not.
