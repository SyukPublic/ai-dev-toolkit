---
name: cpp-style
description: "General style for modern C++, targeting C++20: naming, headers, function and class interfaces, ownership and lifetime, error handling, const/constexpr, concepts, span, ranges and std::format, basic concurrency, comments, .clang-format/.clang-tidy. Use whenever C++ code is written, extended, refactored, modernized or reviewed (.cpp, .cc, .h, .hpp), and for questions such as unique_ptr or shared_ptr, exceptions or error codes, how to pass a parameter, how to name things in C++, or whether a feature is C++20 or C++23, even if nobody says 'style'. The project's own rules come first. NOT for plain C, build-system and linker problems (CMake, Conan, vcpkg), choosing or setting up a test framework, software architecture, or the packet-processing hot path of DPDK and similar code, which has its own rules."
---

# C++ Style

Write C++ whose ownership, errors and intent can be read from the signatures, in the style the
project already has. Layout is the formatter's job; this skill covers what a formatter cannot
decide.

## Who decides

Take each question to the first level that answers it:

1. **The project's decisions**: coding rules in `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` or a
   style document, accepted decision records, compiler flags (`-fno-exceptions`), the standard set
   in the build files.
2. **The project's tools**: `.clang-format`, `.clang-tidy` (its `readability-identifier-naming`
   options are the naming rules).
3. **The code around the change**: this file first, then this module.
4. **The defaults below.**

Code that follows levels 1-3 is right, even where it differs from a default: do not report it, and
do not mix a default into it. No level makes undefined behaviour, a data race, a leak or a dangling
reference acceptable. Report those whoever approved them.

Where a narrower skill or rule set owns a path (a packet-processing hot path, real-time or
interrupt code), its rules win there over this skill: such code often bans allocation, exceptions
and locks. Only there: the configuration, tests and tools of the same project follow this skill.

## Before writing

- **Find the standard the code is compiled with**: `CMAKE_CXX_STANDARD`, `cxx_std_20`, `-std=`,
  `/std:`. If it is older than C++20, skip the section "With C++20" and what the references mark as
  C++20. Do not raise the standard on your own.
- **Read a neighbouring file** for naming, error handling, include order and file extensions.
- If you cannot see these, state the assumption in one line and go on.
- **Change only what the task needs.** Do not reformat, rename or modernize lines you would not
  touch otherwise; offer it as a separate change. Renaming a public identifier is an API change.

| Task | Read |
| --- | --- |
| Parameters, returns, classes, types, headers, comments | [references/interfaces-and-types.md](${CLAUDE_SKILL_DIR}/references/interfaces-and-types.md) |
| Ownership, views and lifetime, exceptions, result types | [references/ownership-and-errors.md](${CLAUDE_SKILL_DIR}/references/ownership-and-errors.md) |
| Concepts, ranges, `format`, `<=>`, threads, coroutines, modules; what each library supports | [references/cpp20-features.md](${CLAUDE_SKILL_DIR}/references/cpp20-features.md) |
| Review C++ code | [references/review-checklist.md](${CLAUDE_SKILL_DIR}/references/review-checklist.md) |
| Set up, change or run `.clang-format`, `.clang-tidy`, warnings, sanitizers, or a script that runs them | [references/tooling.md](${CLAUDE_SKILL_DIR}/references/tooling.md) |

Third-party dependencies in CMake (pinning a version and its hash, `FetchContent`, a dependency's
options, `SYSTEM` and `EXCLUDE_FROM_ALL`) are not this skill's subject: use
`build-engineering:build-dependencies` for them, if it is installed.

For a small edit the defaults below are enough.

## Defaults

Only for what levels 1-3 leave open. They fit C++17 and newer; what needs C++20 has its own section
below. IDs in parentheses are rules of the C++ Core Guidelines.

### Naming

| What | Form | Example |
| --- | --- | --- |
| Type, alias, concept, type template parameter | `PascalCase` | `FrameParser` |
| Function, method | `PascalCase` | `ParseFrame()` |
| Accessor, mutator | like the variable | `size()`, `set_limit()` |
| Variable, parameter, `struct` member | `snake_case` | `source_ip` |
| Data member of a `class` | `snake_case_` | `pending_frames_` |
| Constant with static storage, enumerator | `kPascalCase` | `kMaxFrameSize` |
| Namespace, file | `snake_case` | `frame_parser.h` |
| Macro | `ALL_CAPS` with the project's prefix | `GATEWAY_ASSERT` |

- A type that models a standard concept keeps the standard names: `begin`, `end`, `size`,
  `value_type`, `swap`.
- No type or scope prefixes (`strName`, `m_`, `C` for class) (NL.5). Put the unit in the name or,
  better, in the type: `std::chrono::milliseconds timeout`, not `int timeout`.

### Headers and files

- Every header has an `#ifndef` guard named after its path, such as `GATEWAY_FRAME_PARSER_H_` (SF.8).
  `#pragma once` only where the project already uses it.
- A header compiles on its own and includes what it uses (SF.11, SF.10). No `using namespace` and no
  unnamed namespace in it (SF.7, SF.21).
- Include order: own header, C and system, standard library, other libraries, project.
- Helpers of one `.cpp` file go into an unnamed namespace (SF.22).

### Interfaces

- **Parameters say what happens to the argument**: by value if cheap to copy, `const T&` to read,
  `T&` to modify, by value plus `std::move` to store a copy, `std::unique_ptr<T>` to take ownership,
  `T*` only for "may be absent, not owned" (F.16, F.17, R.32, F.60).
- Read text through `std::string_view`. Keep `const std::string&` where the callee needs a terminating
  zero.
- Return results, do not fill output parameters; return a small `struct` for several values
  (F.20, F.21). Do not `return std::move(local)` and do not return `const T` (F.48, F.49).
- Adjacent parameters of one type get swapped: use distinct types, an `enum class` instead of
  `bool`, or an options `struct` (I.24).
- `[[nodiscard]]` on a function whose result carries an error or is its only effect.

### Ownership and lifetime

- Every resource has an owner whose destructor releases it. No `new`, `delete`, `malloc` or bare
  handle in ordinary code (R.1, R.11). Prefer a plain object or a container; then `unique_ptr`;
  `shared_ptr` only where the last owner is really unknown (R.5, R.21).
- A raw pointer, a reference, an iterator, a `string_view`, a `span`, a range view of a named
  container and whatever a lambda captures by reference are **borrows**. Before you store, return or
  capture one, name the object that outlives its last use; a reallocation of a container ends it too.
  Returning a view of a local, of a by-value parameter or of a temporary is a bug.
- A view returned by value does not keep its owner alive: before C++23,
  `for (auto& x : Load().items())` dangles unless `items()` returns a container. Name the owner first.
- A range-`for` over elements made on the fly (an iterator or a view that yields `std::string` by
  value) declares the element `auto&&`, not a view type: `for (std::string_view s : names)` then views
  a string that is already destroyed.
- Lambdas that outlive the call (a thread, a stored callback) capture by value or by move, never
  `[&]`, and they name `this` explicitly (F.53, F.54). Naming `this` does not keep the object alive.

### Errors

- Use the project's mechanism. If there is none:
  - a broken precondition is a bug: assert, do not throw;
  - an expected outcome (not found, malformed input) is in the return type: `std::optional`, or a
    result type if the caller needs the reason;
  - a function that cannot do its job, a constructor included, throws a type derived from
    `std::exception` (E.2, C.42, E.14).
- Never report one failure two ways in one interface (a result and a throw). A different failure may
  take the other way: a parser that returns its errors still lets `std::bad_alloc` through. Throw by
  value, catch by `const&`, and catch only where you can handle, translate or stop the error (E.15,
  E.17). An empty `catch (...)` is a finding.
- Move operations and `swap` should not throw. Let the compiler infer `noexcept` (declare nothing, or
  `= default` at the first declaration), check every step of a hand-written one before you write it,
  and make it conditional in a template (C.66, C.85). A `noexcept` move over a member whose move can
  throw turns that throw into `std::terminate`. Also `noexcept` where a throw should end the program
  (E.12). Destructors never throw (E.16).

### Classes, values, templates

- `struct` for independent data, `class` for an invariant (C.2). Initialize members where they are
  declared (C.48).
- Declare none of the copy, move and destructor functions, or all of them (C.20, C.21).
- `explicit` on constructors callable with one argument, `override` on overriders, a base class
  destructor that is public virtual or protected non-virtual (C.46, C.128, C.35).
- `const` by default; `constexpr` where the value is known at compile time; no `const` or reference
  members in a type that should be assignable (Con.1, Con.5, C.12).
- `enum class`; `nullptr`; named casts only; no signed/unsigned mixing (Enum.3, ES.47, ES.49, ES.100).
- `auto` where the type is on the line or does not matter; spell it out where the reader needs it.
- A function used with one type is not a template. A named algorithm instead of a raw loop if it says
  more.
- `'\n'`, not `std::endl` (SL.io.50).

### Concurrency

- Keep the data and its mutex in one class; lock with `std::scoped_lock`, never `lock()`/`unlock()`
  (CP.50, CP.20). No callback and no I/O under a lock (CP.22).
- Every thread has an owner that joins it; never `detach()` (CP.26).
- No exception leaves a thread function: it ends the program, and so does calling an empty
  `std::function` there. A thread that calls anything that can throw (a callback, I/O, an allocation)
  catches at its top and hands the error to the owner, for example as a `std::exception_ptr`. Using
  `std::jthread` and a `stop_token` correctly does not settle this.
- `volatile` is not synchronization (CP.8). Use `std::atomic`, with the default memory order unless a
  comment explains a weaker one.

### Comments

- Say why, and what the code cannot say: units, ownership, thread safety, the lifetime a borrow
  needs. Do not repeat the code (NL.1, NL.2).

## With C++20

Skip this section if the project is compiled as C++17 or older.

- `std::span<const T>` for contiguous data that a function only reads (R.14).
- Designated initializers for an options `struct`: `Connect(host, {.retries = 5})`.
- Constrain every template parameter, with a standard concept if one fits (T.10, T.11).
- `std::ranges` algorithms on the container instead of iterator pairs. A view pipeline has about three
  steps, and it borrows its source.
- `std::format` for text instead of `printf` or a chain of `<<`, where the library has it
  (libstdc++ 13, libc++ 14).
- `operator<=>` and `operator==` with `= default` instead of hand-written comparisons. A hand-written
  `<=>` does not give you `==`.
- `std::jthread` with a `stop_token` instead of `std::thread` with a flag. Declare it as the last
  member, after everything its thread uses.
- `std::erase_if`, `map::contains`, `starts_with`, `std::ssize`, `std::cmp_less` instead of the older
  idioms.
- Coroutines only with a library the project has. Modules only by a project decision.

### What is not C++20

These look like C++20 and are C++23 or later. GCC and Clang accept some of them in C++20 mode with a
warning at most, so "it compiles" proves nothing; `-pedantic-errors` catches most.

| Do not use | In C++20 use |
| --- | --- |
| `string::contains`, `string_view::contains` | `text.find(x) != npos` (`map::contains`, `starts_with` and `ends_with` are C++20) |
| `std::expected` | the project's result type, or `std::variant<T, Error>` |
| `std::print`, `std::println` | `std::cout << std::format(...)` |
| `std::ranges::to`, `ranges::fold_left`, `ranges::contains` | iterator-pair constructor or `ranges::copy`; `std::accumulate`; `ranges::find` |
| `views::zip`, `enumerate`, `chunk`, `slide`, `join_with` | an index loop |
| `std::generator` | a callback, or a coroutine library the project has |
| `std::to_underlying`, `std::unreachable`, `std::byteswap` | `static_cast<std::underlying_type_t<E>>(e)`; a defensive throw or abort; shifts |
| `optional::and_then`, `transform`, `or_else` | `if (value)` |
| `std::move_only_function`, `mdspan`, `flat_map`, `stacktrace` | a template parameter or an interface; a project library |
| `std::format` of a whole container | format the elements |
| deducing `this`, `if consteval`, `1uz`, `[[assume]]`, `static operator()` | `std::is_constant_evaluated()`, `std::size_t{1}`, ordinary members |

## Review

Report in this order, each with `file:line`, the consequence, the fix, and the rule it rests on (the
project's rule, a Core Guidelines ID, or "default of this skill"):

1. **Defects**: undefined behaviour, dangling, leaks, races, lost errors, and an exception that ends
   the program (out of a thread function or through `noexcept`).
2. **Interface**: easy to misuse, hides ownership or errors.
3. **Style**: breaks a project rule, or a default where the project has none. One finding per
   pattern, not per line.

Leave out what the formatter fixes (one line: "run clang-format") and what levels 1-3 decide. Few
findings, or none, is a valid result. Do not fill the list with taste.

## Before you answer

Go through the code **and the advice** you are about to give, fixes in a review included:

- **Does every name exist in the project's standard?** For C++17 write `std::sort(v.begin(),
  v.end())`, not `std::ranges::sort(v)`; for C++20 compare with the table above. Do not offer the newer
  name as an alternative.
- **Does every signature follow the project's rules?** Where functions return a status and write to an
  output pointer, the fix does too. It does not return the value, throw, or rename.

Before you say it is done:

- Built with the project's warnings and without new ones; tests passed.
- `clang-format` ran on the changed lines and `clang-tidy` on the changed files, if the project
  has a configuration for them. If the project has a `.clang-format-ignore`, read
  references/tooling.md, "Running clang-format", before `git clang-format`: version 18 empties a
  changed file listed there. Run clang-tidy through `python3
  "${CLAUDE_SKILL_DIR}/scripts/tidy_check.py" -p <build-dir> --source-dir <dir> --file <changed.cpp>`
  (one `--source-dir` per own source directory): exit 2 means it did not run, not that it passed
  (references/tooling.md, "Running clang-tidy").
- If one of these did not run, say so. Do not present it as passed.

## Sources

- C++ Core Guidelines, edition of 14 June 2026: https://isocpp.github.io/CppCoreGuidelines/
- Google C++ Style Guide: https://google.github.io/styleguide/cppguide.html. The naming and layout
  defaults follow it. It is stricter elsewhere: it bans exceptions, range views and modules. A
  project that follows it has decided so, and level 1 applies.
- C++ reference: https://en.cppreference.com/
