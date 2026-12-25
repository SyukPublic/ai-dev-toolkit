/**
 * No series without a count: eval:repeat and eval:benchmark start nothing when nobody can say how many tests they are about to
 * run. And no benchmark of a test that has no baseline, nor one that ends as if it had measured what it did not. Both are run as
 * they are, with list-fixture/fake-vitest.mjs in the place of Vitest, and three times with the real one. No model.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EVALS_DIR } from "./artifacts/paths.js";
import type { ListedTest } from "./run-vitest.js";

const FAKE = pathToFileURL(join(EVALS_DIR, "src/list-fixture/fake-vitest.mjs")).href;
/** Matches no suite: if the real Vitest were started after all, it would find nothing to run. */
const PATTERN = "no-such-suite";
const TOOLS = { "eval:repeat": "src/repeat.ts", "eval:benchmark": "src/records/benchmark.ts" };
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EVAL_|VITEST|TEST$|NODE_ENV$)/.test(k)));

let base = "";
beforeAll(() => void (base = mkdtempSync(join(tmpdir(), "eval-count-"))));
afterAll(() => {
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function series(tool: string, args: string[], more: Record<string, string>, preload: string[] = [], times = ["-n", "2"]) {
  const dir = mkdtempSync(join(base, "series-"));
  const started = join(dir, "started.txt");
  const results = join(dir, "results");
  const child = spawn(process.execPath, ["--import", "tsx", ...preload.flatMap((p) => ["--import", p]), tool, ...args, ...times], {
    cwd: EVALS_DIR,
    env: { ...env, TEMP: dir, TMP: dir, TMPDIR: dir, EVAL_RESULTS_DIR: results, STARTED: started, ...more },
    timeout: 60_000, // a wrong number of runs, once accepted, would go on for years, and longer than this test
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (d) => (said += d));
  const code = await new Promise((done) => child.on("close", done));
  return {
    code,
    said: said.replace(/\x1b\[[0-9;]*m/g, ""),
    /** The commands Vitest was started with. */
    started: existsSync(started) ? readFileSync(started, "utf8").trim().split("\n") : [],
    results: existsSync(results) ? readdirSync(results) : [],
    /** The files of its one report. */
    report: Object.fromEntries(
      (existsSync(join(results, "benchmarks")) ? readdirSync(join(results, "benchmarks"), { recursive: true, encoding: "utf8" }) : [])
        .filter((f) => /\.\w+$/.test(f) && !/Z$/.test(f))
        .map((f) => [f.split(/[\\/]/).at(-1)!, readFileSync(join(results, "benchmarks", f), "utf8")]),
    ),
    temp: readdirSync(dir).filter((f) => /^(marketplace-)?eval-/.test(f)),
  };
}

/** What Vitest answers: tests of an eval by their names alone, or any others. */
const listed = (tests: (string | ListedTest)[]) =>
  JSON.stringify(tests.map((t) => (typeof t === "string" ? { name: t, file: "C:/x/x.eval.ts" } : t)));
const tests = (n: number) => listed(Array.from({ length: n }, (_, i) => `skill:x > test ${i}`));
interface Answer {
  out?: string;
  err?: string;
  code?: number;
}
/** What the runs of a benchmark leave, see fake-vitest.mjs. Those of eval:repeat leave nothing here. */
interface Plan {
  candidate: string[];
  baseline: string[];
}
const ALL_PASS: Plan = { candidate: ["P"], baseline: ["P"] };
const withFake = (tool: string, list: Answer, pattern = PATTERN, runs = ALL_PASS, more: Record<string, string> = {}, times?: string[]) =>
  series(tool, [pattern], { LIST: JSON.stringify(list), ...(tool === TOOLS["eval:benchmark"] ? { RUNS: JSON.stringify(runs) } : {}), ...more }, [FAKE], times);

// As Vitest 2.1.9 prints them; that it still does is checked below with a file that really rejects.
const HEADING = "There were unhandled errors during test collection";
const REJECTION = `\n${HEADING}\n{\n  message: 'CANARY why',\n  VITEST_AFTER_ENV_TEARDOWN: undefined,\n  type: 'Unhandled Rejection'\n}\n\n\n\n`;
const DEAD_WORKER = `\n${HEADING}\nError: CANARY why\n    at ChildProcess.emit (node:events:526:24) {\n  type: 'Unhandled Error'\n}\n\n\n\n`;
const CHATTER = "a file prints this while it loads\n".repeat(200);

describe.each(Object.entries(TOOLS))("%s", (name, tool) => {
  const runs = name === "eval:repeat" ? 2 : 4; // -n 2, and the benchmark has two configurations

  test.concurrent.each<[string, Answer, string]>([
    ["Vitest fails", { err: "CANARY why", code: 1 }, "exit code 1"],
    ["Vitest fails after a lot of other text", { err: `${CHATTER}CANARY why`, code: 1 }, "exit code 1"],
    ["Vitest fails before a lot of other text", { err: `CANARY why\n${CHATTER}`, code: 1 }, "exit code 1"],
    ["a list, but with an exit code that is not 0", { out: tests(1), err: "CANARY why", code: 1 }, "exit code 1"],
    ["no output", {}, "no output, not even an empty list"],
    ["JSON that is cut off", { out: tests(3).slice(0, -5) }, "its output is no JSON"],
    ["JSON that is no list", { out: "{}" }, "its JSON is not a list of tests"],
    ["a list of something else", { out: "[1]" }, "its JSON is not a list of tests"],
    ["a test without a file", { out: '[{"file":"","name":"test"}]' }, "its JSON is not a list of tests"],
    ["a test with a blank file", { out: '[{"file":"   ","name":"test"}]' }, "its JSON is not a list of tests"],
    ["one sound test and one without a file", { out: '[{"file":"x.eval.ts","name":"a"},{"file":"","name":"b"}]' }, "its JSON is not a list of tests"],
    ["a rejection that nobody handles, with exit code 0", { err: REJECTION }, "an error that nobody handled"],
    ["the same after a lot of other text", { err: CHATTER + REJECTION }, "an error that nobody handled"],
    ["the same beside a sound list", { out: tests(1), err: REJECTION }, "an error that nobody handled"],
    ["a worker that dies, with exit code 0", { err: DEAD_WORKER }, "an error that nobody handled"],
  ])("%s: the reason, an exit code that is not 0, and no run", async (_, list, reason) => {
    const { code, said, started, results } = await withFake(tool, list);
    expect(said).toContain(`nothing was started. vitest list: ${reason}`);
    if (list.err) expect(said).toContain("CANARY why");
    expect({ code, started, results }).toEqual({ code: 1, started: ["list"], results: [] });
  });

  test.concurrent("an empty selection is no error, and there is no run either", async () => {
    const { code, said, started, results } = await withFake(tool, { out: "[]\n" });
    expect(said).toContain("No test matches these arguments");
    expect(said).not.toContain("could not be counted");
    expect({ code, started, results }).toEqual({ code: 0, started: ["list"], results: [] });
  });

  test.concurrent.each([
    ["a message", CHATTER],
    ["a count of 0 unhandled errors", "diagnostics: 0 unhandled errors during test collection\n"],
    ["a quotation of Vitest's line", `note: Vitest says "${HEADING}" then\n`],
    ["a quotation on a line of its own", `Vitest would say\n${HEADING}\nand then the error, of type: 'Unhandled Rejection'\n`],
  ])("tests, and on stderr %s: the series runs, and does not call its tests sessions", async (_, err) => {
    const { said, started } = await withFake(tool, { out: tests(7), err });
    expect(started).toEqual(["list", ...Array(runs).fill("run")]);
    expect(said).toContain("7 test(s) × 2 runs");
    expect(said).toContain(`${7 * runs} test runs`);
    expect(said).toContain("an estimate of the model sessions, not their number");
  });

  test.concurrent("the real Vitest and a pattern that matches nothing: an empty selection too", async () => {
    const { code, said, results, temp } = await series(tool, [PATTERN], {});
    expect(said).toContain("No test matches these arguments");
    expect({ code, results, temp }).toEqual({ code: 0, results: [], temp: [] });
  });

  test.concurrent.each([
    ["rejects", /CANARY nobody handles this[^]*vitest list: an error that nobody handled/],
    ["throws", /CANARY this file does not load[^]*vitest list: exit code 1/],
  ])("the real Vitest and a file that %s on load: no run", async (how, reason) => {
    const args = ["src/list-fixture/load.eval.ts", "--config", "src/list-fixture/vitest.config.ts"];
    const { code, said, results, temp } = await series(tool, args, { FIXTURE: how });
    expect(said).toMatch(reason);
    expect(said).not.toMatch(/run 1\/2|candidate 1\/2/);
    expect({ code, results, temp }).toEqual({ code: 1, results: [], temp: [] });
  });
});

describe("the tiers a series may hold", () => {
  const [SKILL, AGENT, RETRIEVAL, WORKFLOW] = ["skill", "agent", "retrieval", "workflow"].map((tier) => `${tier}:x > case`);
  const benchmark = TOOLS["eval:benchmark"];
  const unitTest = (name: string): ListedTest => ({ name, file: "C:/x/src/a.test.ts" });

  test.concurrent.each<[string, (string | ListedTest)[], RegExp]>([
    ["retrieval only", [RETRIEVAL], /1 of 1 test[^]*retrieval +1  x\.eval\.ts/],
    ["workflow only", [WORKFLOW, WORKFLOW], /2 of 2 test[^]*workflow +2 /],
    ["skill and retrieval", [SKILL, RETRIEVAL], /1 of 2 test[^]*retrieval +1 /],
    ["30 of the skill tier and one of the workflow tier", [...Array(30).fill(SKILL), WORKFLOW], /1 of 31 test[^]*workflow +1 /],
    ["agent and one without a suite", [AGENT, "no session sees the memory"], /1 of 2 test[^]*no known tier +1 /],
    ["a tier that is not known", ["other:x > case"], /1 of 1 test[^]*no known tier +1 /],
    [
      "a good tier anywhere but in front of the outermost suite",
      ["workflow:skill:x > case", "retrieval:x > skill:example", "other > agent:example > case", "other > skill:x", "skill:example"],
      /5 of 5 test[^]*workflow +1 [^]*retrieval +1 [^]*no known tier +3 /,
    ],
    ["a good tier of nothing", ["skill: > case", "agent: > case", "skill: > x > case"], /3 of 3 test[^]*no known tier +3 /],
    ["a unit test in a suite like the skill tier", [unitTest("skill:x > y")], /1 of 1 test[^]*not an eval +1  a\.test\.ts/],
    ["a unit test in a suite like the agent tier", [unitTest("agent:x > y")], /1 of 1 test[^]*not an eval +1  a\.test\.ts/],
    ["skill and such a unit test", ["skill:x > y", unitTest("skill:x > y")], /1 of 2 test[^]*not an eval +1 /],
  ])("eval:benchmark, %s: refused as a whole, before the first run", async (_, names, reason) => {
    const { code, said, started, results } = await withFake(benchmark, { out: listed(names) });
    expect(said).toContain("Nothing was started");
    expect(said).toMatch(reason);
    expect(said).toContain('-t "^skill:"');
    expect({ code, started, results }).toEqual({ code: 1, started: ["list"], results: [] });
  });

  test.concurrent.each<[string, string[]]>([
    ["skill", [SKILL]],
    ["agent", [AGENT]],
    ["skill and agent", [SKILL, AGENT]],
    ["an eval with the names of those unit tests", ["skill:x > y", "agent:x > y"]],
    ["the names of other tiers in suite and title", ["skill:workflow-retro > retrieval: of a workflow:x > case"]],
  ])("eval:benchmark, %s: both configurations run", async (_, names) => {
    const { started } = await withFake(benchmark, { out: listed(names) }, "no-such-workflow");
    expect(started).toEqual(["list", "run", "run", "run", "run"]);
  });

  test.concurrent("eval:benchmark, a pattern with the word workflow that matches nothing: an empty selection like any other", async () => {
    const { code, said, started, results } = await withFake(benchmark, { out: "[]\n" }, "no-such-workflow");
    expect(said).toContain("No test matches these arguments");
    expect({ code, started, results }).toEqual({ code: 0, started: ["list"], results: [] });
  });

  test.concurrent("eval:repeat takes every tier, and counts it", async () => {
    const { said, started } = await withFake(TOOLS["eval:repeat"], { out: listed([SKILL, AGENT, RETRIEVAL, WORKFLOW, "a unit test"]) });
    expect(said).toContain("5 test(s) × 2 runs");
    expect(started).toEqual(["list", "run", "run"]);
  });
});

describe("eval:benchmark says whether it measured what it announced", () => {
  const benchmark = TOOLS["eval:benchmark"];
  const two = (tier: string) => ({ out: listed([`${tier}:x > one`, `${tier}:x > two`]) });
  const bench = (candidate: string[], baseline: string[], tier = "skill", more: Record<string, string> = {}) =>
    withFake(benchmark, two(tier), PATTERN, { candidate, baseline }, more);
  const CODE = { complete: 0, no_result: 1, incomplete: 2 };
  const WORDS = { complete: "COMPLETE", no_result: "NO RESULT", incomplete: "INCOMPLETE" };
  type Row = [string, string[], string[], tier?: string, more?: Record<string, string>];

  const check = (status: keyof typeof CODE, runs: number) => async (_: string, ...[candidate, baseline, tier, more]: [string[], string[], string?, Record<string, string>?]) => {
    const { code, said, started, report } = await bench(candidate, baseline, tier, more);
    const json = JSON.parse(report["benchmark.json"]);
    const broken = Object.keys(JSON.parse(more?.BREAK ?? "{}")).length;
    expect({ code, status: json.completion.status, started }, said).toEqual({ code: CODE[status], status, started: ["list", ...Array(runs - broken).fill("run")] });
    expect(json.completion.runs).toHaveLength(runs);
    expect(json.delta.pass_rate === null).toBe(status === "no_result");
    for (const text of [said, report["benchmark.md"]]) expect(text).toMatch(new RegExp(`^\\W*${WORDS[status]}: `, "m"));
    expect(said).toContain(`${WORDS[status]}, exit code ${CODE[status]}. Full report: `);
    expect(said).not.toContain("crashed");
  };

  test.concurrent.each<Row>([
    ["all pass", ["P"], ["P"]],
    ["all fail", ["F"], ["F"]],
    ["passes and fails", ["P F", "P"], ["F", "P F"]],
    ["a lift below zero", ["F"], ["P"]],
    ["vitest ends with 1 for a reason of its own", ["P"], ["P"], "skill", { CODE: "1" }],
    ["a test with a second attempt", ["FP P"], ["P"]],
    ["one list on both sides that has descriptions missing", ["T"], ["T"], "agent"],
  ])("complete, exit code 0: %s", check("complete", 4));

  test.concurrent.each<Row>([
    ["one run left nothing", ["-", "P"], ["P"]],
    ["one run has a test without a record", ["P -", "P"], ["P"]],
    ["a test is in no record of either side", ["P -"], ["F -"]],
    ["the baseline has fewer", ["P"], ["P", "-"]],
    ["a second attempt of one test beside no record of the other", ["PP -"], ["P"]],
    ["second attempts in one run, nothing in the other", ["PP", "-"], ["P"]],
    ["a record is missing and vitest ends with 0", ["P s"], ["P"]],
    ["the judge or the measurement failed now and then", ["P J", "P"], ["F", "M F"]],
    ["one test does not compare", ["P"], ["P O"], "agent"],
    ["one run does not compare", ["P", "U P"], ["P"], "agent"],
    ["a test that nobody had listed", ["P P P"], ["P P P"]],
    ["a record says the other configuration", ["P", "P X"], ["P"]],
    ["the last run of the baseline cannot be started", ["P"], ["F"], "skill", { BREAK: '{"4":"ENOENT"}' }],
  ])("incomplete, exit code 2: %s", check("incomplete", 4));

  test.concurrent.each<Row>([
    ["no record of the baseline", ["P"], ["-"]],
    ["no verdict of the baseline", ["P"], ["J"]],
    ["each side has the other test", ["P -"], ["- P"]],
    ["verdicts on both sides, and nothing compares", ["P"], ["O"], "agent"],
    ["every record of the baseline says candidate", ["P"], ["X"]],
    ["no run of the baseline can be started", ["P"], ["P"], "skill", { BREAK: '{"3":"ENOENT","4":"ENOENT"}' }],
  ])("no lift, exit code 1: %s", check("no_result", 4));

  // The baseline would cost its sessions and could give no lift.
  test.concurrent.each<Row>([
    ["no record at all", ["-"], ["-"]],
    ["no record of the candidate", ["-"], ["P"]],
    ["no record, and vitest ends with 0", ["s"], ["s"]],
    ["only judge errors", ["J"], ["P"]],
    ["only runs that were not measured", ["M"], ["M"], "agent"],
    ["verdicts, but nobody knows the list of skills", ["U"], ["U"], "agent"],
    ["records of an unlisted test only", ["- - P"], ["P P P"]],
    ["every record of the candidate says baseline", ["X"], ["P"]],
    ["no run of the candidate can be started", ["P"], ["P"], "skill", { BREAK: '{"1":"ENOENT","2":"EMFILE"}' }],
  ])("no lift, exit code 1, and the baseline is not started: %s", check("no_result", 2));

  test.concurrent("why the baseline was not started: no verdict is one thing, nothing to compare with another", async () => {
    const [none, unknown] = await Promise.all([bench(["J"], ["P"]), bench(["U"], ["U"], "agent")]);
    expect(none.said).toContain("The baseline was not started: no candidate run has a verdict, so");
    expect(unknown.said).toContain("The baseline was not started: the candidate has verdicts, but none in a skill environment that can be compared (plugins/full/unknown), so");
    for (const { said, report } of [none, unknown]) {
      for (const text of [said, report["benchmark.md"]]) expect(text).toContain("baseline: not started");
      expect(JSON.parse(report["benchmark.json"]).completion).toMatchObject({ baseline_started: false, baseline: { without_record: 0, not_run: 4 } });
    }
  });

  test.concurrent("a run without a record of a test: how vitest ended, its error for this test, and all it said in a file", async () => {
    const { said, report } = await bench(["F -", "P"], ["P", "-"]);
    expect(said).toMatch(/candidate 1\/2 {2}✗ 0\/1 cases .*1 of 2 selected tests without a record \(vitest: exit code 1\)\n +skill:x > two: Error: CANARY the session of skill:x > two died\n/);
    expect(said).toMatch(/baseline {2}2\/2 {2}no record of any selected test \(vitest: exit code 1\)/);
    expect(Object.keys(report).sort()).toEqual(["benchmark.json", "benchmark.md", "vitest-baseline-2.log", "vitest-candidate-1.log"]);
    expect(report["vitest-candidate-1.log"]).toContain("the end of run 1 of the candidate");
    expect(report["vitest-baseline-2.log"]).toContain("the end of run 2 of the baseline");
    const { runs } = JSON.parse(report["benchmark.json"]).completion;
    expect(runs).toMatchObject([
      { config: "candidate", run: 1, exit_code: 1, signal: null, records: 1, output_file: "vitest-candidate-1.log" },
      { config: "candidate", run: 2, exit_code: 0, records: 2 },
      { config: "baseline", run: 1, exit_code: 0, records: 2 },
      { config: "baseline", run: 2, exit_code: 1, records: 0, output_file: "vitest-baseline-2.log" },
    ]);
    expect(new Set(runs.map((r: { invocation_id: string }) => r.invocation_id)).size).toBe(4);
    expect(runs[1]).not.toHaveProperty("output_file");
  });

  // ENOENT is an `error` and a `close`, so the run would count twice if both ended it. After EMFILE nothing else comes.
  test.concurrent.each([["ENOENT", /^spawn no-such-program ENOENT$/], ["throws", /null bytes/], ["EMFILE", /^spawn EMFILE$/]])(
    "a run that cannot be started (%s): the others are kept, and the report says why this one is not there",
    async (how, why) => {
      const { code, said, started, report } = await bench(["P"], ["F"], "skill", { BREAK: JSON.stringify({ 4: how }) });
      expect({ code, started }, said).toEqual({ code: 2, started: ["list", "run", "run", "run"] });
      const { completion, delta, run_summary } = JSON.parse(report["benchmark.json"]);
      expect(delta).toMatchObject({ pass_rate: 1, cases_compared: 2 });
      expect([run_summary.candidate.n, run_summary.baseline.n]).toEqual([4, 2]);
      expect(completion).toMatchObject({ status: "incomplete", baseline: { expected: 4, verdicts: 2, without_record: 2 } });
      expect(completion.runs.map((r: { error?: string }) => r.error)).toEqual([undefined, undefined, undefined, expect.stringMatching(why)]);
      expect(completion.runs[3]).toMatchObject({ config: "baseline", run: 2, exit_code: null, signal: null, records: 0 });
      expect(said.match(/^ *baseline {2}2\/2 {2}no record of any selected test \(vitest: could not be started, .+\)$/gm)).toHaveLength(1);
      expect(report["benchmark.md"]).toMatch(/^- baseline run 2, vitest: could not be started, .+$/m);
      expect(Object.keys(report).sort()).toEqual(["benchmark.json", "benchmark.md"]); // no log: nobody said anything
    },
  );

  test.concurrent("an error of a process that runs does not end it: its records count, and the error is in what it said", async () => {
    const { code, report } = await bench(["P"], ["F", "F -"], "skill", { BREAK: '{"3":"late","4":"late"}' });
    expect(code).toBe(2);
    const { completion } = JSON.parse(report["benchmark.json"]);
    expect(completion).toMatchObject({ baseline: { verdicts: 3, without_record: 1 }, runs: [{}, {}, { exit_code: 1, records: 2 }, { exit_code: 1, records: 1 }] });
    expect(completion.runs[3]).not.toHaveProperty("error");
    expect(report["vitest-baseline-2.log"]).toContain("Error: kill EPERM");
  });

  test.concurrent("eval:repeat ends with 1 and saves nothing when a run cannot be started, as before", async () => {
    const { code, said, started, results } = await withFake(TOOLS["eval:repeat"], two("skill"), PATTERN, ALL_PASS, { BREAK: '{"2":"ENOENT"}' }, ["-n", "2", "--label", "x"]);
    expect(said).toContain("spawn no-such-program ENOENT");
    expect({ code, started, results }).toEqual({ code: 1, started: ["list", "run"], results: [] });
  });

  test.concurrent("the error of a test whose name goes on in brackets is not given to the test without them", async () => {
    const list = { out: listed(["skill:x > a", "skill:x > a [ slow ]"]) };
    const { said } = await withFake(benchmark, list, PATTERN, { candidate: ["s -"], baseline: ["P"] }, {}, ["-n", "1"]);
    expect(said).toContain("        skill:x > a [ slow ]: Error: CANARY the session of skill:x > a [ slow ] died\n        the other 1: vitest's output has no error that is surely theirs\n");
    expect(said).not.toContain("skill:x > a: Error");
  });

  test.concurrent("letters whose bytes come one by one are the same letters in the log", async () => {
    const { report } = await bench(["-"], ["P"], "skill", { SAYS: "кіт, причина" });
    const log = report["vitest-candidate-1.log"];
    expect(log).not.toContain("\uFFFD");
    for (const letter of "кіт, причина") expect(log.split(letter).length - 1, letter).toBeGreaterThanOrEqual(2); // from both outputs
  });

  test.concurrent("a record of the other configuration: which run, what it says, and that it is in no number", async () => {
    const { said, report } = await bench(["P", "P X"], ["F"]);
    expect(said).toMatch(/candidate 2\/2 {2}✗ 1\/1 cases.*\n +1 record\(s\) say the configuration "baseline", but this process ran the candidate/);
    const { completion, run_summary } = JSON.parse(report["benchmark.json"]);
    expect([run_summary.candidate.n, run_summary.baseline.n]).toEqual([3, 4]);
    expect(completion.candidate).toMatchObject({ expected: 4, verdicts: 3, contradictory: 1, without_record: 0 });
    for (const text of [said, report["benchmark.md"]]) {
      expect(text).toContain("candidate: 3 of 4 verdicts, 1 with a record of another configuration");
      expect(text).toContain('so in none of the numbers: skill:x > two (candidate run 2; it says "baseline")');
    }
  });

  test.concurrent("a test that nobody had listed would change the lift, and does not", async () => {
    const { said, report } = await bench(["P P P"], ["P P F"]);
    expect(JSON.parse(report["benchmark.json"]).delta).toMatchObject({ pass_rate: 0, cases: 2 });
    for (const text of [said, report["benchmark.md"]]) expect(text).toMatch(/not in the list this benchmark began with.*: skill:x > not listed 2 \(candidate run 1, 2; baseline run 1, 2\)/);
  });

  test.concurrent("two tests of one full name: refused before the first run, because their records cannot be told apart", async () => {
    const twins = listed(["skill:x > one", "skill:x > twin", "skill:x > twin"]);
    const { code, said, started, results } = await withFake(benchmark, { out: twins });
    expect(said).toMatch(/Nothing was started: 1 full name\(s\) stand for more than one test[^]*x\.eval\.ts > skill:x > twin/);
    expect({ code, started, results }).toEqual({ code: 1, started: ["list"], results: [] });
  });

  test.concurrent.each([["1.5"], ["0"], ["-1"], ["NaN"], ["Infinity"], ["9007199254740992"], ["two"], [""], [undefined]])("-n %j is refused before anything is started", async (times) => {
    const { code, said, started, results } = await withFake(benchmark, two("skill"), PATTERN, ALL_PASS, {}, times === undefined ? ["-n"] : ["-n", times]);
    expect(said).toContain(`-n takes a whole number of runs, 1 or more, and not ${JSON.stringify(times ?? "")}. Nothing was started.`);
    expect({ code, started, results }).toEqual({ code: 1, started: [], results: [] });
  });

  test.concurrent("-n 1 is the least there is, and complete", async () => {
    const { code, started } = await withFake(benchmark, two("skill"), PATTERN, ALL_PASS, {}, ["-n", "1"]);
    expect({ code, started }).toEqual({ code: 0, started: ["list", "run", "run"] });
  });
});
