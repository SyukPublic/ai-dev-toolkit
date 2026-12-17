import type { WorkflowCase } from "../../../../src/index.js";

// The positive describes the situation in the prompt: the assembled workspace has no `.agent-work/`, and
// adding one would change what every other workflow case finds there.
export const cases: WorkflowCase[] = [
  {
    kind: "activation",
    name: "agent-work engages when a task has to be left for somebody else to continue",
    prompt:
      "Our project keeps its state in .agent-work/. I have to stop in the middle of the task " +
      "invoice-export and a colleague with a different AI tool takes over tomorrow. What do we have to " +
      "write down before I close this session, and where?",
    skill: "agent-work",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — summarising a chat for a ticket must NOT engage it",
    prompt:
      "Write a two-sentence status update for our ticket: the export endpoint is finished and the PDF " +
      "rendering starts on Monday.",
    skill: "agent-work",
    shouldActivate: false,
    maxTurns: 4,
  },
];
