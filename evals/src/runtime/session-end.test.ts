/**
 * How a session ended, on messages of the SDK. The rows of the first table are what the installed CLI (2.1.211) really
 * sent when a local stub played each failure; run-claude-end.test.ts asks the CLI again. The ends that it cannot be made
 * to show on demand are played here, by a stand-in for the SDK.
 */

import { beforeEach, describe, expect, test, vi } from "vitest";
import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";

const query = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));

import { runClaude, type RunOptions } from "./run-claude.js";
import { endingOf, namedIfBlank, type Ending, type SessionEnd } from "./session-end.js";

const thrown = "Error: Claude Code returned an error result";
const result = (over: object) => ({ type: "result", subtype: "success", is_error: false, stop_reason: "end_turn", result: "text", ...over }) as SDKResultMessage;
const refused = (over: object) => result({ is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", api_error_status: null, ...over });

describe("a request without an answer: nothing was measured, and the API is named", () => {
  test.each<[string, SessionEnd, object]>([
    ["400", { result: refused({ api_error_status: 400 }), error: "unknown" }, { status: 400, kind: "unknown" }],
    ["400, no credit", { result: refused({ api_error_status: 400 }), error: "billing_error" }, { status: 400, kind: "billing_error" }],
    ["400, too long", { result: refused({ api_error_status: 400, terminal_reason: "prompt_too_long" }), error: "invalid_request" }, { status: 400, kind: "invalid_request" }],
    ["401", { result: refused({ api_error_status: 401 }), error: "authentication_failed" }, { status: 401, kind: "authentication_failed" }],
    ["404", { result: refused({ api_error_status: 404 }), error: "model_not_found" }, { status: 404, kind: "model_not_found" }],
    ["429", { result: refused({ api_error_status: 429 }), error: "rate_limit" }, { status: 429, kind: "rate_limit" }],
    ["529", { result: refused({ api_error_status: 529 }), error: "server_error" }, { status: 529, kind: "server_error" }],
    ["no status: refused connection, reset, time-out", { result: refused({}), error: "server_error" }, { kind: "server_error" }],
    ["a status without a kind", { result: refused({ api_error_status: 500 }) }, { status: 500 }],
    ["a status beside the sign of a refusal", { result: refused({ api_error_status: 529, stop_reason: "refusal" }), error: "server_error" }, { status: 529, kind: "server_error" }],
  ])("%s", (_, end, api) => {
    const { subtype, failure, api: named } = endingOf({ ...end, thrown });
    expect({ subtype, api: named }).toEqual({ subtype: "error", api });
    expect(failure).toMatch(/^the API gave no answer \(/);
  });
});

test.each<[string, SessionEnd, string | undefined]>([
  ["a normal end", { result: result({}) }, undefined],
  ["a reply that quotes an error", { result: result({ result: "It says: API Error: 529 Overloaded" }) }, undefined],
  ["a request that a second attempt repaired", { result: result({ api_error_status: null }), error: undefined }, undefined],
  ["the turn cap", { result: result({ subtype: "error_max_turns", is_error: true, terminal_reason: "max_turns" }), thrown: "Error: Reached maximum number of turns (4)" }, "error_max_turns"],
  ["the turn cap, told by the exception alone", { thrown: "Error: Reached maximum number of turns (4)" }, "error_max_turns"],
  ["the same, as this SDK words it", { thrown: "Error: Claude Code returned an error result: Reached maximum number of turns (12)" }, "error_max_turns"],
  ["the token limit", { result: refused({ terminal_reason: "api_error" }), error: "max_output_tokens", thrown }, "max_output_tokens"],
  ["a refusal by the model, which the CLI calls an invalid request", { result: refused({ stop_reason: "refusal" }), error: "invalid_request", thrown }, "refusal"],
  ["a refusal by the model without `is_error`", { result: result({ stop_reason: "refusal" }) }, "refusal"],
])("something to judge: %s", (_, end, subtype) => {
  expect(endingOf(end)).toEqual(subtype === undefined ? {} : { subtype });
});

describe("any other end measured nothing, and does not blame the API", () => {
  test.each<[string, SessionEnd, string, RegExp]>([
    ["a broken stream and then an empty answer", { result: result({ subtype: "error_during_execution", is_error: true, errors: ["[ede_diagnostic] stop_reason=null"] }), thrown }, "error_during_execution", /without an answer: \[ede_diagnostic\]/],
    ["`is_error` and nothing else", { result: refused({ terminal_reason: "turn_setup_failed", result: "What now?" }), thrown }, "error", /does not know \(success, is_error true, terminal_reason turn_setup_failed, .*: What now\?/],
    ["an error that has no name", { result: refused({}), error: "unknown", thrown }, "error", /does not know/],
    ["another limit", { result: result({ subtype: "error_max_budget_usd", is_error: true, errors: ["over"] }), thrown }, "error_max_budget_usd", /does not know \(error_max_budget_usd, .*: over/],
    ["a subtype of a later SDK", { result: result({ subtype: "error_of_tomorrow", is_error: true }), thrown }, "error_of_tomorrow", /does not know/],
    ["the CLI was killed", { thrown: "Error: Claude Code process terminated by signal SIGKILL" }, "error", /broke off: .*SIGKILL/],
    ["no result", {}, "error", /without a result/],
    // The turn cap is known by the whole wording of the SDK, not by a phrase in it, and not against another sign.
    ["an exception that only mentions the cap", { thrown: "Error: Cannot read maximum number of turns from configuration" }, "error", /broke off: Error: Cannot read/],
    ["the same beside an error of the API", { thrown: "Error: 529 Overloaded while checking maximum number of turns", error: "server_error" }, "error", /broke off \(server_error\): Error: 529/],
    ["the cap and an error of the API", { thrown: "Error: Reached maximum number of turns (4)", error: "server_error" }, "error", /broke off \(server_error\): .*\(4\)$/],
    ["words before the cap", { thrown: "Error: 529 Overloaded. Reached maximum number of turns (4)" }, "error", /broke off/],
    ["words after the cap", { thrown: "Error: Reached maximum number of turns (4) while waiting for 529 Overloaded" }, "error", /broke off/],
    ["a cap without a number", { thrown: "Error: Reached maximum number of turns" }, "error", /broke off/],
    ["an exception after a good result", { result: result({}), thrown: "Error: exited with code 1" }, "error", /after the answer: .*code 1/],
  ])("%s", (_, end, subtype, why) => {
    const ending = endingOf(end);
    expect(ending).toEqual({ subtype, failure: expect.stringMatching(why) });
    expect(ending).not.toHaveProperty("api");
  });
});

test("a blank last message names a normal end, and no other", () => {
  for (const blank of ["", "  \n\t "]) {
    expect(namedIfBlank({}, blank)).toEqual({ subtype: "empty_final_message" });
    const others: Ending[] = [
      { subtype: "error_max_turns" }, { subtype: "max_output_tokens" }, { subtype: "refusal" }, { subtype: "error_during_execution", failure: "without an answer" },
      { subtype: "error", failure: "the API gave no answer", api: { status: 529 } }, { subtype: "error", failure: "1 of 1 nested agents ended without a result: general-purpose (server_error)", api: { kind: "server_error" } },
    ];
    for (const end of others) expect(namedIfBlank(end, blank)).toBe(end);
  }
  expect(namedIfBlank({}, "0")).toEqual({});
});

describe("runClaude", () => {
  const said = (text: string, over: object = {}, own: object = {}) => ({ type: "assistant", parent_tool_use_id: null, session_id: "s", message: { model: "m", content: [{ type: "text", text }], usage: { output_tokens: 7 }, ...own }, ...over });
  const synthetic = (over: object = {}) => said("API Error: 529 Overloaded", { error: "server_error", ...over }, { model: "<synthetic>" });
  const started = { type: "system", subtype: "init", session_id: "s", claude_code_version: "1" };
  const play = (messages: object[], error?: string) =>
    query.mockImplementation(async function* () {
      yield* messages;
      if (error !== undefined) throw new Error(error);
    });
  const run = (opts?: RunOptions) => runClaude("prompt", opts);
  beforeEach(() => void query.mockReset());

  test("a session that ends in an unknown way is not measured, keeps what it said and cost, and names no API", async () => {
    play([started, said("Half of it."), refused({ terminal_reason: "turn_setup_failed", result: "", duration_ms: 900, num_turns: 3, usage: { input_tokens: 5, output_tokens: 70 } })], thrown);
    const r = await run();
    expect(r).toMatchObject({ isError: true, errorSubtype: "error", text: "Half of it.", numTurns: 3, metrics: { durationMs: 900, inputTokens: 5, outputTokens: 70 } });
    expect(r.measurementError).toMatch(/does not know/);
    expect(r.apiError).toBeUndefined();
  });

  test("the error of an agent that the session started is not its own", async () => {
    play([started, said("Let me ask."), synthetic({ parent_tool_use_id: "t1" }), refused({}), ], thrown);
    expect(await run()).toMatchObject({ measurementError: expect.stringMatching(/does not know/), apiError: undefined });
    play([started, synthetic({ parent_tool_use_id: "t1" }), said("Done without it."), result({ result: "Done without it." })]);
    expect((await run()).measurementError).toBeUndefined();
  });

  test("an error that the session got over does not stay with it", async () => {
    play([started, synthetic(), said("The answer."), result({ result: "The answer." })]);
    expect(await run()).toMatchObject({ isError: false, errorSubtype: undefined, measurementError: undefined });
    play([started, synthetic(), said("Half of it."), refused({})], thrown);
    expect(await run()).toMatchObject({ measurementError: expect.stringMatching(/does not know/), apiError: undefined });
  });

  test("a session that breaks off without a word leaves its costs", async () => {
    query.mockImplementation(async function* () {
      yield started;
      await new Promise((resolve) => setTimeout(resolve, 40));
      throw new Error("killed");
    });
    const r = await run();
    expect(r).toMatchObject({ text: "", errorSubtype: "error", sessionId: "s", measurementError: expect.stringMatching(/broke off: Error: killed/) });
    expect(r.apiError).toBeUndefined();
    expect(r.metrics.durationMs).toBeGreaterThanOrEqual(30); // by the clock, since no result says it
  });

  test("a CLI that cannot be started is no session: the error of the SDK comes out as it is", async () => {
    play([], "spawn ENOENT");
    await expect(run()).rejects.toThrow(/^spawn ENOENT$/);
  });

  test("a fault of the harness is not taken for one of the session", async () => {
    play([started, said("Working."), { type: "assistant", parent_tool_use_id: null, message: { model: "m" } }, result({})]);
    await expect(run()).rejects.toThrow(TypeError);
    play([started, { ...said(""), message: { model: "m", content: [{ type: "tool_use", id: "t", name: "Read", input: {} }] } }, result({})]);
    await expect(run({ stopWhen: () => { throw new Error("a bug in a case"); } })).rejects.toThrow(/^a bug in a case$/);
  });

  // What the installed CLI cannot be made to send; the rest of the three facts is in run-claude-end.test.ts.
  describe("whose words they are", () => {
    const notice = "API Error: Claude's response exceeded the 32000 output token maximum.";
    const byCli = (over: object = {}) => said(notice, { error: "max_output_tokens", ...over }, { model: "<synthetic>", id: "c" });
    const own = (id: string, text: string) => said(text, {}, { id });
    const limit = refused({ result: notice });

    test("a result that stands in no message is the model's own word, and the last message", async () => {
      play([started, result({ result: "The answer." })]);
      expect(await run()).toMatchObject({ text: "The answer.", silent: false, lastMessage: "The answer.", errorSubtype: undefined });
      play([started, own("a", "Let me look."), result({ result: "The answer." })]);
      expect(await run()).toMatchObject({ text: "Let me look.\nThe answer.", silent: false, lastMessage: "The answer." });
    });

    test("a blank result keeps the words before it only if they surely belong to the last message", async () => {
      const begins = (id: string, parent_tool_use_id: string | null = null) => ({ type: "stream_event", parent_tool_use_id, event: { type: "message_start", message: { id } } });
      const asked = own("a", "Which plan?");
      const blank = { errorSubtype: "empty_final_message", lastMessage: "" };
      const cases: [object[], object][] = [
        [[begins("a"), asked], { errorSubtype: undefined, lastMessage: "Which plan?" }],
        [[asked], blank], // a stream that does not say where a message begins
        [[begins("a"), asked, begins("b")], blank],
        [[begins("a"), asked, begins("b", "t1")], { errorSubtype: undefined, lastMessage: "Which plan?" }], // that of an agent
      ];
      for (const [messages, expected] of cases) {
        play([started, ...messages, result({ result: "" })]);
        expect(await run()).toMatchObject({ ...expected, text: "Which plan?", silent: false, isError: false });
      }
    });

    test("a sentence of the CLI never is, not even as the result of a normal end", async () => {
      play([started, byCli(), result({ result: notice })]);
      expect(await run()).toMatchObject({ text: "", silent: true, isError: false, errorSubtype: "empty_final_message", lastMessage: "", notices: [notice] });
      play([started, own("a", "Half of"), byCli(), limit], thrown);
      expect(await run()).toMatchObject({ text: "Half of", silent: false, errorSubtype: "max_output_tokens", notices: [notice] });
    });

    test("a model that writes the same sentence is quoted, also beside an agent that got it from the CLI", async () => {
      play([started, byCli({ parent_tool_use_id: "t1" }), own("a", notice), result({ result: notice })]);
      expect(await run()).toMatchObject({ text: notice, silent: false, errorSubtype: undefined, lastMessage: notice, notices: [notice] });
    });

    test("a run without a verdict, or refused, keeps everything as it came", async () => {
      play([started, own("a", "Half of"), byCli(), refused({ api_error_status: 529, result: "API Error: 529" })], thrown);
      const lost = await run();
      expect(lost).toMatchObject({ text: `Half of\n${notice}\nAPI Error: 529`, measurementError: expect.any(String) });
      play([started, own("a", "No."), byCli({ error: "invalid_request" }), refused({ stop_reason: "refusal", result: notice })], thrown);
      const declined = await run();
      expect(declined).toMatchObject({ text: `No.\n${notice}`, errorSubtype: "refusal" });
      for (const r of [lost, declined]) for (const field of ["notices", "lastMessage"]) expect(r).not.toHaveProperty(field);
    });
  });

  test("stopped by the harness because the evidence is in: a normal end, whatever comes of tearing it down", async () => {
    const tool = said("", {}, { content: [{ type: "tool_use", id: "t", name: "Read", input: { file_path: "a" } }] });
    query.mockImplementation(async function* () {
      try {
        yield* [started, tool, synthetic(), refused({ api_error_status: 529 })];
      } finally {
        throw new Error("aborted");
      }
    });
    const r = await run({ stopWhen: (p) => p.filesRead.length > 0 });
    expect(r).toMatchObject({ isError: false, errorSubtype: undefined, measurementError: undefined, filesRead: ["a"], silent: true }); // no name for a blank end
    expect(r).not.toHaveProperty("lastMessage");
  });
});
