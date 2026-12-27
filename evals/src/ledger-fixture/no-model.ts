/**
 * Stands in for `../tasks.js` and `../runtime/run-claude.js`: no session is started. A reply says which case of which process
 * it is for, so a reply file can be held against the row that names it.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "vitest";
import { EVAL_ACTIVATION_MODEL, EVAL_CONFIG, IS_BASELINE } from "../config.js";
import { currentInvocationId } from "../run-id.js";
import type { Result } from "../runtime/run-claude.js";

export const replyOf = (invocation: string, nodeid: string): string => `${invocation} ${nodeid}`;

const blank = { isError: false, errorSubtype: "empty_final_message", lastMessage: "" };
const silent = { silent: true, text: "" };
/** How a session can end, by the prompt; session-end.ts and run-claude.ts make these of real ones. */
const refused = {
  isError: true, errorSubtype: "error", measurementError: "the API gave no answer (529, server_error): Overloaded",
  apiError: { status: 529, kind: "server_error" }, metrics: { durationMs: 205_000, inputTokens: 0, outputTokens: 0, toolCallCount: 0 },
};
export const ENDS: Record<string, Partial<Result>> = {
  "the API refuses": refused,
  "an agent is lost": {
    isError: true, errorSubtype: "error", measurementError: "1 of 1 nested agents ended without a result: general-purpose (server_error)",
    apiError: { kind: "server_error" }, subagents: ["general-purpose"], numTurns: 3, metrics: { durationMs: 7_000, inputTokens: 11, outputTokens: 13, toolCallCount: 1 },
  },
  "an unknown end": { isError: true, errorSubtype: "error", measurementError: "the session ended in a way the harness does not know" },
  "the model refuses": { isError: true, errorSubtype: "refusal" },
  "the model refuses after the skill": { isError: true, errorSubtype: "refusal", skillsAttempted: ["security"], skillsLoaded: ["security"] },
  "the turn cap": { isError: true, errorSubtype: "error_max_turns" },
  "nothing said or done": { ...blank, ...silent },
  "the limit before a word": { isError: true, errorSubtype: "max_output_tokens", ...silent },
  "tools and no word": { ...blank, ...silent, toolsUsed: ["Glob"], metrics: { durationMs: 1, inputTokens: 1, outputTokens: 1, toolCallCount: 1 } },
  "words and a blank end": { ...blank, silent: false, text: "A report, with evidence." },
  // The report of an agent stands in the text, and the session itself says nothing.
  "only an agent speaks": { ...blank, silent: true, text: "A report of the agent, with evidence.", toolsUsed: ["Agent"], subagents: ["general-purpose"], metrics: { durationMs: 1, inputTokens: 1, outputTokens: 1, toolCallCount: 1 } },
  "cut after a part": { isError: true, errorSubtype: "max_output_tokens", silent: false, text: "Half of it, with evidence." },
};
const endOf = (prompt: string): Partial<Result> | undefined => (prompt === `refused ${EVAL_CONFIG}` ? refused : ENDS[prompt]);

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
    ...endOf(prompt),
  };
}
/** The two that have a baseline say so of its result, as the real ones do. The other two never do, and refuse nothing: what then holds is record(). */
const withBaseline = async (prompt: string): Promise<Result> => ({ ...(await task(prompt)), ...(IS_BASELINE ? { definitionLeftOut: true } : {}) });
export const skillTask = withBaseline;
export const agentTask = withBaseline;
export const workflowTask = task;
export const runClaude = task;
