/** The lift is a number only over runs both configurations have in common, in all three outputs; so is eval:delta's. */

import { afterEach, describe, expect, test, vi } from "vitest";
import { printDelta, type RepeatFile } from "../delta.js";
import { renderConsole, renderMarkdown, reportOn, type BenchmarkMetadata } from "./benchmark.js";
import type { SeriesRun } from "./completion.js";
import { aggregate, evidenceKey, withEvidence, type EvalRecord } from "./stats.js";

const meta: BenchmarkMetadata = {
  pattern: "agents/x", task_model: "m", judge_model: "j", runs_per_configuration: 1, git_sha: "s", dirty: false, timestamp: "t",
};
const COMPLETE = { skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "aaa" } as const;
const UNKNOWN = { ...COMPLETE, skill_listing_visibility: "unknown", skill_listing_id: undefined } as const;
const NONE = { skill_source: undefined, skill_listing_mode: undefined, skill_listing_visibility: undefined, skill_listing_id: undefined };
const OTHER_LIST = { skill_listing_id: "bbb" };

const row = (outcome: boolean, over: Partial<EvalRecord> = {}): EvalRecord => ({
  schema: 1, run_id: "r", git_sha: "s", dirty: false, config: "candidate", model: "m",
  nodeid: "f.eval.ts > agent:x > case", label: "case", outcome,
  practices: [{ practice: "does it", passed: outcome, evidence: "" }],
  num_turns: outcome ? 4 : 2,
  metrics: { durationMs: 1, inputTokens: 1, outputTokens: outcome ? 300 : 100, toolCallCount: 0 },
  trace: { tools: [], subagents: [], reads: [] },
  output_file: "o",
  ...COMPLETE,
  ...over,
});

const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
/** Each row of a test is of another run, as in a real series; numbered once, so that another order leaves it its run. */
const numbered = (config: SeriesRun["config"], rows: EvalRecord[]): EvalRecord[] =>
  rows.map((r, i) => ({ ...r, config, invocation_id: r.invocation_id ?? `${config} ${rows.slice(0, i).filter((o) => o.nodeid === r.nodeid).length + 1}` }));
/** A series over the tests of these rows, unless others were selected. */
const outputs = (cand: EvalRecord[], base: EvalRecord[], selected: string[] = [], started: SeriesRun["config"][] = ["candidate", "baseline"]) => {
  const ledger = [...numbered("candidate", cand), ...numbered("baseline", base)];
  const times = Math.max(1, ...ledger.map((r) => Number(r.invocation_id!.split(" ")[1])));
  const runs = started.flatMap((config) => Array.from({ length: times }, (_, i) => ({ config, run: i + 1, id: `${config} ${i + 1}`, code: 1, signal: null, output: "" })));
  const nodeids = [...new Set([...ledger.map((r) => r.nodeid), ...selected])];
  const tests = nodeids.map((id) => ({ file: id.split(" > ")[0], name: id.split(" > ").slice(1).join(" > ") }));
  const report = reportOn(tests, runs, ledger, { ...meta, runs_per_configuration: times });
  return { report, json: JSON.parse(JSON.stringify(report)), console: plain(renderConsole(report)), md: renderMarkdown(report) };
};

describe("runs that compare", () => {
  test("the lift is the same number in the JSON, the console and the Markdown", () => {
    const out = outputs([row(true)], [row(false)]);
    expect(out.json.delta).toEqual({ pass_rate: 1, outputTokens: 200, numTurns: 2, cases_compared: 1, cases: 1 });
    expect(out.console).toContain("lift: +100% pass rate");
    expect(out.console).toContain("100% →   0%  does it");
    expect(out.md).toContain("**Lift (candidate − baseline, mean over the cases):** +100% pass rate.");
    expect(out.report.notes).toEqual([]);
  });

  test("the skill tier has no skills in either configuration, and compares as it always did", () => {
    const none = { ...NONE, nodeid: "f.eval.ts > skill:x > case" };
    expect(outputs([row(true, none)], [row(true, none)]).report).toMatchObject({
      delta: { pass_rate: 0 },
      flags: [{ flags: ["non_discriminating"] }, { practice: "does it", flags: ["non_discriminating"] }],
    });
  });
});

describe("runs that do not", () => {
  test.each<[string, Partial<EvalRecord>, Partial<EvalRecord>]>([
    ["a confirmed list against an unconfirmed one", COMPLETE, UNKNOWN],
    ["two unconfirmed ones", UNKNOWN, UNKNOWN],
    ["two unconfirmed ones with the same id", { ...UNKNOWN, skill_listing_id: "aaa" }, { ...UNKNOWN, skill_listing_id: "aaa" }],
    ["two rows from before the fields", NONE, NONE],
    ["two complete lists with different texts", COMPLETE, { ...COMPLETE, skill_listing_id: "bbb" }],
    ["skills in one configuration only", COMPLETE, { skill_source: undefined }],
  ])("%s: N/A everywhere, with the reason", (_, c, b) => {
    const out = outputs([row(true, c)], [row(false, b)]);
    expect(out.json.delta).toEqual({ pass_rate: null, outputTokens: null, numTurns: null, cases_compared: 0, cases: 1 });
    expect(out.json.run_summary.candidate).toMatchObject({ n: 0, left_out: 1, pass_rate: null });
    expect(out.json.notes[0]).toMatch(/^not compared, skill environment .+ vs .+: case$/);
    expect(out.json.notes[1]).toBe("2 run(s) are in no number of the comparison: their case is not compared, for the reason given with it");
    expect(out.json.flags).toEqual([{ nodeid: "f.eval.ts > agent:x > case", flags: ["not_comparable"] }]);
    for (const text of [out.console, out.md]) {
      expect(text).toContain("N/A, no case has comparable runs on both sides");
      expect(text).toContain(out.json.notes[0]);
      expect(text).not.toMatch(/[+-]\d+(\.\d+)?%|undefined|NaN/);
    }
    expect(out.console).not.toContain("→   0%");
    expect(out.md).toContain("**case** (not compared: each side by itself) | 100% (1/1) | 0% (0/1) |");
  });

  test("a side without a verdict is missing data", () => {
    const out = outputs([row(true)], [row(false, { judge_error: "no JSON" })]);
    expect(out.report.delta.pass_rate).toBeNull();
    expect(out.report.notes[0]).toContain("no verdict in the baseline runs");
    expect(out.report.flags[0].flags).toEqual(["missing_data"]);
    expect(outputs([row(true)], []).report.notes[0]).toBe("not compared, no baseline runs: case");
    expect(outputs([], []).report.delta).toMatchObject({ pass_rate: null, cases: 0 });
  });

  test("old rows of one list, found in their transcripts but not confirmed, give no lift", () => {
    const old = (outcome: boolean) => {
      const r = row(outcome, { ...NONE, run_id: String(outcome) });
      return withEvidence(r, { [evidenceKey(r)]: { session: "s", id: "aaa", facts: { visibility: "unknown", described: ["a"], gaps: [] } } });
    };
    const { report } = outputs([old(true)], [old(false)]);
    expect(report.delta.pass_rate).toBeNull();
    expect(report.notes[0]).toContain("(on both sides but not confirmed: project/unknown/unknown#aaa)");
  });
});

describe("a mix of both", () => {
  const other = "f.eval.ts > agent:x > other";

  test("only the shared runs count, also when each side has more of another kind", () => {
    const cand = [row(true), row(false, UNKNOWN), row(false, UNKNOWN), row(false, UNKNOWN)];
    const { report, console } = outputs(cand, [row(false), row(false)]);
    expect(report.delta).toMatchObject({ pass_rate: 1, cases_compared: 1 });
    expect(report.run_summary.candidate).toMatchObject({ n: 1, left_out: 3 });
    expect(console).toContain("3 run(s) are in no number of the comparison: their skill list is not confirmed");
  });

  test("each run left out is counted under the reason that is true of it", () => {
    const partial = { skill_listing_visibility: "partial", skill_listing_mode: "cli", skill_listing_id: "ccc" } as const;
    const lost = { judge_error: "no JSON" };
    const cand = [row(true), row(true), row(true, OTHER_LIST), row(true, partial), row(true, UNKNOWN), row(true, { skill_listing_id: "ddd" }), row(true, { skill_listing_id: "eee", ...lost })];
    const base = [row(true), row(true), row(true, OTHER_LIST), row(true, partial), row(true, { skill_listing_id: "eee" })];
    const { report } = outputs(cand, base);
    expect(Object.values(report.tests)[0].environment).toBe("plugins/complete#aaa");
    expect(report.notes).toEqual([
      "2 run(s) are in no number of the comparison: the other side has no verdict in their skill environment", // ddd; eee of the baseline
      "2 run(s) are in no number of the comparison: their case has more shared runs in another skill environment", // bbb
      "2 run(s) are in no number of the comparison: their case has shared runs with a confirmed skill list, which go first", // ccc
      "1 run(s) are in no number of the comparison: their own side has no verdict in their skill environment", // eee of the candidate
      "1 run(s) are in no number of the comparison: their skill list is not confirmed",
    ]);
    expect(report.run_summary.candidate.left_out + report.run_summary.baseline.left_out).toBe(8);
  });

  test("a case that does not compare is named and does not move the lift", () => {
    const { report, console, md } = outputs([row(true), row(true, { nodeid: other })], [row(false), row(true, { ...UNKNOWN, nodeid: other })]);
    expect(report.delta).toMatchObject({ pass_rate: 1, cases_compared: 1, cases: 2 });
    for (const text of [console, md]) expect(text).toContain("+100% pass rate (over 1 of 2 selected tests)");
  });

  test("runs left out on one side do not turn the difficulty of a case into a lift", () => {
    // The easy case always passes and the hard one never, with and without the artifact: the lift is zero.
    const hard = { nodeid: other };
    const cand = [row(true), row(true), row(true), row(false, hard), row(false, { ...hard, ...UNKNOWN }), row(false, { ...hard, ...UNKNOWN })];
    const base = [row(true), row(true, UNKNOWN), row(true, UNKNOWN), row(false, hard), row(false, hard), row(false, hard)];
    expect(outputs(cand, base).report.delta.pass_rate).toBe(0);
  });
});

test("the means of cost are those of `aggregate`: a session whose judge failed counts, one that measured nothing does not", () => {
  const cost = (n: number, over: Partial<EvalRecord> = {}) => row(true, { num_turns: n, metrics: { durationMs: n * 100, inputTokens: n, outputTokens: n, toolCallCount: 0 }, ...over });
  const cand = [cost(10), cost(30, { outcome: false, judge_error: "no JSON" }), cost(0, { outcome: false, measurement_error: "the API gave no answer", trace: false })];
  const { json } = outputs(cand, [cost(10), cost(10), cost(10)]);
  const { candidate } = json.run_summary;
  expect(candidate).toMatchObject({ n: 1, unscored: 2, pass_rate: 1, outputTokens: { mean: 20, n: 2 }, durationMs: { mean: 2000, n: 2 }, numTurns: { mean: 20, n: 2 } });
  const [{ metrics }] = Object.values(aggregate(cand));
  for (const key of ["outputTokens", "durationMs", "numTurns"] as const) expect(candidate[key]).toEqual(metrics[key]);
  expect(json.delta).toMatchObject({ outputTokens: 10, numTurns: 10 });
});

describe("the status", () => {
  const other = "f.eval.ts > agent:x > other";
  const lost = { judge_error: "no JSON" };

  test.each<[string, string, ReturnType<typeof outputs>]>([
    ["complete", "COMPLETE: every selected test has a verdict", outputs([row(false)], [row(true)])],
    ["incomplete", "INCOMPLETE: the lift is not over everything", outputs([row(true)], [row(false)], [other])],
    ["incomplete", "INCOMPLETE: the lift is not over everything", outputs([row(true), row(true)], [row(false), row(false, lost)])],
    ["no_result", "NO RESULT: no baseline run has a verdict", outputs([row(true)], [])],
    ["no_result", "NO RESULT: both configurations have verdicts, but no test can be compared", outputs([row(true)], [row(true, OTHER_LIST)])],
    ["no_result", "NO RESULT: no candidate run has a verdict", outputs([row(true, lost)], [], [], ["candidate"])],
  ])("%s: the same in all three outputs, and before any number of the lift: %s", (status, words, { json, console, md }) => {
    expect(json.completion.status).toBe(status);
    for (const text of [console, md]) {
      expect(text.split(words)).toHaveLength(2);
      expect(text.slice(0, text.indexOf(words))).not.toMatch(/lift[^\n]*\d|N\/A|%|pass_rate/i);
      expect(text.indexOf("Lift (") + text.indexOf("lift: ")).toBeGreaterThan(text.indexOf(words));
    }
  });

  test("a test that is in no record: two selected, one compared, and never 1 of 1", () => {
    const { json, console, md } = outputs([row(true)], [row(false)], [other]);
    expect(json.completion).toMatchObject({
      tests: { selected: 2, recorded: 1, compared: 1 },
      candidate: { expected: 2, verdicts: 1, without_record: 1 },
      gaps: [{ what: "no_record", test: other, candidate: [1], baseline: [1] }],
    });
    for (const text of [console, md]) {
      expect(text).toContain("tests: 2 selected, 1 with a record, 1 compared");
      expect(text).toContain("+100% pass rate (over 1 of 2 selected tests)");
      expect(text).toContain("no record: agent:x > other (candidate run 1; baseline run 1)");
    }
  });

  test("a baseline that was not to run has lost nothing", () => {
    const { json, console, md } = outputs([row(true, UNKNOWN), row(true, UNKNOWN)], [], [], ["candidate"]);
    expect(json.completion).toMatchObject({ status: "no_result", baseline_started: false, baseline: { expected: 2, verdicts: 0, without_record: 0, not_run: 2 } });
    expect(json.completion.reason).toBe("the candidate has verdicts, but none in a skill environment that can be compared (plugins/full/unknown)");
    expect(json.flags).toEqual([{ nodeid: "f.eval.ts > agent:x > case", flags: ["not_comparable"] }]);
    for (const text of [console, md]) {
      expect(text).toContain("baseline: not started, because no lift was possible any more");
      expect(text).toContain("its skill environment compares with nothing, so the baseline was not started: case");
      expect(text).not.toMatch(/no baseline runs|missing_data|baseline: \d|without a record|no record/);
    }
  });

  test("many gaps do not push the lift off the console; the Markdown has them all", () => {
    const many = Array.from({ length: 30 }, (_, i) => `f.eval.ts > agent:x > lost ${i}`);
    const { console, md } = outputs([row(true)], [row(false)], many);
    expect(console.match(/no record: /g)).toHaveLength(10);
    expect(console).toContain("and 20 more such lines, all of them in the report");
    expect(md.match(/no record: /g)).toHaveLength(30);
  });
});

describe("the order of the rows", () => {
  const [a, b] = [{}, OTHER_LIST];
  const both = (...sides: [EvalRecord[], EvalRecord[]]) => {
    const [cand, base] = [numbered("candidate", sides[0]), numbered("baseline", sides[1])];
    return [[cand, base], [[...cand].reverse(), base], [cand, [...base].reverse()], [[...cand].reverse(), [...base].reverse()]].map(([c, d]) => outputs(c, d));
  };

  test("does not choose between two lists that are equally good: N/A, with that reason", () => {
    // By list aaa the artifact is worth +100%, by list bbb −100%.
    const all = both([row(true, a), row(false, b)], [row(false, a), row(true, b)]);
    for (const out of all) expect(out).toEqual(all[0]);
    const { json, console, md } = all[0];
    expect(json.delta).toEqual({ pass_rate: null, outputTokens: null, numTurns: null, cases_compared: 0, cases: 1 });
    const why = "2 shared skill environments are equally good, and each may give another lift (plugins/complete#aaa, plugins/complete#bbb)";
    expect(json.notes).toEqual([
      `not compared, ${why}: case`,
      "4 run(s) are in no number of the comparison: their case is not compared, for the reason given with it",
    ]);
    expect(json.flags).toEqual([{ nodeid: "f.eval.ts > agent:x > case", flags: ["not_comparable"] }]);
    for (const text of [console, md]) {
      expect(text).toContain("N/A, no case has comparable runs on both sides");
      expect(text).toContain(why);
      expect(text).not.toMatch(/[+-]\d+(\.\d+)?%|undefined|NaN/);
    }
    // A side with runs of two lists has no rate of its own either: that too would be the last one's.
    expect(Object.values(json.tests)[0]).not.toHaveProperty("candidate");
  });

  test("does not matter either when one list has more runs, or is the confirmed one", () => {
    const more = both([row(true, a), row(true, a), row(false, b)], [row(false, a), row(false, a), row(true, b)]);
    for (const out of more) expect(out).toEqual(more[0]);
    expect(more[0].report.delta.pass_rate).toBe(1);

    const partial = { ...b, skill_listing_visibility: "partial" } as const;
    const confirmed = both([row(true, a), row(false, partial), row(false, partial)], [row(false, a), row(true, partial), row(true, partial)]);
    for (const out of confirmed) expect(out).toEqual(confirmed[0]);
    expect(confirmed[0].report.delta.pass_rate).toBe(1);
  });
});

describe("eval:delta", () => {
  const file = (label: string, ...rows: EvalRecord[]): RepeatFile => ({ label, git_sha: "s", dirty: false, times: 1, tests: aggregate(rows) });
  const printed = (a: RepeatFile, b: RepeatFile): string => {
    const said: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => void said.push(plain(String(line))));
    printDelta(a, b);
    return said.join("\n");
  };
  const print = (a: EvalRecord, b: EvalRecord, change = (f: RepeatFile) => f): string => printed(change(file("l", a)), change(file("l", b)));
  afterEach(() => void vi.restoreAllMocks());

  test("gives no difference between series that do not compare", () => {
    const out = print(row(false, UNKNOWN), row(true));
    expect(out).toContain("not comparable: skill environment plugins/full/unknown vs plugins/complete#aaa");
    expect(out.match(/Δ\s+n\/a/g)).toHaveLength(2); // the case and its practice
    expect(out).not.toMatch(/Δ\s+[+-]?\d|tok_out/);
  });

  test("does give one when a description was changed, which is what it is for", () => {
    const out = print(row(false), row(true, { skill_listing_id: "bbb" }));
    expect(out).toContain("another list of skills, both complete");
    expect(out).toMatch(/Δ\s+\+100/);
  });

  const at = (drive: string, outcome: boolean, name = "case") => row(outcome, { nodeid: `${drive}:/r/x.eval.ts > agent:x > ${name}` });

  test("compares a test with itself, whichever drive letter each series was run under", () => {
    const same = print(at("E", false), at("E", true));
    expect(same).toMatch(/Δ\s+\+100/);
    for (const [a, b] of [["E", "e"], ["e", "E"], ["e", "e"]]) expect(print(at(a, false), at(b, true))).toBe(same);
    expect(print(at("E", false), at("e", true, "Case")).match(/Δ\s+\S+/g)).toEqual(Array(4).fill("Δ  n/a")); // another test
  });

  test("gives no number for a test that a series has under both letters, and compares the others as before", () => {
    const [one, two] = [[at("E", false)], [at("E", true), at("e", false)]];
    const others = [[at("E", false, "a"), at("e", true, "z")], [at("e", true, "a"), at("E", true, "z")]];
    const alone = printed(file("before", ...others[0]), file("after", ...others[1]));
    expect(alone).toMatch(/Δ\s+\+100/);
    for (const [a, b, where] of [
      [two, one, "series A (before)"], [one, two, "series B (after)"], [two, two, "series A (before) and series B (after)"],
      [two, [], "series A (before)"], [[], two, "series B (after)"],
    ] as const) {
      const orders = [[a, b], [[...a].reverse(), b], [a, [...b].reverse()]];
      const outs = orders.map(([x, y]) => printed(file("before", ...x, ...others[0]), file("after", ...others[1], ...y)));
      expect(new Set(outs).size).toBe(1);
      const said = `\n  case\n      not comparable: two results of this test, under e: and E:, in ${where}`;
      expect(outs[0].split(said)).toHaveLength(2);
      expect(outs[0].replace(`${said}\n`, "")).toBe(alone); // the reason is all that is said of it
    }
  });

  test("a series saved before the field compares in the skill tier only", () => {
    const saved = (f: RepeatFile) => JSON.parse(JSON.stringify(f, (k, v) => (k === "environment" ? undefined : v)));
    const content = { ...NONE, nodeid: "f.eval.ts > skill:x > case" };
    expect(print(row(false, content), row(true, content), saved)).toMatch(/Δ\s+\+100/);
    expect(print(row(false, NONE), row(true, NONE), saved)).toContain("not comparable: skill environment unrecorded vs unrecorded");
  });
});
