import type { WorkflowCase } from "../../../../src/index.js";

// The positive gives the header of a reference spec in the prompt, because the assembled workspace
// has none on disk and a prompt that names a missing file measures how the model reacts to that.
export const cases: WorkflowCase[] = [
  {
    kind: "activation",
    name: "imported-spec engages when a reference spec's criteria have to be resolved",
    prompt:
      "Our spec SPEC-2026-03-05-climate.md starts with `Kind: reference | Source: " +
      "greenhouse-control-1-1 | Slice: E1` and lists only AC-K-001, AC-K-002 and AC-K-003 by ID. " +
      "I need to review the code against them. How do I get at what they actually require?",
    skill: "imported-spec",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — explaining acceptance criteria in general must NOT engage it",
    prompt:
      "Explain in general what makes an acceptance criterion testable, with two short examples.",
    skill: "imported-spec",
    shouldActivate: false,
    maxTurns: 4,
  },
];
