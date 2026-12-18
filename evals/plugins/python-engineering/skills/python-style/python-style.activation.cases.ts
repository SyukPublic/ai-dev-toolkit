import type { WorkflowCase } from "../../../../src/index.js";

/**
 * Trigger (activation) suite for python-engineering:python-style. Workflow tier: each case runs in the
 * assembled workspace, where every plugin's skills are on disk. Positives are `indicative`; a false
 * activation fails.
 *
 * The negatives are the near-misses the description names: Python words are in all of them but the
 * last, and the question is about packaging, about a library's API, or about TypeScript.
 */
export const activationCases: WorkflowCase[] = [
  {
    kind: "activation",
    name: "python-style engages on writing a Python class",
    prompt:
      "Write me a small Python 3.12 class for an in-memory LRU cache with string keys and a maximum " +
      "size. It goes into a new project. Just give me the code in your reply.",
    skill: "python-style",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "python-style engages on a typing and error-handling question in a review",
    prompt:
      "A reviewer on our Python service wants every `Optional[X]` replaced by `X | None` and every " +
      "`except Exception:` block removed. Is that right, and how should these parts look?",
    skill: "python-style",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a dependency conflict must NOT engage the Python style skill",
    prompt:
      "`uv sync` fails with 'No solution found when resolving dependencies: numpy>=2.1 and " +
      "tensorflow==2.15.0 are incompatible'. How do I get an environment that installs?",
    skill: "python-style",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a pandas API question must NOT engage the Python style skill",
    prompt:
      "In pandas, how do I compute a rolling 7-day mean of revenue per customer from a DataFrame " +
      "with the columns customer_id, date and revenue?",
    skill: "python-style",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a TypeScript error-handling question must NOT engage the Python style skill",
    prompt:
      "In our TypeScript service, should a function that can fail on user input return a Result " +
      "type or throw? We use strict mode and zod.",
    skill: "python-style",
    shouldActivate: false,
    maxTurns: 4,
  },
];
