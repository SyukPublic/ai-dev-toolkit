/**
 * Which nested agent was lost, and whether the API was the cause, on made-up messages of the SDK: what the installed CLI
 * does not show on demand, such as two agents that end in either order, signs that contradict each other and tasks that are
 * no agents. That the CLI sends these messages is measured in run-claude-end.test.ts and run-subagent.test.ts.
 */

import { describe, expect, test } from "vitest";
import type { SDKMessage, StopFailureHookInput } from "@anthropic-ai/claude-agent-sdk";
import { NestedAgents } from "./nested-agents.js";
import type { Ending } from "./session-end.js";

/** One thing the SDK reports; the tool call of agent `a` is `t-a` unless another is given. */
type Event = (nested: NestedAgents) => void;
const system = (msg: object): Event => (n) => n.message({ type: "system", session_id: "s", ...msg } as unknown as SDKMessage);
const start = (task: string, more: object = {}) =>
  system({ subtype: "task_started", task_id: task, tool_use_id: `t-${task}`, task_type: "local_agent", subagent_type: "worker", ...more });
const end = (task: string, status = "failed", more: object = {}) => system({ subtype: "task_notification", task_id: task, tool_use_id: `t-${task}`, status, ...more });
/** The agent's own message: an error of this name, and why it stopped. */
const says = (task: string, error?: string, stop_reason: unknown = error === undefined ? null : "stop_sequence", tool = `t-${task}`): Event =>
  (n) => n.message({ type: "assistant", parent_tool_use_id: tool, error, message: { stop_reason, content: [] } } as unknown as SDKMessage);
const hook = (task: string | undefined, error: string): Event => (n) => n.stopFailure({ hook_event_name: "StopFailure", agent_id: task, error } as StopFailureHookInput);
/** What an agent leaves that the API refused in the background. */
const refused = (task: string, error = "server_error") => [says(task, error), hook(task, error), end(task)];

const endOf = (events: Event[], session: Ending = {}, under?: string): Ending => {
  const nested = new NestedAgents();
  for (const event of events) event(nested);
  return nested.endOf(session, under);
};
const lost = (n: number, of: number, each: string, kind?: string): Ending => ({
  subtype: "error", failure: `${n} of ${of} nested agents ended without a result: ${each}`, ...(kind && { api: { kind } }),
});
const orders = <T>(xs: T[]): T[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders(xs.filter((_, j) => j !== i)).map((rest) => [x, ...rest])));

const ONE = lost(1, 1, "worker (server_error)", "server_error");
const OPEN = lost(1, 1, "worker (cause not confirmed)");

describe("which call ended, and how", () => {
  test.each<[string, Event[], Ending]>([
    ["no agent at all", [], {}],
    ["the API refuses it", [start("a"), ...refused("a")], ONE],
    ["a late end, of which the hook says nothing", [start("a"), says("a", "server_error"), end("a")], ONE],
    ["in the foreground, where only the hook names the cause", [start("a"), hook("a", "server_error"), end("a")], ONE],
    ["the first of two in parallel, which ends first", [start("a"), start("b"), ...refused("a"), end("b", "completed")], lost(1, 2, "worker (server_error)", "server_error")],
    ["the first of two in parallel, which ends last", [start("a"), start("b"), end("b", "completed"), ...refused("a")], lost(1, 2, "worker (server_error)", "server_error")],
    ["the second of them, which ends first", [start("a"), start("b"), ...refused("b"), end("a", "completed")], lost(1, 2, "worker (server_error)", "server_error")],
    ["the agent of an agent, whose own report arrives", [start("a"), start("b"), ...refused("b"), end("a", "completed")], lost(1, 2, "worker (server_error)", "server_error")],
    ["a new agent of the same type that succeeds replaces nothing", [start("a"), ...refused("a"), start("b"), end("b", "completed")], lost(1, 2, "worker (server_error)", "server_error")],
    ["it completes", [start("a"), says("a"), end("a", "completed")], {}],
    ["it completes after an attempt that failed", [start("a"), says("a", "server_error"), hook("a", "server_error"), says("a"), end("a", "completed")], {}],
    ["the session stops it", [start("a"), end("a", "stopped")], {}],
    ["no end", [start("a"), says("a", "server_error"), hook("a", "server_error")], {}],
    ["a task that is no agent", [start("a", { task_type: "local_bash" }), ...refused("a")], {}],
    ["a task without a type", [start("a", { task_type: undefined }), ...refused("a")], {}],
    ["signs and an end without a start", refused("a"), {}],
    ["the same beside an agent that completes", [start("b"), end("b", "completed"), ...refused("a")], {}],
    ["an error of the session itself", [start("a"), hook(undefined, "server_error"), end("a")], OPEN],
    ["two ends of one call: the last one counts, here a success", [start("a"), ...refused("a"), end("a", "completed")], {}],
    ["two ends of one call: the last one counts, here a failure", [start("a"), end("a", "completed"), ...refused("a")], ONE],
    ["an agent without a type, and an end that names no call", [start("a", { subagent_type: undefined }), hook("a", "server_error"), end("a", "failed", { tool_use_id: undefined })], lost(1, 1, "an agent without a type (server_error)", "server_error")],
    ["a last message without an error takes back the earlier one", [start("a"), says("a", "server_error"), says("a"), end("a")], OPEN],
  ])("%s", (_, events, expected) => expect(endOf(events)).toEqual(expected));

  test("each cause belongs to its own agent, whatever the order in which causes and ends arrive", () => {
    const events = [says("a", "rate_limit"), hook("a", "rate_limit"), end("a"), says("b", "server_error"), hook("b", "server_error"), end("b")];
    for (const order of orders(events)) {
      expect(endOf([start("a", { subagent_type: "Explore" }), start("b"), start("c"), ...order, end("c", "completed")]))
        .toEqual(lost(2, 3, "Explore (rate_limit), worker (server_error)"));
      // Nor does the type say whose cause it is.
      expect(endOf([start("a"), start("b"), ...order])).toEqual(lost(2, 2, "worker (rate_limit), worker (server_error)"));
    }
  });

  test("the agent under test is none of its own agents", () => {
    const events = [start("own", { subagent_type: "tested" }), ...refused("own"), start("a"), end("a", "completed")];
    expect(endOf(events, {}, "own")).toEqual({});
    expect(endOf([...events, start("b"), ...refused("b")], {}, "own")).toEqual(lost(1, 2, "worker (server_error)", "server_error"));
    expect(endOf(events)).toEqual(lost(1, 2, "tested (server_error)", "server_error")); // so there was something to leave out
  });
});

describe("one agent that is started twice", () => {
  const again = start("a", { tool_use_id: "t-2" });
  test.each<[string, Event[], Ending]>([
    ["the same call told again is one call, and its loss stays", [start("a"), ...refused("a"), start("a")], ONE],
    ["the same call told again, and a success", [start("a"), start("a"), end("a", "completed")], {}],
    ["a new call that succeeds does not make up for the lost one", [start("a"), says("a", "server_error"), end("a"), again, end("a", "completed", { tool_use_id: "t-2" })], lost(1, 2, "worker (server_error)", "server_error")],
    ["a new call that is lost does not take the success from the first", [start("a"), end("a", "completed"), again, says("a", "server_error", undefined, "t-2"), end("a", "failed", { tool_use_id: "t-2" })], lost(1, 2, "worker (server_error)", "server_error")],
    // The hook names the agent and not the call.
    ["a cause that could be of either is given to neither", [start("a"), end("a"), again, hook("a", "server_error"), end("a", "completed", { tool_use_id: "t-2" })], lost(1, 2, "worker (cause not confirmed)")],
    ["an end that could be of either, of which one then ends well: the other may be lost", [start("a"), again, says("a", "server_error", undefined, "t-2"), end("a", "failed", { tool_use_id: undefined }), end("a", "completed", { tool_use_id: "t-2" })], maybe(2, "worker (cause not confirmed)")],
    ["two agents under one tool call: what is said there is of neither", [start("a"), start("b", { tool_use_id: "t-a" }), says("a", "server_error"), end("a"), end("b", "completed", { tool_use_id: "t-a" })], lost(1, 2, "worker (cause not confirmed)")],
  ])("%s", (_, events, expected) => expect(endOf(events)).toEqual(expected));
});

/** The two calls of the agent `a`, and what may be said of them: by name, of a call nobody saw start, or of no call. */
const A = start("a");
const B = start("a", { tool_use_id: "t-2" });
const other = (status: string) => end("a", status, { tool_use_id: "t-2" });
const stranger = (status: string) => end("a", status, { tool_use_id: "t-x" });
const noCall = (status: string) => end("a", status, { tool_use_id: undefined });
const errorA = says("a", "server_error");
const atLeast = (n: number, of: number, each: string): Ending => ({ subtype: "error", failure: `at least ${lost(n, of, each).failure}` });
/** Nobody can say that one was lost, and nobody can say that none was. */
const maybe = (of: number, each: string, n = "1"): Ending => ({ subtype: "error", failure: `${n} of ${of} nested agents may have ended without a result: ${each}` });
/** The agent `a` again, by a start that does not say which call it is. */
const U = start("a", { tool_use_id: undefined });

describe("an end belongs to the call that it names", () => {
  test.each<[string, Event[], Ending]>([
    ["the success of a call without a start takes back no loss", [A, errorA, end("a"), other("completed")], ONE],
    ["the failure of a call without a start is no loss of this one", [A, end("a", "completed"), other("failed")], {}],
    ["nor does an earlier error of this one explain it", [A, errorA, end("a", "completed"), other("failed")], {}],
    ["the same beside two known calls that ended well", [A, B, end("a", "completed"), other("completed"), stranger("failed")], {}],
    ["the same beside two known calls of which one was lost", [A, B, errorA, end("a"), other("completed"), stranger("failed"), stranger("completed")], lost(1, 2, "worker (server_error)", "server_error")],
    ["an end that names no call is of the only one", [A, errorA, noCall("failed")], ONE],
    ["and the last one counts there too", [A, errorA, end("a"), noCall("completed")], {}],
    ["a call without an id takes the end that no other call can have", [start("a", { tool_use_id: undefined }), B, stranger("failed"), other("completed")], lost(1, 2, "worker (cause not confirmed)")],
  ])("%s", (_, events, expected) => expect(endOf(events)).toEqual(expected));
});

describe("another call of the agent that only its end tells of", () => {
  const api = hook("a", "server_error");
  const cap = hook("a", "max_output_tokens");
  test.each<[string, Event[], Ending]>([
    // The hook names the agent and not the call.
    ["the hook can be of either: the token limit, told last, does not excuse the known call", [A, api, end("a"), cap, stranger("failed")], OPEN],
    ["the hook can be of either: the API, told last, is not its cause", [A, cap, stranger("failed"), api, end("a")], OPEN],
    ["the same if the other call ended well", [A, api, end("a"), stranger("completed")], OPEN],
    ["what the known call said itself still counts", [A, errorA, end("a"), cap, stranger("failed")], ONE],
    ["and so does the refusal that it said itself", [A, says("a", "invalid_request", "refusal"), end("a"), api, stranger("failed")], {}],
    ["without another call the hook alone is enough, for the API", [A, api, end("a")], ONE],
    ["and for the token limit", [A, cap, end("a")], {}],
    ["an end that names no call can be of the other one too: it takes back no loss", [A, errorA, end("a"), noCall("completed"), stranger("completed")], ONE],
    ["nor does it make one certain", [A, end("a", "completed"), noCall("failed"), stranger("completed")], maybe(1, "worker (cause not confirmed)")],
    ["two such ends, and one call that they can be of", [A, end("a", "completed"), noCall("failed"), noCall("failed"), stranger("completed")], maybe(1, "worker (cause not confirmed)")],
    ["two such ends, and two of them", [A, B, noCall("failed"), noCall("failed"), stranger("completed")], maybe(2, "worker (cause not confirmed)", "one or more")],
    ["what is said under a tool call that two agents claim is of neither", [A, start("b"), errorA, end("a"), end("b", "failed", { tool_use_id: "t-a" })], lost(1, 2, "worker (cause not confirmed)")],
  ])("%s", (_, events, expected) => expect(endOf(events)).toEqual(expected));
});

describe("a start that does not name its call", () => {
  const doubt = maybe(1, "worker (cause not confirmed)");
  test.each<[string, Event[], Ending]>([
    ["two ends name two calls, and it can be the one that failed", [U, end("a"), stranger("completed")], doubt],
    ["the same in the other order", [U, stranger("completed"), end("a")], doubt],
    ["the causes that are known are of one of the two, so the row names none", [U, errorA, hook("a", "server_error"), end("a"), stranger("completed")], doubt],
    ["both failed: it was lost, whichever it is", [U, errorA, end("a"), stranger("failed")], OPEN],
    ["both ended well", [U, end("a", "completed"), stranger("completed")], {}],
    ["both ended well, one of them after a failure", [U, end("a"), stranger("completed"), end("a", "completed")], {}],
    ["the one that failed was refused by the model", [U, says("a", "invalid_request", "refusal"), end("a"), stranger("completed")], {}],
    ["one call is named: it is that one", [U, hook("a", "server_error"), end("a")], ONE],
    ["and its last end counts", [U, hook("a", "server_error"), end("a"), end("a", "completed")], {}],
    ["and what that call said is its own", [U, errorA, end("a")], ONE],
    ["also where the hook contradicts it", [U, says("a", "invalid_request", "refusal"), hook("a", "server_error"), end("a")], lost(1, 1, "worker (cause not confirmed: invalid_request and server_error and refusal)")],
    ["no call is named", [U, hook("a", "server_error"), noCall("failed")], ONE],
  ])("%s", (_, events, expected) => expect(endOf(events)).toEqual(expected));
});

/**
 * What can be known at all, found by trying: every call that the unnamed start can be, and every call that each unnamed end can
 * be of. A call is known by its start or by an end that names it. One rule is not logic but was decided: where several calls are
 * possible, an unnamed end takes back no `failed` that names its call.
 */
function everyReading(starts: (string | undefined)[], ends: [call: string | undefined, status: string][]): { fewest: number; most: number } {
  const seen = [...new Set(ends.flatMap(([call]) => (call && !starts.includes(call) ? [call] : [])))];
  const counts: number[] = [];
  for (const own of starts.includes(undefined) ? (seen.length ? seen : ["its own"]) : [""]) {
    const known = starts.map((call) => call ?? own);
    const calls = [...new Set([...known, ...seen])];
    const read = (i: number, last: Record<string, { failed: boolean; named: boolean }>): void => {
      if (i === ends.length) return void counts.push(known.filter((call) => last[call]?.failed).length);
      const [call, status] = ends[i];
      for (const of of call ? [call] : calls) {
        const stays = !call && calls.length > 1 && last[of]?.failed && last[of].named;
        read(i + 1, stays ? last : { ...last, [of]: { failed: status === "failed", named: call !== undefined } });
      }
    };
    read(0, {});
  }
  return { fewest: Math.min(...counts), most: Math.max(...counts) };
}

test.each<[string, (string | undefined)[]]>([
  ["one call", ["A"]], ["two calls", ["A", "B"]], ["the same two, started the other way round", ["B", "A"]],
  ["one start without a call", [undefined]], ["one start without a call before another", [undefined, "B"]], ["and after it", ["B", undefined]],
])("%s: every sequence of up to four ends says what can be known, and no more", (_, starts) => {
  const tool: Record<string, string> = { A: "t-a", B: "t-2", X: "t-x" };
  const calls = ["A", "B", "X", undefined];
  const ends = calls.flatMap((call) => ["failed", "completed"].map((status): [string | undefined, string] => [call, status]));
  const began = starts.map((call) => start("a", { tool_use_id: call && tool[call] }));
  const kinds = new Set<string>();
  const wrong: string[] = [];
  let tails: (typeof ends)[] = [[]];
  for (let length = 1; length <= 4; length++) {
    tails = tails.flatMap((tail) => ends.map((e) => [...tail, e]));
    for (const tail of tails) {
      const { fewest, most } = everyReading(starts, tail);
      const n = starts.length;
      const words =
        most === 0 ? undefined
        : fewest === 0 ? new RegExp(`^${most > 1 ? "one or more" : "(1|one or more)"} of ${n} nested agents may have ended`)
        : most === fewest ? new RegExp(`^${fewest} of ${n} nested agents ended`)
        : new RegExp(`^at least ${fewest} of ${n} nested agents ended`);
      const got = endOf([...began, ...tail.map(([call, status]) => end("a", status, { tool_use_id: call && tool[call] }))]);
      if (words ? !words.test(got.failure ?? "") : got.failure !== undefined) wrong.push(`${tail.map((e) => e.map((x) => x ?? "?").join(" ")).join(", ")}: ${fewest} to ${most}, got ${got.failure}`);
      kinds.add(got.failure?.replace(/\d/g, "") ?? "none");
    }
  }
  expect(wrong.slice(0, 5), `${wrong.length} wrong`).toEqual([]);
  expect(kinds.size).toBeGreaterThan(2); // so the reading tells something apart
});

describe("a `failed` that can be of either of two calls, whichever of them started first", () => {
  test.each<[string, Event[], Ending]>([
    ["the known loss and its cause stay, and there may be another", [errorA, end("a"), other("completed"), noCall("failed")], atLeast(1, 2, "worker (server_error)")],
    ["the same if the other call never ended", [errorA, end("a"), noCall("failed")], atLeast(1, 2, "worker (server_error)")],
    ["both are known to be lost: it adds nothing", [errorA, end("a"), says("a", "server_error", undefined, "t-2"), other("failed"), noCall("failed")], lost(2, 2, "worker (server_error) x2", "server_error")],
    ["both ended well after it: it was not the end of either", [noCall("failed"), end("a", "completed"), other("completed")], {}],
    ["both ended after it, one was lost: only that counts", [noCall("failed"), errorA, end("a"), other("completed")], lost(1, 2, "worker (server_error)", "server_error")],
    ["it is all that is known", [errorA, noCall("failed")], lost(1, 2, "worker (cause not confirmed)")],
    ["there are two of them", [noCall("failed"), noCall("failed")], atLeast(1, 2, "worker (cause not confirmed)")],
    ["the end of one belongs to the model, which is no loss", [says("a", "invalid_request", "refusal"), end("a"), other("completed"), noCall("failed")], maybe(2, "worker (cause not confirmed)")],
    ["a success that can be of either takes back no loss", [errorA, end("a"), noCall("completed")], lost(1, 2, "worker (server_error)", "server_error")],
  ])("%s", (_, events, expected) => {
    expect(endOf([A, B, ...events])).toEqual(expected);
    expect(endOf([B, A, ...events])).toEqual(expected);
  });

  test("the type of neither is made up", () => {
    const explore = start("a", { tool_use_id: "t-2", subagent_type: "Explore" });
    for (const starts of [[A, explore], [explore, A]]) expect(endOf([...starts, noCall("failed")])).toEqual(lost(1, 2, "Explore or worker (cause not confirmed)"));
  });

  test("in every sequence of up to four ends", () => {
    const names = ["A failed", "A completed", "B failed", "B completed", "? failed", "? completed"] as const;
    const events: Record<string, Event[]> = {
      "A failed": [errorA, end("a")], "A completed": [end("a", "completed")], "? failed": [noCall("failed")],
      "B failed": [says("a", "rate_limit", undefined, "t-2"), other("failed")], "B completed": [other("completed")], "? completed": [noCall("completed")],
    };
    let tails: string[][] = [[]];
    const seen = { lost: 0, none: 0 };
    for (let length = 1; length <= 4; length++) {
      tails = tails.flatMap((tail) => names.map((name) => [...tail, name]));
      for (const tail of tails) {
        const said = tail.flatMap((name) => events[name]);
        const got = endOf([A, B, ...said]);
        const about = tail.join(", ");
        expect(endOf([B, A, ...said]), about).toEqual(got);
        // A stranger takes the verdict from no run, gives it to none, and changes no confirmed cause.
        const beside = endOf([A, B, ...said.flatMap((e) => [stranger("completed"), e, stranger("failed")])]);
        expect([beside.failure !== undefined, beside.api], `${about}, with strangers`).toEqual([got.failure !== undefined, got.api]);
        // What is known of a call by name stays in the reason; and there is no loss without a `failed` that can be the last of a call.
        const last = (call: string) => Math.max(...tail.map((name, i) => (name.startsWith(call) ? i : -1)));
        const known = [["A", "server_error"], ["B", "rate_limit"]].filter(([call]) => tail[last(call)]?.endsWith("failed"));
        for (const [, cause] of known) for (const { failure } of [got, beside]) expect(failure, about).toContain(cause);
        const open = tail.some((name, i) => name === "? failed" && (last("A") < i || last("B") < i));
        expect(got.failure !== undefined, about).toBe(known.length > 0 || open);
        seen[got.failure ? "lost" : "none"]++;
      }
    }
    expect(seen.lost + seen.none).toBe(6 + 36 + 216 + 1296);
    expect(Math.min(seen.lost, seen.none)).toBeGreaterThan(100);
  });
});

const TECHNICAL = ["server_error", "overloaded", "rate_limit", "authentication_failed", "oauth_org_not_allowed", "billing_error", "model_not_found"];
/** What the stream says (error, stop_reason) and what the hook says → the words of the loss; `undefined`: not lost. */
describe("the cause of a call that failed", () => {
  type Row = [stream: [error?: string, stop?: unknown] | undefined, hook: string | undefined, words: string | undefined, kind?: string];
  const open = (words?: string) => `cause not confirmed${words ? `: ${words}` : ""}`;
  test.each<Row>([
    // 1. The signs contradict each other.
    [["server_error", "stop_sequence"], "rate_limit", open("rate_limit and server_error")],
    [["rate_limit", "stop_sequence"], "server_error", open("rate_limit and server_error")],
    [["invalid_request", "stop_sequence"], "server_error", open("invalid_request and server_error")],
    [["server_error", "refusal"], undefined, open("server_error and refusal")],
    [[undefined, "refusal"], "server_error", open("server_error and refusal")],
    [["max_output_tokens", "refusal"], undefined, open("max_output_tokens and refusal")],
    [["invalid_request", "refusal"], "rate_limit", open("invalid_request and rate_limit and refusal")],
    // 2. The end belongs to the model.
    [[undefined, "refusal"], undefined, undefined],
    [["unknown", "refusal"], undefined, undefined],
    [["invalid_request", "refusal"], undefined, undefined],
    [["invalid_request", "refusal"], "invalid_request", undefined],
    [[undefined, "refusal"], "invalid_request", undefined],
    [["max_output_tokens", "stop_sequence"], undefined, undefined],
    [undefined, "max_output_tokens", undefined],
    // 3. A technical name, from one source or from both.
    ...TECHNICAL.flatMap((name): Row[] => [[[name, "stop_sequence"], undefined, name, name], [undefined, name, name, name], [[name, null], name, name, name]]),
    [["unknown", "stop_sequence"], "server_error", "server_error", "server_error"],
    [["server_error", "stop_sequence"], "unknown", "server_error", "server_error"],
    [["invalid_request", "stop_sequence"], undefined, "invalid_request", "invalid_request"],
    [["invalid_request", "stop_sequence"], "invalid_request", "invalid_request", "invalid_request"],
    // 4. Nothing that is known.
    [undefined, undefined, open()],
    [undefined, "unknown", open()],
    [["unknown", "stop_sequence"], "unknown", open()],
    [[undefined, "stop_sequence"], undefined, open()],
    [undefined, "invalid_request", open("invalid_request")],
    [["invalid_request", undefined], undefined, open("invalid_request")],
    [["invalid_request", null], "invalid_request", open("invalid_request")],
    [["invalid_request", "end_turn"], undefined, open("invalid_request")],
    [["unknown", "stop_sequence"], "invalid_request", open("invalid_request")], // the value stands on another error than this one
    [[undefined, "stop_sequence"], "invalid_request", open("invalid_request")],
    [["error_of_tomorrow", "stop_sequence"], "error_of_tomorrow", open("error_of_tomorrow")],
  ])("stream %j, hook %j: %s", (stream, byHook, words, kind) => {
    const message = { type: "assistant", parent_tool_use_id: "t-a", error: stream?.[0], message: { stop_reason: stream?.[1], content: [] } };
    const events = [start("a"), ...(stream ? [(n: NestedAgents) => n.message(message as unknown as SDKMessage)] : []), ...(byHook ? [hook("a", byHook)] : []), end("a")];
    expect(endOf(events)).toEqual(words === undefined ? {} : lost(1, 1, `worker (${words})`, kind));
  });
});

test.each<[string, [type: string, error: string][], Ending]>([
  ["one kind", [["worker", "server_error"], ["Explore", "server_error"], ["worker", "server_error"]], lost(3, 4, "Explore (server_error), worker (server_error) x2", "server_error")],
  ["two kinds", [["worker", "server_error"], ["Explore", "rate_limit"], ["worker", "server_error"]], lost(3, 4, "Explore (rate_limit), worker (server_error) x2")],
  ["one not confirmed", [["worker", "server_error"], ["Explore", "unknown"], ["worker", "server_error"]], lost(3, 4, "Explore (cause not confirmed), worker (server_error) x2")],
  ["none confirmed", [["worker", "unknown"], ["Explore", "unknown"]], lost(2, 3, "Explore (cause not confirmed), worker (cause not confirmed)")],
  ["one lost, one that belongs to the model", [["worker", "server_error"], ["Explore", "max_output_tokens"]], lost(1, 3, "worker (server_error)", "server_error")],
])("several lost calls, %s: the same row in every order", (_, agents, expected) => {
  for (const order of orders(agents)) {
    expect(endOf([start("ok"), ...order.flatMap(([type, error], i) => [start(`a${i}`, { subagent_type: type }), ...refused(`a${i}`, error)]), end("ok", "completed")])).toEqual(expected);
  }
});

describe("beside the end of the session itself", () => {
  const agents = [start("a"), ...refused("a")];
  test.each<[string, Ending]>([
    ["a refusal by the API", { subtype: "error", failure: "the API gave no answer (429, rate_limit): x", api: { status: 429, kind: "rate_limit" } }],
    ["an end that is not known", { subtype: "error_of_tomorrow", failure: "the session ended in a way the harness does not know" }],
    ["a refusal by the model", { subtype: "refusal" }],
  ])("%s goes before the lost agent", (_, session) => expect(endOf(agents, session)).toBe(session));

  test.each(["error_max_turns", "max_output_tokens"])("%s does not, and is named", (subtype) => {
    expect(endOf(agents, { subtype })).toEqual({ ...ONE, failure: `${ONE.failure}; the session itself ended with ${subtype}` });
    expect(endOf([start("a"), end("a", "completed")], { subtype })).toEqual({ subtype });
  });
});
