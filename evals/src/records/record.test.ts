/**
 * `deriveOutcome` decides what every rate in this harness counts as a pass. Pinned because its fallback
 * once turned a failed JUDGE into a passed CASE. And what `record` refuses, so that a row says the configuration of its session, and all
 * that the harness has to say of it. No model: the SDK is replaced, and nothing else.
 */

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { assertAnswered, deriveOutcome, faultOf, faultOfTrace, writeReply, type RecordData } from "./record.js";

const query = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));

const result = { isError: false } as RecordData["result"];
/** A session that wrote no word itself, with or without a tool call. */
const silent = (toolCallCount: number, errorSubtype = "empty_final_message") => ({ isError: false, errorSubtype, silent: true, metrics: { toolCallCount } }) as RecordData["result"];
const verdict = (score: number): RecordData["verdict"] => ({ results: [], passed: 0, total: 1, score, calls: 1 });

describe("deriveOutcome", () => {
  test("a judge that gave no verdict is never a pass", () => {
    // The bug: gate passed, session fine, verdict missing -> fell through to !isError -> true.
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6, judgeError: "no JSON" })).toBe(false);
    expect(deriveOutcome({ result, threshold: 0.6, judgeError: "" })).toBe(false);
  });

  test("a run that measured nothing is never a pass, whatever else was said of it", () => {
    const lost = { isError: false, measurementError: "" } as RecordData["result"];
    expect(deriveOutcome({ result: lost, outcome: true, grounded: 1, threshold: 0.6, verdict: verdict(1) })).toBe(false);
  });

  test("neither is a session that the model refused", () => {
    const refused = { isError: true, errorSubtype: "refusal" } as RecordData["result"];
    expect(deriveOutcome({ result: refused, outcome: true })).toBe(false);
    expect(deriveOutcome({ result: refused, grounded: 1, threshold: 0.6, verdict: verdict(1) })).toBe(false);
  });

  test("neither is one that said nothing and did nothing, although it did nothing wrong", () => {
    for (const end of ["empty_final_message", "max_output_tokens", "error_max_turns"]) expect(deriveOutcome({ result: silent(0, end), outcome: true })).toBe(false);
    expect(deriveOutcome({ result: silent(1), outcome: true })).toBe(true); // what it did is seen
    expect(deriveOutcome({ result: silent(1), outcome: false })).toBe(false);
    expect(deriveOutcome({ result: { ...silent(0), silent: false }, outcome: true })).toBe(true); // words, and then a blank last message
  });

  test("a stated outcome goes before what the end of the session says: a met gate is met in a cut answer too", () => {
    const cut = { isError: true, errorSubtype: "max_output_tokens" } as RecordData["result"];
    expect(deriveOutcome({ result: cut, grounded: 1, threshold: 0.6, outcome: true })).toBe(true);
    expect(deriveOutcome({ result: cut, grounded: 1, threshold: 0.6 })).toBe(false); // the last resort, for whoever states none
  });

  test("a verdict is held against the threshold", () => {
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6, verdict: verdict(0.6) })).toBe(true);
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6, verdict: verdict(0.5) })).toBe(false);
  });

  test("a failed grounding gate fails the case", () => {
    expect(deriveOutcome({ result, grounded: 0.5, threshold: 0.6 })).toBe(false);
  });

  test("a case with only a grounding gate still passes without a verdict", () => {
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6 })).toBe(true);
  });

  test("an explicit outcome of the caller wins", () => {
    // A negative activation case passes although its session ended at the turn cap.
    const capped = { isError: true } as RecordData["result"];
    expect(deriveOutcome({ result: capped, outcome: true })).toBe(true);
    expect(deriveOutcome({ result: capped })).toBe(false);
  });
});

test("which ends leave nothing that could speak for a session", () => {
  expect(faultOf({ measurementError: "the API gave no answer", errorSubtype: "error" })).toBe("not measured: the API gave no answer");
  expect(faultOf({ measurementError: "" })).toBe("not measured: ");
  expect(faultOf({ errorSubtype: "refusal" })).toBe("the model refused the task");
  const { metrics } = silent(0);
  for (const errorSubtype of [undefined, "error_max_turns", "max_output_tokens", "empty_final_message"]) {
    expect(faultOf({ errorSubtype })).toBeUndefined();
    expect(() => assertAnswered({ errorSubtype, metrics })).not.toThrow();
  }
  expect(() => assertAnswered({ errorSubtype: "refusal", metrics })).toThrow("the model refused the task");
  expect(() => assertAnswered({ measurementError: "x", metrics })).toThrow("not measured: x");
});

test("a session that said nothing and did nothing speaks for no case that goes by what was done", () => {
  for (const end of ["empty_final_message", "max_output_tokens", "error_max_turns"]) {
    expect(faultOf(silent(0, end))).toBeUndefined(); // a quality case has its own way with it, and its gate still runs
    expect(faultOfTrace(silent(0, end))).toBe("the session said nothing and did nothing");
    expect(() => assertAnswered(silent(0, end))).toThrow("the session said nothing and did nothing");
    expect(faultOfTrace(silent(1, end))).toBeUndefined();
  }
  // The older reasons go first, word for word. A real agent says nothing of its silence, and is not silent then.
  expect(faultOfTrace({ ...silent(0), measurementError: "x" })).toBe("not measured: x");
  expect(faultOfTrace(silent(0, "refusal"))).toBe("the model refused the task");
  expect(faultOfTrace({ ...silent(0), silent: undefined })).toBeUndefined();
});

describe("writeReply", () => {
  test("never writes over a reply: the next one with the name gets a number", () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-replies-"));
    try {
      const names = ["first", "second", "third"].map((text) => writeReply(dir, "case", text));
      expect(names).toEqual(["case.md", "case-2.md", "case-3.md"]);
      expect(names.map((n) => readFileSync(join(dir, n), "utf8"))).toEqual(["first", "second", "third"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("any other error ends it, with the path and the cause", () => {
    const own = mkdtempSync(join(tmpdir(), "eval-replies-"));
    const dir = join(own, "no-such-folder");
    let error: Error | undefined;
    try {
      writeReply(dir, "case", "text");
    } catch (e) {
      error = e as Error;
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
    expect(error?.message).toContain(join(dir, "case.md"));
    expect(error?.cause).toMatchObject({ code: "ENOENT" });
  });
});

describe("the configuration of a row is that of its process, and a baseline row is of a session that was started as one", () => {
  const ANSWERED = { type: "result", subtype: "success", result: "ok", num_turns: 1 };
  const OVERLOADED = { ...ANSWERED, is_error: true, api_error_status: 529, result: "API Error: 529 Overloaded" };
  const NO_BASELINE = /^EVAL_CONFIG=baseline: the session of this record was not started as a baseline, so nothing was recorded\. The session itself has already run\. Unset EVAL_CONFIG for this test\.$/;
  const NOT_YOURS = /^record\(\): "config" belongs to the harness and cannot be passed in extra\. Nothing was recorded\.$/;
  const NOT_STORED = /^record\(\): "definitionLeftOut" is internal to the harness and in no row, .* Nothing was recorded\.$/;
  const NOT_THE_ROW = /^record\(\): a "toJSON" in extra would speak for the whole row, .* Nothing was recorded\.$/;
  const ACTIVATION = { case_kind: "activation", skill: "one", activated: true };
  /** Says no more than these three fields, which it would then say for the row too. */
  const speaksForItself = { ...ACTIVATION, toJSON: () => ACTIVATION };
  let root = "";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "eval-rows-"));
    const plugin = join(root, "plugins", "demo");
    for (const dir of [".claude-plugin", "agents", "skills/one"]) mkdirSync(join(plugin, dir), { recursive: true });
    writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "demo", version: "1.0.0" }));
    writeFileSync(join(plugin, "agents", "helper.md"), "---\nname: helper\ntools: Read, Skill\n---\n\nHelper.\n");
    writeFileSync(join(plugin, "skills", "one", "SKILL.md"), "---\nname: one\ndescription: one\n---\n\nOne.\n");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  /** The harness itself, loaded afresh under this configuration, with results of its own and sessions that all end with this message. */
  async function load(EVAL_CONFIG: string, message: object = ANSWERED) {
    vi.resetModules();
    const results = mkdtempSync(join(root, "results-"));
    const env = { EVAL_QUIET: "1", EVAL_AGENT_RUN: "injected", EVAL_BACKEND: "subscription", EVAL_PLUGINS_DIR: join(root, "plugins"), EVAL_RESULTS_DIR: results, EVAL_CONFIG };
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    query.mockReset().mockImplementation(async function* () {
      yield message;
    });
    const { skillTask, agentTask } = await import("../tasks.js");
    const { runClaude } = await import("../runtime/run-claude.js");
    const { ownRecords, record } = await import("./record.js");
    const at = (file: string) => join(results, file);
    return {
      skillTask, agentTask, runClaude, ownRecords, record,
      /** Every file with its text, and every folder. */
      files: () => (readdirSync(results, { recursive: true }) as string[]).sort().map((f) => [f, statSync(at(f)).isFile() ? readFileSync(at(f), "utf8") : "a folder"]),
      rows: () => readFileSync(at("records.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)),
    };
  }

  test("a session that somebody started by hand has run, and gets no baseline row", async () => {
    const by = await load("baseline");
    const byHand = await by.runClaude("prompt");
    expect(query).toHaveBeenCalledTimes(1);
    expect(byHand).not.toHaveProperty("definitionLeftOut");
    expect(() => by.record("case", { result: byHand, outcome: true })).toThrow(NO_BASELINE);
    expect(by.files()).toEqual([]);

    by.record("case", { result: await by.skillTask("prompt", "one"), outcome: true });
    const before = by.files();
    expect(before).toHaveLength(4); // the ledger, two folders and a reply
    expect(() => by.record("case", { result: byHand, outcome: true })).toThrow(NO_BASELINE);
    expect(by.files()).toEqual(before);

    const as = await load("candidate");
    as.record("case", { result: await as.runClaude("prompt"), outcome: true });
    expect(as.rows()).toMatchObject([{ config: "candidate", outcome: true }]);
  });

  // What is expected is made in the test: vitest-list.test.ts loads this file without Vitest, and then there is no `expect`.
  test.each<[string, object, Partial<RecordData>, () => object]>([
    ["an answer", ANSWERED, { outcome: true }, () => ({ outcome: true })],
    ["a judge without a verdict", ANSWERED, { judgeError: "no JSON", judgeCalls: 2 }, () => ({ outcome: false, judge_error: "no JSON", judge_calls: 2 })],
    ["a session that the API refused", OVERLOADED, { outcome: true }, () => ({ outcome: false, measurement_error: expect.stringContaining("529") })],
  ])("a true baseline has its row, and no word in it of how the harness knows: %s", async (_, message, data, expected) => {
    const { skillTask, agentTask, record, rows, files } = await load("baseline", message);
    record("skill", { result: await skillTask("prompt", "one"), ...data });
    record("agent", { result: await agentTask("prompt", "helper"), ...data });
    expect(rows()).toMatchObject(["skill", "agent"].map((label) => ({ label, config: "baseline", ...expected() })));
    for (const row of rows()) expect(row).not.toHaveProperty("score");
    expect(JSON.stringify(files())).not.toContain("definitionLeftOut");
  });

  test.each<[string, { config: string | undefined }]>([
    ["candidate", { config: "baseline" }],
    ["baseline", { config: "candidate" }],
    ["candidate", { config: "candidate" }], // the right one too: nobody has to compare
    ["baseline", { config: "baseline" }],
    ["candidate", { config: undefined }], // would leave the row without the field
    ["baseline", { config: undefined }],
  ])("a %s process takes no configuration from a caller: %j", async (config, extra) => {
    const { skillTask, record, rows, files } = await load(config);
    const result = await skillTask("prompt", "one");
    record("case", { result, outcome: true, extra: ACTIVATION });
    expect(rows()).toMatchObject([{ config, ...ACTIVATION }]);
    const before = files();
    expect(() => record("case", { result, outcome: true, extra: extra as never })).toThrow(NOT_YOURS);
    expect(files()).toEqual(before);
  });

  test.each<[string, string, (result: object) => object, RegExp]>([
    ...["candidate", "baseline"].flatMap((config): [string, string, () => object, RegExp][] => [
      [config, "an object with a form of its own in JSON", () => speaksForItself, NOT_THE_ROW],
      [config, "a toJSON without a value", () => ({ ...ACTIVATION, toJSON: undefined }), NOT_THE_ROW],
      [config, "the mark", () => ({ ...ACTIVATION, definitionLeftOut: true }), NOT_STORED],
      [config, "the mark without a value", () => ({ ...ACTIVATION, definitionLeftOut: undefined }), NOT_STORED],
    ]),
    ["baseline", "all that the task returned, which has the mark", (result) => ({ ...result }), NOT_STORED],
  ])("a %s process writes its whole row and no mark, whatever extra is: %s", async (config, _, extra, why) => {
    const { skillTask, record, rows, files } = await load(config);
    const result = await skillTask("prompt", "one");
    const refused = () => record("case", { result, outcome: true, extra: extra(result) as never });
    expect(refused).toThrow(why);
    expect(files()).toEqual([]);

    record("case", { result, outcome: true, extra: ACTIVATION });
    expect(rows()).toMatchObject([{ config, run_id: expect.any(String), nodeid: expect.any(String), outcome: true, ...ACTIVATION }]);
    const before = files();
    expect(refused).toThrow(why);
    expect(files()).toEqual(before);
  });

  test("the type refuses a value of these keys before the run does; an explicit undefined it lets through", () => {
    const row = (extra: RecordData["extra"]) => extra;
    // If one of these three lines compiles, `pnpm typecheck` fails.
    // @ts-expect-error: the configuration is that of the process
    expect(row({ config: "baseline" })).toBeDefined();
    // @ts-expect-error: the mark is in no row
    expect(row({ definitionLeftOut: true })).toBeDefined();
    // @ts-expect-error: it would speak for the row
    expect(row({ toJSON: () => "" })).toBeDefined();
    expect(row({ ...ACTIVATION, config: undefined, definitionLeftOut: undefined, toJSON: undefined })).toBeDefined();
  });

  // The session of each was lost, which fails its test in the end if the row is taken. After a refusal nothing of it is left.
  test.each<[string, string, Partial<RecordData>, Partial<RecordData["result"]>, RegExp]>([
    ...["candidate", "baseline"].flatMap((config): [string, string, Partial<RecordData>, object, RegExp][] => [
      ["the configuration of a caller", config, { extra: { config } as never }, {}, NOT_YOURS],
      ["a toJSON for the whole row", config, { extra: speaksForItself as never }, {}, NOT_THE_ROW],
      ["the mark of a baseline", config, { extra: { definitionLeftOut: true } as never }, {}, NOT_STORED],
    ]),
    ["no session of a baseline", "baseline", {}, { definitionLeftOut: undefined }, NO_BASELINE],
  ])("a refused row says nothing of its test: %s, in a %s process", async (_, config, refusedData, refusedResult, why) => {
    const { runClaude, ownRecords, record, files } = await load(config, OVERLOADED);
    const result = { ...(await runClaude("prompt")), definitionLeftOut: true as const };
    expect(result.measurementError).toContain("529");
    await expect(ownRecords(async () => record("case", { result }))).rejects.toThrow(/^not measured: .*529/);
    const before = files();
    const refused = ownRecords(async () => {
      expect(() => record("case", { ...refusedData, result: { ...result, ...refusedResult } })).toThrow(why);
    });
    await expect(refused).resolves.toBeUndefined();
    expect(files()).toEqual(before);
  });
});
