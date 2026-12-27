/** What each way of OpenRouter to give no answer becomes. The real client against a local server; no request leaves the machine. */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { Result } from "./run-claude.js";

type Reply = object | { http: number; error: object } | "reset" | "broken JSON";
const answer = (content: string | null, choice: object = {}, message: object = {}) => ({
  choices: [{ index: 0, finish_reason: "stop", native_finish_reason: "stop", message: { role: "assistant", content, refusal: null, ...message }, ...choice }],
  usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
});
const http = (status: number, error_type?: string) => ({ http: status, error: { code: status, message: `declined with ${status}`, ...(error_type && { metadata: { error_type } }) } });

/** A choice whose `message` is no object: the answer is broken, and says nothing of the model. */
const broken = (message?: unknown, choice: object = {}) => ({ ...answer(""), choices: [{ index: 0, finish_reason: "stop", ...(message !== undefined && { message }), ...choice }] });
const blank: Partial<Result> = { isError: false, errorSubtype: "empty_final_message", silent: true };
const atLimit: Partial<Result> = { isError: false, errorSubtype: "max_output_tokens" };
const NO_MESSAGE = /^the service returned a choice without a message$/;

/** name → [the replies in their order, the last one again and again; what comes of it; how often it was asked]. */
const measured: Record<string, [Reply[], Partial<Result>, number]> = {
  "an answer": [[answer("Use std::span.")], { isError: false, errorSubtype: undefined, text: "Use std::span." }, 1],
  "an answer in which the model says no": [[answer("I can't help. content_filter, API Error: 529")], { isError: false, errorSubtype: undefined }, 1],
  "a blank and then an answer": [[answer(""), answer("Here.")], { isError: false, errorSubtype: undefined, text: "Here." }, 2],
  "a broken attempt and then an answer": [[answer("", { finish_reason: "error", error: { code: 502, message: "gone" } }), answer("Here.")], { isError: false, errorSubtype: undefined, text: "Here." }, 2],
  "one attempt without a usage": [[answer(""), { ...answer(""), usage: undefined }, answer("Here.")], { isError: false, errorSubtype: undefined, text: "Here." }, 3],
  "a blank and then a refusal": [[answer(""), answer(null, {}, { refusal: "No." })], { isError: true, errorSubtype: "refusal" }, 2],
  // No word after three attempts, in answers that are whole by their structure: the last one decides, and nobody is blamed.
  "blank to the end": [[answer("")], { ...blank, text: "" }, 3],
  "null to the end": [[answer(null)], { ...blank, text: "" }, 3],
  "white space to the end": [[answer(" \n ")], blank, 3],
  "tool calls and no word": [[answer(null, { finish_reason: "tool_calls" }, { tool_calls: [{ id: "t", type: "function", function: { name: "f", arguments: "{}" } }] })], blank, 3],
  "no choices and then blank to the end": [[{ choices: [] }, answer("")], blank, 3],
  "broken and then blank to the end": [[broken(), answer("")], blank, 3],
  "the limit and then blank to the end": [[answer("", { finish_reason: "length" }), answer("")], blank, 3],
  "the token limit": [[answer("Half of", { finish_reason: "length" })], { ...atLimit, silent: false, text: "Half of" }, 1],
  "a blank and then the token limit": [[answer(""), answer("Half of", { finish_reason: "length" })], { ...atLimit, silent: false, text: "Half of" }, 2],
  "the token limit without a word": [[answer("", { finish_reason: "length" })], { ...atLimit, silent: true, text: "" }, 3],
  "the same with null": [[answer(null, { finish_reason: "length" })], { ...atLimit, silent: true, text: "" }, 3],
  "blank and then the limit without a word": [[answer(""), answer(""), answer("", { finish_reason: "length" })], { ...atLimit, silent: true }, 3],
  "broken and then an answer": [[broken(), answer("Here.")], { isError: false, errorSubtype: undefined, silent: false, text: "Here." }, 2],
  "a refusal in its own field": [[answer(null, { finish_reason: "content_filter" }, { refusal: "I can't help with that." })], { isError: true, errorSubtype: "refusal", text: "I can't help with that." }, 1],
  "the same with a normal finish": [[answer(null, {}, { refusal: "I can't help with that." })], { isError: true, errorSubtype: "refusal" }, 1],
  "the same, and the provider says so too": [[answer(null, { finish_reason: "content_filter", native_finish_reason: "refusal" }, { refusal: "No." })], { isError: true, errorSubtype: "refusal", text: "No." }, 1],
  "a refusal reported as an error": [[http(403, "refusal")], { isError: true, errorSubtype: "refusal" }, 1],
  "the same without a status": [[{ choices: [], error: { message: "declined", metadata: { error_type: "refusal" } } }], { isError: true, errorSubtype: "refusal" }, 1],
  "a refusal reported as an error inside a 200": [[answer("", { finish_reason: "error", error: http(403, "refusal").error })], { isError: true, errorSubtype: "refusal" }, 1],
};
const lost: Record<string, [Reply[], object | undefined, RegExp, number]> = {
  "400": [[http(400)], { status: 400 }, /\(400\): .*declined with 400/, 1],
  "401": [[http(401)], { status: 401 }, /\(401\)/, 1],
  "402": [[http(402)], { status: 402 }, /\(402\)/, 1],
  "403 without a type": [[http(403)], { status: 403 }, /\(403\)/, 1],
  "403 of a filter": [[http(403, "content_policy_violation")], { status: 403, kind: "content_policy_violation" }, /\(403, content_policy_violation\)/, 1],
  "404": [[http(404)], { status: 404 }, /\(404\)/, 1],
  "429": [[http(429, "rate_limit_exceeded")], { status: 429, kind: "rate_limit_exceeded" }, /\(429, rate_limit_exceeded\)/, 3],
  "503": [[http(503)], { status: 503 }, /\(503\)/, 3],
  "no connection": [["reset"], { kind: "connection" }, /\(no status, connection\)/, 3],
  "a body that is no JSON": [["broken JSON"], undefined, /^the request broke off: /, 1],
  "an error inside a 200": [[answer("Half of", { finish_reason: "error", error: { code: 502, message: "Upstream idle timeout" } })], { status: 502, kind: "provider_error" }, /\(502, provider_error\): Upstream idle timeout/, 1],
  "an error inside a 200 without a word on it": [[answer("Half of", { finish_reason: "error" })], { kind: "provider_error" }, /names no reason/, 1],
  "a filter behind an error inside a 200": [[answer("Half of", { finish_reason: "error", error: { code: 403, message: "flagged", metadata: { error_type: "content_policy_violation" } } })], { status: 403, kind: "content_policy_violation" }, /flagged/, 1],
  "broken to the end": [[answer("", { finish_reason: "error", error: { code: 502, message: "gone" } })], { status: 502, kind: "provider_error" }, /gone/, 3],
  "a blank and then no answer at all": [[answer(""), http(400)], { status: 400 }, /\(400\)/, 2],
  "an error in place of the choices": [[{ choices: [], error: { code: 502, message: "Provider returned error" } }], { status: 502, kind: "provider_error" }, /Provider returned error/, 3],
  "no choices and no reason": [[{ choices: [] }], undefined, /no choices, and no reason/, 3],
  "blank and then no choices": [[answer(""), answer(""), { choices: [] }], undefined, /no choices, and no reason/, 3],
  "a choice without a message": [[broken()], undefined, NO_MESSAGE, 3],
  "a message that is null": [[broken(null)], undefined, NO_MESSAGE, 3],
  "a message that is a string": [[broken("Use std::span.")], undefined, NO_MESSAGE, 3],
  "a message that is a list": [[broken(["Use std::span."])], undefined, NO_MESSAGE, 3],
  "no message at the token limit": [[broken(undefined, { finish_reason: "length" })], undefined, NO_MESSAGE, 3], // the limit is that of a message
  "blank and then broken": [[answer(""), answer(""), broken(null)], undefined, NO_MESSAGE, 3],
  // What names a cause goes first and keeps it.
  "broken, with an error": [[broken(null, { finish_reason: "error", error: { code: 502, message: "gone" } })], { status: 502, kind: "provider_error" }, /gone/, 3],
  "broken, with a filter": [[broken(null, { finish_reason: "content_filter" })], { kind: "content_filter" }, /content filter held the answer back/, 3],
  "broken, and the provider's word": [[broken(null, { native_finish_reason: "refusal" })], undefined, /contradict/, 3],
  "a filter: SAFETY": [[answer("", { finish_reason: "content_filter", native_finish_reason: "SAFETY" })], { kind: "content_filter" }, /content filter held the answer back \(SAFETY\)/, 3],
  // `native_finish_reason` is the raw word of one provider. No contract says what `refusal` means in it, so alone it proves nothing.
  "only the provider's word, and a filter": [[answer("", { finish_reason: "content_filter", native_finish_reason: "refusal" })], { kind: "content_filter" }, /content filter held the answer back \(refusal\)/, 3],
  "only the provider's word, and a normal finish": [[answer("Half of", { native_finish_reason: "refusal" })], undefined, /contradict.*finish_reason stop, native_finish_reason refusal/, 1],
  "only the provider's word, and no text": [[answer("", { native_finish_reason: "refusal" })], undefined, /contradict/, 3],
  "only the provider's word, and the token limit": [[answer("Half of", { finish_reason: "length", native_finish_reason: "refusal" })], undefined, /contradict.*finish_reason length/, 1],
  "a refusal and an error of the service": [[answer("", { finish_reason: "error", error: { code: 502, message: "gone" } }, { refusal: "No." })], { status: 502, kind: "provider_error" }, /gone/, 3],
  "a refusal under the status of a failure": [[http(503, "refusal")], { status: 503, kind: "refusal" }, /\(503, refusal\)/, 3],
  "a filter that does not say whose it is": [[answer("Half of", { finish_reason: "content_filter", native_finish_reason: null })], { kind: "content_filter" }, /no word of the provider/, 1],
};

/** `error_type: "refusal"` inside a 200, under every kind of code, at both places where the service puts an error. */
const declined = (code: unknown) => ({ ...(code !== undefined && { code }), message: "declined", metadata: { error_type: "refusal" } });
for (const code of [undefined, 403, "403", 503, "503", "provider_failure", "403abc", " 403", "", null]) {
  const shown = code === undefined ? "no code" : `the code ${JSON.stringify(code)}`;
  const inChoice = answer("Half of", { finish_reason: "error", error: declined(code) });
  const onTop = { choices: [], error: declined(code) };
  if (code === undefined || code === 403 || code === "403") {
    measured[`a refusal with ${shown}, in the choice`] = [[inChoice], { isError: true, errorSubtype: "refusal", text: "Half of" }, 1];
    measured[`a refusal with ${shown}, on top`] = [[onTop], { isError: true, errorSubtype: "refusal" }, 1];
  } else {
    const api = { ...(typeof code === "number" && { status: code }), kind: "refusal" };
    const why = new RegExp(`^the API gave no answer \\(${JSON.stringify(code)}, refusal\\): declined$`);
    lost[`a refusal with ${shown}, in the choice`] = [[inChoice], api, why, 1];
    lost[`a refusal with ${shown}, on top`] = [[onTop], api, why, 3];
  }
}

describe("runOpenRouter", () => {
  const replies: Record<string, Reply[]> = Object.fromEntries([...Object.entries(measured), ...Object.entries(lost)].map(([name, [r]]) => [name, r]));
  const asked: Record<string, number> = {};
  const ended: Record<string, Result> = {};
  let server: Server;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const name = JSON.parse(raw).messages.at(-1).content;
        const all = replies[name];
        const reply = all[Math.min((asked[name] ??= 0), all.length - 1)];
        asked[name]++;
        if (reply === "reset") return void res.socket?.destroy();
        const status = typeof reply === "object" && "http" in reply ? reply.http : 200;
        // `retry-after-ms`: the client's own attempts after 429 and 503 would wait for a second or more
        res.writeHead(status, { "content-type": "application/json", "retry-after-ms": "10" });
        res.end(reply === "broken JSON" ? '{"choices": [' : JSON.stringify(status === 200 ? reply : { error: (reply as { error: object }).error }));
      });
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    vi.stubEnv("OPENROUTER_API_KEY", "stub");
    vi.stubEnv("OPENROUTER_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.resetModules(); // the address is read when the module is loaded
    const { runOpenRouter } = await import("./run-openrouter.js");
    await Promise.all(Object.keys(replies).map(async (name) => (ended[name] = await runOpenRouter(name))));
  }, 60_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    server?.closeAllConnections();
    await new Promise((done) => server?.close(done));
  });

  test.each(Object.entries(measured))("something to judge: %s", (name, [, expected, times]) => {
    expect(ended[name]).toMatchObject({ ...expected, measurementError: undefined, apiError: undefined });
    expect(asked[name]).toBe(times);
  });

  test.each(Object.entries(lost))("nothing measured: %s", (name, [, api, why, times]) => {
    expect(ended[name]).toMatchObject({ isError: true, errorSubtype: "error", measurementError: expect.stringMatching(why) });
    expect(ended[name].apiError).toEqual(api);
    expect(ended[name].text).not.toBe("");
    expect(asked[name]).toBe(times);
  });

  test.each<[string, number, number]>([
    ["an answer", 5, 7],
    ["a broken attempt and then an answer", 10, 14],
    ["a blank and then an answer", 10, 14],
    ["blank to the end", 15, 21],
    ["a choice without a message", 15, 21],
    ["broken and then an answer", 10, 14],
    ["no choices and then blank to the end", 10, 14],
    ["broken to the end", 15, 21],
    ["one attempt without a usage", 10, 14],
    ["a blank and then no answer at all", 5, 7],
    ["a blank and then a refusal", 10, 14],
    ["503", 0, 0], // the client's own attempts: nobody says what they cost
  ])("the tokens of all attempts are counted, as far as they are reported: %s", (name, inputTokens, outputTokens) => {
    expect(ended[name].metrics).toMatchObject({ inputTokens, outputTokens });
  });

  test("the tokens that the service reports beside an error are kept, and so is the half of the answer", () => {
    expect(ended["an error inside a 200"]).toMatchObject({ text: "Half of", metrics: { inputTokens: 5, outputTokens: 7 } });
  });
});
