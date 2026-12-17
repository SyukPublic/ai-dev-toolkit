# Changelog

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
