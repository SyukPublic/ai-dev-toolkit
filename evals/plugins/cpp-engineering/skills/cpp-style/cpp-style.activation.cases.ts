import type { WorkflowCase } from "../../../../src/index.js";

/**
 * Trigger (activation) suite for cpp-engineering:cpp-style. Workflow tier: each case runs in the
 * assembled workspace, where every plugin's skills are on disk, so the skill competes with
 * dpdk-dataplane-engineering for C++ prompts. Positives are `indicative`; a false activation fails.
 *
 * The negatives are the near-misses the description names: C++ words are in all of them, but the
 * question is about the DPDK hot path, about the linker, or about C.
 */
export const activationCases: WorkflowCase[] = [
  {
    kind: "activation",
    name: "cpp-style engages on writing a C++ class",
    prompt:
      "Write me a small C++20 class for an in-memory LRU cache with string keys (header only). " +
      "It goes into a new project, GCC 13. Just give me the code in your reply.",
    skill: "cpp-style",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "cpp-style engages on an ownership question in a review",
    prompt:
      "In our C++ code base a reviewer wants every `const std::shared_ptr<Widget>&` parameter " +
      "replaced by `const Widget&`, and factories to return unique_ptr. Is that right, and how " +
      "would you write these interfaces?",
    skill: "cpp-style",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    // The DPDK skill owns this one.
    name: "near-miss negative — a DPDK drop diagnosis must NOT engage the C++ style skill",
    prompt:
      "Our C++ DPDK 24.11 forwarder loses packets above 8 Mpps: rx_nombuf climbs while imissed stays " +
      "at zero. The mempool has 8192 mbufs for 4 queues with 1024 descriptors. What is wrong?",
    skill: "cpp-style",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a CMake linker error must NOT engage the C++ style skill",
    prompt:
      "CMake configures our C++ project, but the link step fails with `undefined reference to " +
      "SSL_CTX_new`. find_package(OpenSSL REQUIRED) succeeds. What is missing in CMakeLists.txt?",
    skill: "cpp-style",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a plain C driver question must NOT engage the C++ style skill",
    prompt:
      "In a Linux kernel module written in C, should I allocate the per-device struct with " +
      "devm_kzalloc or kzalloc, and where do I free it when probe fails halfway?",
    skill: "cpp-style",
    shouldActivate: false,
    maxTurns: 4,
  },
];
