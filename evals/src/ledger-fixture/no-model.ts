/**
 * Stands in for `../tasks.js` and for the judge: no session is started. A reply says which case of which process it is
 * for, so a reply file can be held against the row that names it.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "vitest";
import { EVAL_ACTIVATION_MODEL } from "../config.js";
import { currentInvocationId } from "../run-id.js";
import type { Result } from "../runtime/run-claude.js";

export const replyOf = (invocation: string, nodeid: string): string => `${invocation} ${nodeid}`;

async function task(prompt: string): Promise<Result> {
  const { testPath, currentTestName } = expect.getState();
  await sleep(100); // so that parallel processes are at work together
  if (prompt === "die") throw new Error("the session died");
  return {
    text: replyOf(currentInvocationId(), `${testPath} > ${currentTestName}`),
    toolsUsed: [], subagents: [], filesRead: [],
    skillsAttempted: [], skillsLoaded: [], skillsFailed: [], skillFilesRead: [],
    numTurns: 1, isError: false, model: EVAL_ACTIVATION_MODEL,
    ...(prompt === "not measured" ? { isError: true, measurementError: "the time was up" } : {}),
    metrics: { durationMs: 1, inputTokens: 1, outputTokens: 1, toolCallCount: 0 },
  };
}
export const skillTask = task;
export const agentTask = task;
export const workflowTask = task;
