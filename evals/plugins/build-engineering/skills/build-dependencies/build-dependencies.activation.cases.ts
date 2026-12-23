import type { WorkflowCase } from "../../../../src/index.js";

/**
 * Trigger (activation) suite for build-engineering:build-dependencies. Workflow tier: each case runs in
 * the assembled workspace, where every plugin's skills are on disk. Positives are `indicative`; a false
 * activation fails.
 *
 * The negatives are near-misses inside the same kind of project: a CMake C++ project and a Python
 * project with pyproject.toml, where the question is about code style, a compiler or linker error that is
 * not about where a dependency comes from, or DPDK. A CMakeLists.txt or a pyproject.toml must not be
 * enough to load the skill; the task decides.
 */
export const activationCases: WorkflowCase[] = [
  {
    kind: "activation",
    name: "build-dependencies engages on pinning a CMake dependency and checking the copy the build uses",
    prompt:
      "Our CMake project pulls a JSON library with FetchContent from a branch name. Pin it to tag v3.1.0 " +
      "with its SHA-256, and make sure the build really uses that copy and not one installed on the " +
      "machine. Show me the CMake.",
    skill: "build-dependencies",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "build-dependencies engages on making a venv setup script safe to rerun",
    prompt:
      "Our setup script deletes .venv and recreates it whenever the venv's python does not start. " +
      "Someone ran it with VENV pointing at the wrong directory and lost files. How should the script " +
      "decide what it may delete?",
    skill: "build-dependencies",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a C++ parameter-type question in a CMake project must NOT engage build-dependencies",
    prompt:
      "In our CMake C++20 project, should this function take std::string_view or const std::string&? " +
      "It only reads the text and passes it to a C API that needs a null-terminated string.",
    skill: "build-dependencies",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a Python typing review in a pyproject project must NOT engage build-dependencies",
    prompt:
      "Our project uses pyproject.toml with ruff and mypy --strict. Review the type hints of this " +
      "function: `def load(path, retries=3) -> dict:` — it returns parsed JSON or None when the file " +
      "is missing.",
    skill: "build-dependencies",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a linker error about a missing vtable must NOT engage build-dependencies",
    prompt:
      "Our CMake build fails at link time with \"undefined reference to `vtable for Widget'\". Widget " +
      "is our own class in src/widget.hpp. What is the usual cause?",
    skill: "build-dependencies",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a DPDK receive question must NOT engage build-dependencies",
    prompt:
      "rte_eth_rx_burst() keeps returning 0 on port 0 although the switch counters show packets " +
      "arriving. DPDK 25.11, ixgbe. How do I find out why?",
    skill: "build-dependencies",
    shouldActivate: false,
    maxTurns: 4,
  },
];
