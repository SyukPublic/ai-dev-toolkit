/**
 * How the installed CLI ends a session the API does not answer, or one that starts an agent which the API does not answer,
 * and what the harness makes of it: no model and no account, only the real CLI against a local stub (stub-api.ts). Its fields
 * are nowhere promised, so an update of the SDK that changes them has to fail here and not in a ledger. About a minute.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JudgeError, llmJudge } from "../scoring/llm-judge.js";
import { runClaude, type Result, type RunOptions } from "./run-claude.js";
import { startStubApi, strings, type StubApi, type Turn } from "./stub-api.js";

// Under openrouter env.ts points every session at that service, so there is no stub to talk to.
const local = describe.skipIf(process.env.EVAL_BACKEND === "openrouter");

const look: Turn = { blocks: [{ text: "Let me look first." }, { name: "Glob", input: { pattern: "*.none" } }] };
/** What a judge can have written in full before it refuses. */
const verdict = JSON.stringify({ results: [{ practice: "a practice", passed: true, evidence: "q" }] });
const refusedVerdict: Turn = { text: verdict, stop: "refusal" };
const cutThenEmpty = Array<Turn>(8).fill({ cut: "Half of", empty: true });
const glob = { name: "Glob", input: { pattern: "*.none" } };
const report: Turn = { text: "The report." };
const reports: Turn = { blocks: [report, glob] };
const nothing: Turn = { blocks: [] };
const thinks: Turn = { blocks: [{ thinking: "I weigh it." }] };
const white: Turn = { text: "  \n " };
const plan = { text: "Which plan?" };
const hm = { thinking: "Hm." };
const cutAt = (stop: "max_tokens" | "model_context_window_exceeded", part?: string) => Array<Turn>(4).fill({ blocks: part ? [{ text: part }] : [], stop });
/** What the CLI writes itself at either limit. */
const SENTENCE = "API Error: Claude's response exceeded the 32000 output token maximum. To configure this behavior, set the CLAUDE_CODE_MAX_OUTPUT_TOKENS environment variable.";
const LIMIT = () => expect.stringMatching(/^API Error: Claude's response exceeded the \d+ output token maximum/);
const WINDOW = "API Error: The model has reached its context window limit.";
const whole: Partial<Result> = { isError: false, errorSubtype: undefined, silent: false, notices: [] };
const blankEnd: Partial<Result> = { isError: false, errorSubtype: "empty_final_message", notices: [] };
const atLimit: Partial<Result> = { isError: true, errorSubtype: "max_output_tokens", lastMessage: undefined };
/** Makes a matcher when the test runs. While the file loads there may be none: the collector of vitest-list.test.ts loads it without Vitest. */
type Later = () => object;
type Expected = Partial<Omit<Result, "text" | "notices">> & { text?: string | Later; notices?: (string | Later)[] };
/** What a row expects, with its matchers made: once per test. A field that is `undefined` stays, and is checked. */
const made = (expected: Expected): Record<string, unknown> => {
  const now = (value: unknown): unknown => (typeof value === "function" ? value() : Array.isArray(value) ? value.map(now) : value);
  return Object.fromEntries(Object.entries(expected).map(([field, value]) => [field, now(value)]));
};
interface Session {
  turns: Turn[];
  /** Attempts the CLI makes by itself after the first. */
  retries?: number;
  expected: Expected;
  /** What the reason has to say, a text being all of it; without it the session was measured. */
  why?: RegExp | string;
  /** The agents that it starts, by the name of their task: what each of them is answered. */
  agents?: Record<string, Turn[]>;
  opts?: RunOptions;
}
const SESSIONS: Record<string, Session> = {
  answer: { turns: [{ text: "An answer." }], expected: { isError: false, errorSubtype: undefined, text: "An answer." } },
  "answer that quotes an error": { turns: [{ text: "API Error: 529 Overloaded" }], expected: { isError: false, errorSubtype: undefined } },
  "answer at the second attempt": { turns: [{ status: 529 }, { text: "An answer." }], retries: 2, expected: { isError: false, errorSubtype: undefined, text: "An answer." } },
  "turn cap": { turns: [look, look, look], expected: { isError: true, errorSubtype: "error_max_turns", toolsUsed: ["Glob"] } },
  "token limit": { turns: [{ text: "Half of it", stop: "max_tokens" }, ...Array<Turn>(5).fill({ text: "more", stop: "max_tokens" })], expected: { isError: true, errorSubtype: "max_output_tokens" } },
  "the model refuses": { turns: [{ text: "No.", stop: "refusal" }], expected: { isError: true, errorSubtype: "refusal" } },
  "401": { turns: [{ status: 401 }], expected: { errorSubtype: "error", apiError: { status: 401, kind: "authentication_failed" } }, why: /^the API gave no answer \(401/ },
  "404": { turns: [{ status: 404 }, { status: 404 }], expected: { errorSubtype: "error", apiError: { status: 404, kind: "model_not_found" } }, why: /^the API gave no answer \(404/ },
  "429": { turns: [{ status: 429 }], expected: { errorSubtype: "error", apiError: { status: 429, kind: "rate_limit" } }, why: /^the API gave no answer \(429/ },
  "529": { turns: [{ status: 529 }], expected: { errorSubtype: "error", apiError: { status: 529, kind: "server_error" } }, why: /^the API gave no answer \(529/ },
  "529 in the middle": { turns: [look, { status: 529 }], expected: { errorSubtype: "error", apiError: { status: 529, kind: "server_error" }, toolsUsed: ["Glob"] }, why: /^the API gave no answer \(529/ },
  "no connection": { turns: [{ reset: true }], expected: { errorSubtype: "error", apiError: { kind: "server_error" } }, why: /^the API gave no answer \(no status/ },
  "cut off": { turns: [{ cut: "Half of" }, { cut: "Half of" }], expected: { errorSubtype: "error", apiError: { kind: "server_error" } }, why: /^the API gave no answer \(no status/ },
  // An end of its own, without any message on an error.
  "cut off, then empty": { turns: cutThenEmpty, expected: { errorSubtype: "error_during_execution", apiError: undefined, text: "" }, why: /^the session ended without an answer/ },
  // --- Whose words they are, and what the last message says. The CLI asks once more after an empty answer, and three times after the limit. ---
  "one answer": { turns: [report], expected: { ...whole, text: "The report.", lastMessage: "The report." } },
  empty: { turns: [nothing, nothing], expected: { ...blankEnd, silent: true, text: "" } },
  "white space": { turns: [{ text: "  \n " }, { text: "  \n " }], expected: { ...blankEnd, silent: true, lastMessage: "  \n " } },
  "only thinking": { turns: [thinks, thinks], expected: { ...blankEnd, silent: true, text: "" } },
  "empty, then a report": { turns: [nothing, report], expected: { ...whole, text: "The report.", lastMessage: "The report." } },
  "a report, then empty": { turns: [reports, nothing, nothing], expected: { ...blankEnd, silent: false, text: "The report.", lastMessage: "" } },
  "a report, then only thinking": { turns: [reports, thinks, thinks], expected: { ...blankEnd, silent: false, text: "The report.", lastMessage: "" } },
  "tools, then empty": { turns: [{ tools: [glob] }, nothing, nothing], expected: { ...blankEnd, silent: true, text: "", toolsUsed: ["Glob"] } },
  "the turn cap without a word": { turns: Array<Turn>(3).fill({ tools: [glob] }), expected: { isError: true, errorSubtype: "error_max_turns", silent: true, text: "" } },
  "the limit, with a part": { turns: cutAt("max_tokens", "Half."), expected: { ...atLimit, silent: false, text: "Half.\nHalf.\nHalf.\nHalf.", notices: [LIMIT] } },
  "the limit, without a word": { turns: cutAt("max_tokens"), expected: { ...atLimit, silent: true, text: "", notices: [LIMIT] } },
  "a report, then the limit": { turns: [reports, ...cutAt("max_tokens", "Half.")], opts: { maxTurns: 8 }, expected: { ...atLimit, silent: false, text: () => expect.stringMatching(/^The report\.\nHalf\.[^:]*$/), notices: [LIMIT] } },
  "the context window, with a part": { turns: cutAt("model_context_window_exceeded", "Half."), expected: { ...atLimit, silent: false, text: "Half.\nHalf.\nHalf.\nHalf.", notices: [WINDOW] } },
  "the context window, without a word": { turns: cutAt("model_context_window_exceeded"), expected: { ...atLimit, silent: true, text: "", notices: [WINDOW] } },
  "the limit, and the CLI goes on": { turns: [{ text: "Half of", stop: "max_tokens" }, { text: "it." }], expected: { ...whole, text: "Half of\nit.", lastMessage: "it." } },
  "a model that writes the sentence of the CLI": { turns: [{ text: `It said: ${SENTENCE}` }], expected: { ...whole, text: `It said: ${SENTENCE}`, lastMessage: `It said: ${SENTENCE}` } },
  // `result` holds the last block alone. The boundary is in the stream: it says where a message begins, and its blocks share its id.
  "a last message of two blocks": { turns: [reports, { blocks: [{ text: "Which plan?" }, { text: "I take the first." }] }], expected: { ...whole, text: "The report.\nWhich plan?\nI take the first.", lastMessage: "Which plan?\nI take the first." } },
  "one with thinking in between": { turns: [{ blocks: [{ text: "Which plan?" }, { thinking: "Hm." }, { text: "I take the first." }] }], expected: { ...whole, lastMessage: "Which plan?\nI take the first." } },
  "the same words before it": { turns: [{ blocks: [{ text: "I wait." }, glob] }, { blocks: [{ text: "Which plan?" }, { text: "I wait." }] }], expected: { ...whole, lastMessage: "Which plan?\nI wait." } },
  // What it says stays, also where `result` is blank because of its last block …
  "a last message that ends in thinking": { turns: [{ blocks: [plan, hm] }], expected: { ...whole, text: "Which plan?", lastMessage: "Which plan?" } },
  "a last message that ends in white space": { turns: [{ blocks: [plan, { text: "  \n " }] }], expected: { ...whole, text: "Which plan?\n  \n ", lastMessage: "Which plan?" } },
  "a decision, then thinking": { turns: [{ blocks: [plan, { text: "I take the first." }, hm] }], expected: { ...whole, lastMessage: "Which plan?\nI take the first." } },
  "empty, then a message that ends in thinking": { turns: [nothing, { blocks: [plan, hm] }], expected: { ...whole, lastMessage: "Which plan?" } },
  // … and what was said before it does not come in. In the last two nothing but the beginning of the message tells it from the one before:
  // the CLI reminds of an empty answer once, and it gives the words before the cut as the `result`, though the last message is empty.
  "a report, then white space": { turns: [reports, white, white], expected: { ...blankEnd, silent: false, lastMessage: "  \n " } },
  "empty, then cut words, then white space": { turns: [nothing, { ...plan, stop: "max_tokens" }, white], expected: { ...blankEnd, silent: false, lastMessage: "  \n " } },
  "empty, then cut words, then empty": { turns: [nothing, { ...plan, stop: "max_tokens" }, nothing], expected: { ...blankEnd, silent: false, text: "Which plan?", lastMessage: "" } },
  "evidence before a word": { turns: [{ tools: [glob] }], opts: { stopWhen: (p) => p.toolsUsed.includes("Glob") }, expected: { isError: false, errorSubtype: undefined, silent: true, text: "", lastMessage: undefined } },
  "the same in the middle": { turns: [look, ...cutThenEmpty], expected: { errorSubtype: "error_during_execution", apiError: undefined, text: "Let me look first.", toolsUsed: ["Glob"] }, why: /^the session ended without an answer/ },
};
const ask = (name: string): string => `stub session: ${name}`;

/** Starts an agent for this task; the CLI takes the background unless it is told otherwise. */
const agent = (name: string, more: object = {}) => ({ name: "Agent", input: { subagent_type: "general-purpose", description: "a part", prompt: ask(name), ...more } });
const started = (name: string): Turn => ({ tools: [agent(name)] });
const waitedFor = (name: string): Turn => ({ tools: [agent(name, { run_in_background: false })] });
const ends: Turn = { text: "The session ends." };
const refused: Turn = { status: 529 };
const noAnswer: Turn = { text: "No.", stop: "refusal" };
const endless = Array<Turn>(20).fill({ text: "more", stop: "max_tokens" });
const measured: Partial<Result> = { isError: false, errorSubtype: undefined, subagents: ["general-purpose"] };
/** Not measured because an agent was lost: how many of how many, and why each of them. */
const lost = (n: number, of: number, why = "server_error", after = "") => ({ why: `${n} of ${of} nested agents ended without a result: general-purpose (${why})${after}` });
/** What the session said and did stays. No status: nothing says it. */
const kept: Expected = { isError: true, errorSubtype: "error", apiError: { kind: "server_error" }, subagents: ["general-purpose"], text: () => expect.stringContaining("The session ends.") };
const unnamed: Expected = { ...kept, apiError: undefined };
const NESTED: Record<string, Session & Required<Pick<Session, "agents">>> = {
  "refused at once": { turns: [started("at once"), ends], agents: { "at once": [refused] }, expected: kept, ...lost(1, 1) },
  "refused after a part of its work": { turns: [started("part"), ends], agents: { part: [look, refused] }, expected: kept, ...lost(1, 1) },
  // The hook says nothing of an agent that ends so late.
  "refused after the first result of the session": { turns: [started("late"), ends], agents: { late: [{ ...look, afterMs: 3_000 }, refused] }, expected: kept, ...lost(1, 1) },
  "refused, and the session waits for it": { turns: [waitedFor("waited for"), ends], agents: { "waited for": [refused] }, expected: kept, ...lost(1, 1) },
  "refused with a 400 that has no kind": { turns: [started("400"), ends], agents: { 400: [{ status: 400 }] }, expected: unnamed, ...lost(1, 1, "cause not confirmed") },
  "answered at the second attempt": { turns: [started("second attempt"), ends], retries: 2, agents: { "second attempt": [refused, report] }, expected: measured },
  "quotes an error": { turns: [started("quotes"), ends], agents: { quotes: [{ text: "Agent terminated early due to an API error: API Error: 529 Overloaded" }] }, expected: measured },
  "quotes an error, and the session waits for it": { turns: [waitedFor("quotes, waited for"), ends], agents: { "quotes, waited for": [{ text: "Agent terminated early due to an API error: API Error: 529 Overloaded" }] }, expected: measured },
  "refused, and a new one succeeds": { turns: [waitedFor("first"), waitedFor("new"), ends], agents: { first: [refused], new: [report] }, expected: kept, ...lost(1, 2) },
  "refused beside another one in parallel": { turns: [{ tools: [agent("left"), agent("right")] }, ends], agents: { left: [{ ...look, afterMs: 500 }, refused], right: [report] }, expected: kept, ...lost(1, 2) },
  "whose own agent is refused": { turns: [started("above"), ends], agents: { above: [started("below"), report], below: [look, refused] }, expected: kept, ...lost(1, 2) },
  "whose own agent is refused, and both are waited for": { turns: [waitedFor("above, waited for"), ends], agents: { "above, waited for": [waitedFor("below, waited for"), report], "below, waited for": [look, refused] }, expected: kept, ...lost(1, 2) },
  // Neither a message nor the hook: the loss is certain and its cause is not.
  "in the background, whose own agent is waited for and refused late": {
    turns: [started("late above"), ends], agents: { "late above": [waitedFor("late below"), report], "late below": [{ ...look, afterMs: 3_000 }, refused] },
    expected: unnamed, ...lost(1, 2, "cause not confirmed"),
  },
  "that the model refuses, in the background": { turns: [started("refusal"), ends], agents: { refusal: [noAnswer] }, expected: measured },
  // Without the agent's own message this cannot be told from a technical error.
  "that the model refuses, in the foreground": { turns: [waitedFor("refusal, waited for"), ends], agents: { "refusal, waited for": [noAnswer] }, expected: unnamed, ...lost(1, 1, "cause not confirmed: invalid_request") },
  "whose prompt is too long": {
    turns: [started("too long"), ends], agents: { "too long": [{ status: 400, error: "prompt is too long: 250000 tokens > 200000 maximum" }] },
    expected: { ...kept, apiError: { kind: "invalid_request" } }, ...lost(1, 1, "invalid_request"),
  },
  "over its token limit": { turns: [started("limit"), ends], agents: { limit: endless }, expected: measured },
  // The CLI's sentence on it stood in the text of a session that ended well, where it could meet a gate.
  "over its token limit without a word": { turns: [started("silent limit"), ends], agents: { "silent limit": cutAt("max_tokens") }, expected: { ...measured, ...whole, text: () => expect.not.stringContaining("API Error"), notices: [LIMIT] } },
  // In the background: the words of an agent that is waited for are not in the stream.
  "that speaks for a session that does not": { turns: [started("speaks"), ...Array<Turn>(8).fill(nothing)], agents: { speaks: [report] }, expected: { ...measured, ...blankEnd, silent: true, text: "The report.", lastMessage: "" } },
  // A second result: the first one was the question.
  "that ends after the answer, and the session has nothing to add": {
    turns: [started("after the answer"), plan, nothing, nothing], agents: { "after the answer": [{ ...report, afterMs: 3_000 }] },
    expected: { ...measured, ...blankEnd, silent: false, text: "Which plan?\nThe report.", lastMessage: "" },
  },
  "refused, and the session ends with a blank message": { turns: [waitedFor("before a blank"), nothing, nothing], agents: { "before a blank": [refused] }, expected: { ...kept, text: () => expect.any(String) }, ...lost(1, 1) },
  "that the CLI speaks for, and the model writes the same": { turns: [waitedFor("quoted limit"), { text: SENTENCE }], agents: { "quoted limit": cutAt("max_tokens") }, expected: { ...measured, ...whole, text: SENTENCE, lastMessage: SENTENCE } },
  // Beside an end of the session itself. Its own error goes first; the cap and the limit do not.
  "refused, like the session": {
    turns: [waitedFor("both"), refused], agents: { both: [refused] },
    expected: { errorSubtype: "error", apiError: { status: 529, kind: "server_error" } }, why: /^the API gave no answer \(529/,
  },
  "refused, and the model refuses the session": { turns: [waitedFor("before a refusal"), noAnswer], agents: { "before a refusal": [refused] }, expected: { isError: true, errorSubtype: "refusal" } },
  "refused, and the session meets its turn cap": {
    turns: [waitedFor("before the cap"), look, look], opts: { maxTurns: 3 }, agents: { "before the cap": [refused] },
    expected: { ...kept, text: () => expect.any(String) }, ...lost(1, 1, "server_error", "; the session itself ended with error_max_turns"),
  },
  "refused, and the session meets its token limit": {
    turns: [waitedFor("before the limit"), ...endless], agents: { "before the limit": [refused] },
    expected: { ...kept, text: () => expect.any(String) }, ...lost(1, 1, "server_error", "; the session itself ended with max_output_tokens"),
  },
  // `stopWhen` protects a run that it has ended, and no other.
  "refused, and then the evidence is in": {
    turns: [waitedFor("before the evidence"), look, ends], opts: { stopWhen: (p) => p.toolsUsed.includes("Glob") }, agents: { "before the evidence": [refused] },
    expected: { ...measured, toolsUsed: ["Agent", "Glob"] },
  },
  "refused, and the evidence would be another agent": {
    turns: [started("not the one"), ends], opts: { stopWhen: (p) => p.subagents.includes("Explore") }, agents: { "not the one": [refused] }, expected: kept, ...lost(1, 1),
  },
};

local("the end of a real session", () => {
  const savedEnv = { ...process.env };
  const ended: Record<string, Result> = {};
  let dir = "";
  let api: StubApi;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "eval-ends-"));
    const cwd = join(dir, "project");
    mkdirSync(cwd);
    api = await startStubApi(
      // A session before its agents: its later requests hold their tasks as well.
      Object.fromEntries([...Object.entries(SESSIONS), ...Object.entries(NESTED)].flatMap(([name, s]) => [[ask(name), s.turns], ...Object.entries(s.agents ?? {}).map(([n, turns]) => [ask(n), turns])])),
      (body) => (strings(body.messages).some((t) => t.includes("strict, blind evaluator")) ? refusedVerdict : { text: "ok" }),
    );
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete process.env[k];
    Object.assign(process.env, {
      ANTHROPIC_BASE_URL: api.url,
      CLAUDE_CONFIG_DIR: join(dir, "config"),
      CLAUDE_CODE_OAUTH_TOKEN: "stub",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    });
    const waiting = [...Object.entries(SESSIONS), ...Object.entries(NESTED)];
    const worker = async () => {
      for (let next; (next = waiting.shift()); ) {
        const [name, { retries = 0, agents, opts }] = next;
        process.env.CLAUDE_CODE_MAX_RETRIES = String(retries); // runClaude copies the environment before it first waits
        ended[name] = await runClaude(ask(name), { model: "claude-haiku-4-5", cwd, maxTurns: agents ? 6 : 3, allowedTools: ["Glob"], ...opts });
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }, 300_000);

  afterAll(async () => {
    await api?.close();
    for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
    Object.assign(process.env, savedEnv);
    // Something that the CLI leaves behind holds the folder for seconds, under load for tens: probably its `tasklist`, the search for an open editor.
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 24, retryDelay: 200 });
  }, 90_000);

  test.each(Object.entries(SESSIONS))("%s", (name, { turns, expected, why }) => {
    const r = ended[name];
    const fields = Object.entries(made(expected));
    expect(r).toMatchObject(Object.fromEntries(fields.filter(([, value]) => value !== undefined)));
    for (const [field, value] of fields) if (value === undefined) expect(r[field as keyof Result], field).toBeUndefined();
    if (why) expect(r.measurementError).toMatch(why);
    else expect(r).toMatchObject({ measurementError: undefined, apiError: undefined });
    expect(r.metrics.durationMs).toBeGreaterThan(0);
    expect(api.requests(ask(name)).length).toBeGreaterThanOrEqual(Math.min(turns.length, 2));
  });

  test.each(Object.entries(NESTED))("an agent %s", (name, { agents, expected, why }) => {
    for (const [task, turns] of Object.entries(agents)) {
      expect(api.requests(ask(task)).length, `INCONCLUSIVE: the agent "${task}" never got that far`).toBeGreaterThanOrEqual(turns === endless ? 1 : turns.length);
    }
    const r = ended[name];
    if (typeof why === "object") expect(r.measurementError).toMatch(why);
    else expect(r.measurementError).toBe(why);
    expect(r).toMatchObject(made(expected));
    expect(r.apiError).toEqual(expected.apiError); // with a status only where the session itself was refused
  });

  test("a judge that refuses after a whole verdict gave none, and is asked twice", async () => {
    const error = await llmJudge("An output.", ["a practice"]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JudgeError);
    expect(error).toMatchObject({ message: expect.stringMatching(/^the judge refused: /), calls: 2 });
    expect((error as Error).message).toContain(verdict); // so it did reach the harness, and could have been read
  }, 60_000);
});
