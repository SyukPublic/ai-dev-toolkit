/**
 * How the installed CLI ends a session the API does not answer, and what the harness makes of it: no model and no
 * account, only the real CLI against a local stub (stub-api.ts). Its fields are nowhere promised, so an update of the SDK
 * that changes them has to fail here and not in a ledger. About twenty seconds.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JudgeError, llmJudge } from "../scoring/llm-judge.js";
import { runClaude, type Result } from "./run-claude.js";
import { startStubApi, strings, type StubApi, type Turn } from "./stub-api.js";

// Under openrouter env.ts points every session at that service, so there is no stub to talk to.
const local = describe.skipIf(process.env.EVAL_BACKEND === "openrouter");

const look: Turn = { blocks: [{ text: "Let me look first." }, { name: "Glob", input: { pattern: "*.none" } }] };
/** What a judge can have written in full before it refuses. */
const verdict = JSON.stringify({ results: [{ practice: "a practice", passed: true, evidence: "q" }] });
const refusedVerdict: Turn = { text: verdict, stop: "refusal" };
const cutThenEmpty = Array<Turn>(8).fill({ cut: "Half of", empty: true });
interface Session {
  turns: Turn[];
  /** Attempts the CLI makes by itself after the first. */
  retries?: number;
  expected: Partial<Result>;
  /** What the reason has to say; without it the session was measured. */
  why?: RegExp;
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
  "the same in the middle": { turns: [look, ...cutThenEmpty], expected: { errorSubtype: "error_during_execution", apiError: undefined, text: "Let me look first.", toolsUsed: ["Glob"] }, why: /^the session ended without an answer/ },
};
const ask = (name: string): string => `stub session: ${name}`;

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
      Object.fromEntries(Object.entries(SESSIONS).map(([name, s]) => [ask(name), s.turns])),
      (body) => (strings(body.messages).some((t) => t.includes("strict, blind evaluator")) ? refusedVerdict : { text: "ok" }),
    );
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete process.env[k];
    Object.assign(process.env, {
      ANTHROPIC_BASE_URL: api.url,
      CLAUDE_CONFIG_DIR: join(dir, "config"),
      CLAUDE_CODE_OAUTH_TOKEN: "stub",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    });
    const waiting = Object.entries(SESSIONS);
    const worker = async () => {
      for (let next; (next = waiting.shift()); ) {
        const [name, { retries = 0 }] = next;
        process.env.CLAUDE_CODE_MAX_RETRIES = String(retries); // runClaude copies the environment before it first waits
        ended[name] = await runClaude(ask(name), { model: "claude-haiku-4-5", cwd, maxTurns: 3, allowedTools: ["Glob"] });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }, 120_000);

  afterAll(async () => {
    await api?.close();
    for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
    Object.assign(process.env, savedEnv);
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test.each(Object.entries(SESSIONS))("%s", (name, { turns, expected, why }) => {
    const r = ended[name];
    expect(r).toMatchObject(expected);
    if (why) expect(r.measurementError).toMatch(why);
    else expect(r).toMatchObject({ measurementError: undefined, apiError: undefined });
    expect(r.metrics.durationMs).toBeGreaterThan(0);
    expect(api.requests(ask(name)).length).toBeGreaterThanOrEqual(Math.min(turns.length, 2));
  });

  test("a judge that refuses after a whole verdict gave none, and is asked twice", async () => {
    const error = await llmJudge("An output.", ["a practice"]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JudgeError);
    expect(error).toMatchObject({ message: expect.stringMatching(/^the judge refused: /), calls: 2 });
    expect((error as Error).message).toContain(verdict); // so it did reach the harness, and could have been read
  }, 60_000);
});
