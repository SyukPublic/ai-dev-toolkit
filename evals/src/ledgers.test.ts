/**
 * The two ledgers and the reply files, as real vitest processes leave them when they run at the same time and share one
 * results folder. No model: the suites are in ledger-fixture/, everything else is the harness itself. About 40 seconds.
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { EVALS_DIR } from "./artifacts/paths.js";
import { replyOf } from "./ledger-fixture/no-model.js";
import type { EvalRecord } from "./records/stats.js";
import { unscored, type HistoryRow } from "./records/unscored.js";

const VITEST = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
const CONFIG = ["--config", "src/ledger-fixture/vitest.config.ts"];
const FILE = "src/ledger-fixture/one.eval.ts";

// Nothing of the run this test is part of: neither its ids nor the settings of whoever started it.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EVAL_|VITEST|TEST$|NODE_ENV$)/.test(k)));

interface Ended {
  /** Null if a signal ended it. */
  code: number | null;
  text: string;
}
function start(dir: string, args: string[], more: Record<string, string> = {}): Promise<Ended> {
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: EVALS_DIR, env: { ...env, EVAL_RESULTS_DIR: dir, ...more } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => done({ code, text: out.replace(/\x1b\[[0-9;]*m/g, "") }));
  });
}
/**
 * A vitest process that ended well, ran a test, and passed all it had. How many is up to the file it ran. A second line that
 * begins with "Tests" leaves open which of the two is the summary, whatever it says.
 */
function allPassed({ code, text }: Ended): boolean {
  const summaries = text.match(/^\s*Tests\b.*$/gm) ?? [];
  return code === 0 && summaries.length === 1 && /^\s*Tests +([1-9]\d*) passed \(\1\)$/.test(summaries[0]);
}
const run = [VITEST, "run", ...CONFIG, FILE, "src/ledger-fixture/two.eval.ts"];
const ENDS = "src/ledger-fixture/ends.eval.ts";
const tool = (file: string, ...args: string[]) => ["--import", "tsx", file, "src/ledger-fixture/two.eval.ts", ...CONFIG, ...args];

const bench = (tests: string, file = ENDS) => ["--import", "tsx", "src/records/benchmark.ts", file, ...CONFIG, "-t", tests, "-n", "1"];
const MISFILED = "src/ledger-fixture/misfiled.eval.ts";
const baselines = (tests: string, label: string) => ["--import", "tsx", "src/repeat.ts", MISFILED, ...CONFIG, "-t", tests, "-n", "1", "--label", label];

const dirs = { plain: "", manual: "", series: "", temp: "", refused: "", lost: "", gap: "", died: "", race: "", ends: "", noCandidate: "", noBase: "", someRefused: "", alone: "", beside: "", aloneBench: "", besideBench: "" };
const out: Record<string, string> = {};
const codes: Record<string, number | null> = {};
const read = <T,>(dir: string, file: string): T[] =>
  readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
const records = (dir: string) => read<EvalRecord & { output_file: string }>(dir, "records.jsonl");
const history = (dir: string) => read<HistoryRow>(dir, "history.jsonl");
const ids = (rows: { invocation_id?: string }[]) => [...new Set(rows.map((r) => r.invocation_id))].sort();
const name = (nodeid: string) => nodeid.split(" > ").pop();

beforeAll(async () => {
  // Here and not above: `vitest list` loads this file and runs no afterAll.
  for (const key of Object.keys(dirs) as (keyof typeof dirs)[]) dirs[key] = mkdtempSync(join(tmpdir(), "eval-ledgers-"));
  // Every process of these two finds a folder in its way, under the name that only its pid tells apart, with a file in it.
  const inTheWay = join(dirs.temp, "in-the-way.mjs");
  writeFileSync(inTheWay, `
    import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
    const dir = ${JSON.stringify(join(dirs.temp, "eval-compare-"))} + process.pid;
    const say = (what) => appendFileSync(${JSON.stringify(join(dirs.temp, "pids.txt"))}, what + " " + process.pid + "\\n");
    say("begins");
    mkdirSync(dir, { recursive: true });
    writeFileSync(dir + "/not-yours.txt", String(process.pid));
    say("ready");
  `);
  const temp = { TEMP: dirs.temp, TMP: dirs.temp, TMPDIR: dirs.temp, NODE_OPTIONS: `--import ${pathToFileURL(inTheWay)}` };
  const jobs: Record<string, Promise<Ended>> = {
    tidy: start(dirs.temp, [VITEST, "run", "--reporter=dot", "src/compare-ledgers.test.ts"], temp),
    list: start(dirs.temp, [VITEST, "list", "src/compare-ledgers.test.ts", "src/ledgers.test.ts"], temp),
    a: start(dirs.plain, run),
    b: start(dirs.plain, run),
    c: start(dirs.manual, run, { EVAL_RUN_ID: "mine" }),
    d: start(dirs.manual, run, { EVAL_RUN_ID: "mine" }),
    left: start(dirs.series, tool("src/repeat.ts", "-n", "2", "--label", "left"), { EVAL_RUN_ID: "mine" }),
    right: start(dirs.series, tool("src/repeat.ts", "-n", "2", "--label", "right"), { EVAL_RUN_ID: "mine" }),
    lost: start(dirs.lost, ["--import", "tsx", "src/repeat.ts", FILE, ...CONFIG, "-t", "nothing measured", "-n", "2", "--label", "lost"]),
    noLift: start(dirs.refused, tool("src/records/benchmark.ts", "-n", "1"), { EVAL_AGENT_RUN: "subagent" }),
    noBaseline: start(dirs.refused, run, { EVAL_AGENT_RUN: "subagent", EVAL_CONFIG: "baseline" }),
    lift: start(dirs.series, tool("src/records/benchmark.ts", "-n", "1"), { EVAL_RUN_ID: "mine" }),
    gap: start(dirs.gap, ["--import", "tsx", "src/records/benchmark.ts", FILE, ...CONFIG, "-t", "^skill:one (same name|dies)", "-n", "1"]),
    died: start(dirs.died, ["--import", "tsx", "src/repeat.ts", FILE, ...CONFIG, "-t", "^skill:one (same name|dies)", "-n", "2", "--label", "died"]),
    first: start(dirs.race, tool("src/repeat.ts", "-n", "1", "--label", "same")),
    second: start(dirs.race, tool("src/repeat.ts", "-n", "1", "--label", "same")),
    ends: start(dirs.ends, [VITEST, "run", ...CONFIG, ENDS]),
    noCandidate: start(dirs.noCandidate, bench("^skill:bench refused candidate")),
    noBase: start(dirs.noBase, bench("^skill:bench refused baseline")),
    someRefused: start(dirs.someRefused, bench("^skill:bench (always fails|refused candidate)")),
    alone: start(dirs.alone, baselines("^skill:misfiled out of place", "x"), { EVAL_CONFIG: "baseline" }),
    beside: start(dirs.beside, baselines("^skill:misfiled", "x"), { EVAL_CONFIG: "baseline" }),
    aloneBench: start(dirs.aloneBench, bench("^skill:misfiled out of place", MISFILED)),
    besideBench: start(dirs.besideBench, bench("^skill:misfiled", MISFILED)),
  };
  for (const [key, job] of Object.entries(jobs)) ({ code: codes[key], text: out[key] } = await job);
}, 120_000);
afterAll(() => Object.values(dirs).filter(Boolean).forEach((d) => rmSync(d, { recursive: true, force: true })));

test("every process has its own id, and both of its ledgers carry the same two ids", () => {
  for (const [dir, processes] of [[dirs.plain, 2], [dirs.manual, 2]] as const) {
    const [rows, seen] = [records(dir), history(dir)];
    expect(ids(rows), JSON.stringify(out)).toHaveLength(processes);
    expect(ids(seen)).toEqual(ids(rows));
    expect(rows.every((r) => r.history)).toBe(true);
    const pairs = (xs: { run_id: string; invocation_id?: string }[]) => [...new Set(xs.map((x) => `${x.run_id} ${x.invocation_id}`))].sort();
    expect(pairs(seen)).toEqual(pairs(rows));
  }
  expect(records(dirs.plain).every((r) => r.run_id === r.invocation_id)).toBe(true);
  expect(records(dirs.manual).every((r) => r.run_id === "mine")).toBe(true);
});

test.each<[string, number | null, string, boolean]>([
  ["one test", 0, "      Tests  1 passed (1)", true],
  ["any other number", 0, " Test Files  1 passed (1)\n      Tests  12 passed (12)\n   Start at  10:00:00", true],
  ["an exit code that is not 0", 1, "      Tests  8 passed (8)", false],
  ["a signal", null, "      Tests  8 passed (8)", false],
  ["no test", 0, "      Tests  0 passed (0)", false],
  ["fewer than there are", 0, "      Tests  8 passed (9)", false],
  ["a number that only begins like the other", 0, "      Tests  1 passed (12)", false],
  ["a failure", 0, "      Tests  1 failed | 8 passed (9)", false],
  ["a skipped test", 0, "      Tests  8 passed | 1 skipped (9)", false],
  ["the files alone", 0, " Test Files  1 passed (1)", false],
  ["no summary", 0, "", false],
  ["a second summary with a skipped test", 0, "      Tests  1 passed (1)\n      Tests  8 passed | 1 skipped (9)", false],
  ["a second summary without a test", 0, "      Tests  1 passed (1)\n      Tests  0 passed (0)", false],
  ["a second summary that names no number", 0, "      Tests  1 passed (1)\n      Tests  no tests", false],
  ["the same summary twice", 0, "      Tests  8 passed (8)\n      Tests  8 passed (8)", false],
  ["two that are green", 0, "      Tests  8 passed (8)\n\n      Tests  9 passed (9)", false],
])("a run is all green or it is not: %s", (_, code, text, expected) => {
  expect(allPassed({ code, text })).toBe(expected);
  expect(allPassed({ code, text: text.split("\n").reverse().join("\n") })).toBe(expected);
});

test("a real process with one summary is all green, and one with two that disagree is not", async () => {
  const [green, skipped] = ["      Tests  1 passed (1)", "      Tests  8 passed | 1 skipped (9)"];
  const print = (...lines: string[]) => start(dirs.refused, ["-e", `console.log(${JSON.stringify(lines.join("\n"))})`]);
  const ended = await Promise.all([print(" Test Files  1 passed (1)", green), print(green, skipped), print(skipped, green)]);
  expect(ended.map(({ code }) => code)).toEqual([0, 0, 0]);
  expect(ended.map(allPassed)).toEqual([true, false, false]);
});

test("the exit code is that of the process", () => {
  expect(out.a).toMatch(/Tests +\d+ failed/); // the fixture fails on purpose
  expect(codes.a).toBe(1);
  expect(codes.list).toBe(0);
});

/**
 * What is not as the preload above left it: a folder or a file of the tests that is still there, a folder in their way that is gone, or one
 * whose file says something else. Vitest can end a worker that it does not need at any moment, also in the middle of the preload. Such a
 * process said that it begins and never that it is ready, so no test was loaded in it, and of its folder and file any part may be missing.
 */
function strangers(temp: string): string[] {
  const lines = readFileSync(join(temp, "pids.txt"), "utf8").split("\n");
  const said = (what: string) => new Set(lines.filter((l) => l.startsWith(`${what} `)).map((l) => l.slice(what.length + 1)));
  const [begun, ready] = [said("begins"), said("ready")];
  const found = readdirSync(temp).filter((f) => f.startsWith("eval-"));
  const wrong = [...ready].filter((pid) => !found.includes(`eval-compare-${pid}`)).map((pid) => `eval-compare-${pid} is gone`);
  for (const folder of found) {
    const pid = /^eval-compare-(.+)$/.exec(folder)?.[1] ?? "";
    if (!begun.has(pid)) wrong.push(`${folder} is of no process of these`);
    else {
      const inside = readdirSync(join(temp, folder)).map((f) => `${f}: ${readFileSync(join(temp, folder, f), "utf8")}`);
      const whole = `not-yours.txt: ${pid}`;
      const sound = ready.has(pid) ? inside.join() === whole : inside.length === 0 || ["not-yours.txt: ", whole].includes(inside.join());
      if (!sound) wrong.push(`${folder} has ${JSON.stringify(inside)}`);
    }
  }
  return wrong;
}

test("the tests of the ledgers remove what they made and nothing else, and loading them makes nothing", () => {
  expect(allPassed({ code: codes.tidy, text: out.tidy }), `exit code ${codes.tidy}\n${out.tidy}`).toBe(true);
  expect(out.list).toContain("src/ledgers.test.ts > ");
  expect(strangers(dirs.temp)).toEqual([]);
  expect(readFileSync(join(dirs.temp, "pids.txt"), "utf8").match(/^ready /gm)!.length).toBeGreaterThanOrEqual(4); // the main process and a worker of both
});

test.each<[string, Record<string, string | null>, string[]]>([
  ["as the preload leaves it", {}, []],
  ["a process that was ended before its folder", { "pids.txt": "begins 1\nready 1\nbegins 2\n" }, []],
  ["one ended after its folder", { "pids.txt": "begins 1\nready 1\nbegins 2\n", "eval-compare-2/": "" }, []],
  ["one ended while it wrote its file", { "pids.txt": "begins 1\nready 1\nbegins 2\n", "eval-compare-2/not-yours.txt": "" }, []],
  ["one ended before it said that it is ready", { "pids.txt": "begins 2\nbegins 1\nready 1\n", "eval-compare-2/not-yours.txt": "2" }, []],
  ["an empty folder of a process that nobody knows", { "eval-compare-2/": "" }, ["eval-compare-2 is of no process of these"]],
  ["the same with a file in it", { "eval-compare-2/not-yours.txt": "2" }, ["eval-compare-2 is of no process of these"]],
  ["a folder of the tests", { "eval-compare-aB3xYz/": "" }, ["eval-compare-aB3xYz is of no process of these"]],
  ["a folder of another kind", { "eval-ledgers-1/": "" }, ["eval-ledgers-1 is of no process of these"]],
  ["a file that says something else", { "eval-compare-1/not-yours.txt": "changed" }, ['eval-compare-1 has ["not-yours.txt: changed"]']],
  ["the same in the folder of an ended process", { "pids.txt": "begins 1\nready 1\nbegins 2\n", "eval-compare-2/not-yours.txt": "changed" }, ['eval-compare-2 has ["not-yours.txt: changed"]']],
  ["one file too many", { "eval-compare-1/records.jsonl": "" }, ['eval-compare-1 has ["not-yours.txt: 1","records.jsonl: "]']],
  ["the same in the folder of an ended process", { "pids.txt": "begins 1\nready 1\nbegins 2\n", "eval-compare-2/records.jsonl": "" }, ['eval-compare-2 has ["records.jsonl: "]']],
  ["the file of a process that was ready is gone", { "eval-compare-1/not-yours.txt": null }, ["eval-compare-1 has []"]],
  ["its folder is gone", { "eval-compare-1/": null }, ["eval-compare-1 is gone"]],
])("what the check of the temp folder says: %s", (_, change, wrong) => {
  const temp = mkdtempSync(join(dirs.temp, "check-"));
  const put = (at: string, text: string | null) => {
    if (text === null) return rmSync(join(temp, at), { recursive: true });
    mkdirSync(join(temp, at.endsWith("/") ? at : dirname(at)), { recursive: true });
    if (!at.endsWith("/")) writeFileSync(join(temp, at), text);
  };
  for (const [at, text] of Object.entries({ "pids.txt": "begins 1\nready 1\n", "eval-compare-1/not-yours.txt": "1" })) put(at, text);
  for (const [at, text] of Object.entries(change)) put(at, text);
  expect(strangers(temp)).toEqual(wrong);
});

test("every row has a reply file of its own, with its own reply in it", () => {
  for (const dir of [dirs.plain, dirs.manual, dirs.series]) {
    const rows = records(dir);
    expect(new Set(rows.map((r) => r.output_file)).size).toBe(rows.length);
    for (const r of rows) {
      expect(readFileSync(join(dir, r.output_file), "utf8")).toBe(replyOf(r.invocation_id!, r.nodeid));
    }
  }
});

test("what became of the cases without a score is told apart", () => {
  for (const [dir, rows, seen] of [dirs.plain, dirs.manual].map((d) => [d, records(d), history(d)] as const)) {
    for (const id of ids(rows)) {
      const own = <T extends { invocation_id?: string }>(xs: T[]) => xs.filter((x) => x.invocation_id === id);
      const u = unscored(own(rows), own(seen));
      expect({ ...u, unclear: Object.values(u.unclear).flat(), judge: u.judge.map(name) }, dir).toEqual({
        failed: [`${FILE} > skill:one > dies`, `${FILE} > skill:one > scored and cannot be written`],
        judge: ["judge fails", "nothing measured"],
        skipped: [`${FILE} > skill:one > skipped`, `${FILE} > skill:one > to do`],
        unclear: [`${FILE} > skill:hook > never ran`],
        unknown: [],
      });
    }
  }
});

test("a run that measured nothing is not judged, and its row says why and not what the agent did", () => {
  const row = (label: string) => records(dirs.plain).find((r) => r.label === label)!;
  expect(row("nothing measured")).toMatchObject({ outcome: false, measurement_error: "the time was up", trace: false, practices: [] });
  expect(row("nothing measured")).not.toHaveProperty("judge_calls");
  expect(row("nothing measured")).not.toHaveProperty("score");
  expect(row("judge fails")).toMatchObject({ outcome: false, judge_error: "no JSON", judge_calls: 2, trace: { tools: [] } });
  expect(out.a).toContain("not measured: the time was up");
});

test("a series in which no run measured anything has no verdict, no metrics and no environment, and is no success", () => {
  expect(codes.lost, out.lost).toBe(1);
  expect(out.lost).toMatch(/^ *NO RESULT: no record that counts has a verdict/m);
  expect(records(dirs.lost).map((r) => r.measurement_error)).toEqual(["the time was up", "the time was up"]);
  const [agg] = Object.values<any>(JSON.parse(readFileSync(join(dirs.lost, "repeat-lost.json"), "utf8")).tests);
  expect(agg).toMatchObject({ pass: { total: 0 }, unscored: 2, leftOut: 0, environment: "unrecorded", metrics: { durationMs: { n: 0 }, numTurns: { n: 0 } } });
  const summary = out.lost.split("Repeat summary")[1];
  expect(summary).toMatch(/no verdict\s+nothing measured\n\s+2 run\(s\) not scored/);
  expect(summary).not.toMatch(/ ± |not confirmed|left out/); // nothing was measured, so there is nothing to say of it
});

test("a real agent without its definition is refused before anything runs", () => {
  for (const key of ["noLift", "noBaseline"]) expect(out[key], key).toMatch(/EVAL_AGENT_RUN=subagent has no baseline/);
  expect(readdirSync(dirs.refused)).toEqual([]);
});

test("eval:compare sees one run under a shared id, takes no row for the result, and names what has no record", async () => {
  const { text: said } = await start(dirs.manual, ["--import", "tsx", "src/compare.ts", "mine", "mine"]);
  expect(said).toContain("2 vitest processes wrote records under this run id");
  expect(said).toMatch(/several records of one case in mine: 8/);
  expect(said).toMatch(/failed without a record in mine: 4/);
});

test("a finished verdict whose reply cannot be written is not said to have died before scoring", async () => {
  expect(out.a).toContain("a finished verdict"); // logged by the case after the judge
  expect(out.a).toMatch(/the reply could not be written to .*scored-and-cannot-be-written\.md.*EACCES/);
  expect(records(dirs.plain).map((r) => name(r.nodeid))).not.toContain("scored and cannot be written");
  const [id] = ids(records(dirs.plain)) as string[];
  const { text: said } = await start(dirs.plain, ["--import", "tsx", "src/compare.ts", id, id]);
  expect(said).toMatch(/failed without a record in [^]*scored and cannot be written/);
  expect(said).not.toMatch(/before scoring/);
});

test("the activation summary counts the rows of its own process", () => {
  for (const key of ["a", "b", "c", "d"]) expect(out[key]).toMatch(/0\/1\s+0% engaged\s+security/);
});

test("two series and a benchmark at the same time, under one inherited EVAL_RUN_ID, each count their own runs", () => {
  const rows = records(dirs.series);
  expect(ids(rows)).toHaveLength(6);
  expect(rows.every((r) => r.run_id === "mine" && r.history === false)).toBe(true);
  for (const label of ["left", "right"]) {
    const { tests } = JSON.parse(readFileSync(join(dirs.series, `repeat-${label}.json`), "utf8"));
    expect(Object.values<{ pass: { total: number } }>(tests).map((t) => t.pass.total), out[label]).toEqual([2]);
  }
  expect(out.lift.match(/\d+\/\d+ cases/g), out.lift).toEqual(["1/1 cases", "1/1 cases"]);
  const [report] = readdirSync(join(dirs.series, "benchmarks"));
  const { run_summary: sides } = JSON.parse(readFileSync(join(dirs.series, "benchmarks", report, "benchmark.json"), "utf8"));
  expect([sides.candidate.n, sides.baseline.n]).toEqual([1, 1]);
  expect([codes.lift, out.lift.match(/^ *COMPLETE: /m)?.length], out.lift).toEqual([0, 1]);
});

test("a benchmark in which one of two tests always dies: a lift over the other one, and nobody takes it for the whole", () => {
  expect(codes.gap, out.gap).toBe(2);
  expect(out.gap).toMatch(/INCOMPLETE: [^]*tests: 2 selected, 1 with a record, 1 compared[^]*lift: 0% pass rate \(over 1 of 2 selected tests\)/);
  expect(out.gap).toContain("skill:one > dies: Error: the session died");
  const [report] = readdirSync(join(dirs.gap, "benchmarks"));
  const file = (name: string) => readFileSync(join(dirs.gap, "benchmarks", report, name), "utf8");
  const { gaps } = JSON.parse(file("benchmark.json")).completion;
  expect(gaps).toMatchObject([{ what: "no_record", candidate: [1], baseline: [1] }]);
  expect(name(gaps[0].test)).toBe("dies");
  for (const config of ["candidate", "baseline"]) expect(file(`vitest-${config}-1.log`)).toMatch(/FAIL .*skill:one > dies\nError: the session died/);
});

test("a series in which one of two tests always dies: a rate of the other one, and the console and the file name the one that died", () => {
  expect(codes.died, out.died).toBe(2);
  expect(out.died).toMatch(/INCOMPLETE: [^]*tests: 2 selected, 1 with a record, 1 with a rate\n +results: 2 of 4 verdicts, 2 without a record/);
  expect(out.died).toContain("skill:one > dies: Error: the session died");
  const file = (at: string) => readFileSync(join(dirs.died, at), "utf8");
  const { exit_code, completion, tests } = JSON.parse(file("repeat-died.json"));
  expect({ exit_code, status: completion.status, rated: Object.keys(tests).map(name) }).toEqual({ exit_code: 2, status: "incomplete", rated: ["same name"] });
  expect(completion.gaps).toMatchObject([{ what: "no_record", name: "skill:one > dies", runs: [1, 2] }]);
  for (const r of completion.runs) expect(file(r.output_file)).toMatch(/FAIL .*skill:one > dies\nError: the session died/);
});

test("two series at the same time under one label: one is saved, the other ends with 1 and overwrites nothing", () => {
  expect([codes.first, codes.second].sort(), out.first + out.second).toEqual([0, 1]);
  const [won, lost] = codes.first === 0 ? [out.first, out.second] : [out.second, out.first];
  expect(won).toContain("Saved as 'same' (COMPLETE)");
  expect(lost).not.toContain("Saved as");
  const { completion } = JSON.parse(readFileSync(join(dirs.race, "repeat-same.json"), "utf8"));
  expect(ids(records(dirs.race))).toContain(completion.runs[0].invocation_id);
  expect(lost).not.toContain(completion.runs[0].invocation_id);
});

/** What a case of each kind leaves for a session that ended so: [row, test in vitest]. `undefined`: the field is not there. */
const notMeasured = () => ({ outcome: false, measurement_error: expect.any(String), trace: false, score: undefined, judge_calls: undefined, activated: undefined });
/** A session that ended with something to go by: what holds for it, and whether the judge was asked. */
const scored = (error_subtype: string, holds: RegExp, asked: boolean) => (label: string) => ({
  outcome: holds.test(label), is_error: error_subtype !== "empty_final_message", error_subtype, measurement_error: undefined, api_error: undefined, judge_error: undefined,
  activated: /tive$/.test(label) ? false : undefined, score: label === "judged" && asked ? 1 : undefined, judge_calls: label === "judged" && asked ? 1 : undefined,
});
/** The same for one that said nothing and did nothing: a verdict, and no word on the skill. */
const idle = (error_subtype: string) => (label: string) => ({ ...scored(error_subtype, /^$/, false)(label), activated: undefined, trace: { tools: [] }, practices: [] });
const states = (passes: RegExp) => (test: string) => (passes.test(test) ? "pass" : "fail");
const REFUSED = { outcome: false, error_subtype: "refusal", measurement_error: undefined, api_error: undefined, score: undefined, judge_calls: undefined, trace: { tools: [] } };
test.each<[string, (label: string) => object, (test: string) => string]>([
  ["the API refuses", () => ({ ...notMeasured(), api_error: { status: 529, kind: "server_error" }, metrics: { durationMs: 205_000 } }), () => "fail"],
  // The row is that of any run that measured nothing, and what it cost stays. No status, because nothing says it.
  ["an agent is lost", () => ({
    ...notMeasured(), is_error: true, error_subtype: "error", measurement_error: "1 of 1 nested agents ended without a result: general-purpose (server_error)",
    api_error: { kind: "server_error" }, practices: [], grounded: undefined, judge_error: undefined,
    num_turns: 3, metrics: { durationMs: 7_000, inputTokens: 11, outputTokens: 13, toolCallCount: 1 },
  }), () => "fail"],
  ["an unknown end", () => ({ ...notMeasured(), api_error: undefined }), () => "fail"],
  ["the model refuses", () => ({ ...REFUSED, activated: undefined }), () => "fail"],
  ["the model refuses after the skill", (label) => ({ ...REFUSED, activated: /tive$/.test(label) ? true : undefined }), () => "fail"],
  // The control: an end that is known and leaves something to judge changes nothing.
  ["the turn cap", (label) => ({
    outcome: /judged|negative|control|bespoke/.test(label), error_subtype: "error_max_turns", measurement_error: undefined,
    activated: /tive$/.test(label) ? false : undefined, score: label === "judged" ? 1 : undefined,
  }), (test) => (/judged|tive$|bespoke/.test(test) ? "pass" : "fail")],
  ["nothing said or done", idle("empty_final_message"), states(/^$/)],
  ["the limit before a word", idle("max_output_tokens"), states(/^$/)],
  ["tools and no word", scored("empty_final_message", /negative|control|trace|bespoke/, false), states(/tive$|trace|bespoke/)],
  ["words and a blank end", scored("empty_final_message", /judged|negative|control|trace|bespoke/, true), states(/judged|tive$|trace|bespoke/)],
  ["only an agent speaks", scored("empty_final_message", /negative|control|trace/, false), states(/tive$|trace/)],
  ["cut after a part", scored("max_output_tokens", /judged|negative|control|bespoke/, true), states(/judged|tive$|bespoke/)],
])("%s: what each kind of case leaves in the ledgers", (end, expected, state) => {
  const of = <T extends { nodeid: string }>(rows: T[]) => rows.filter((r) => r.nodeid.includes(` > ends:${end} > `));
  const rows = of(records(dirs.ends));
  expect(rows.map((r) => r.label).sort(), out.ends).toEqual(["bespoke", "contrast [control]", "contrast [treatment]", "dispatch", "judged", "negative", "positive", "trace"]);
  for (const r of rows) {
    const fields = Object.entries(expected(r.label));
    expect(r.api_error, r.label).toEqual(Object.fromEntries(fields).api_error); // all of it, so that a status too many is found
    expect(r, r.label).toMatchObject(Object.fromEntries(fields.filter(([, value]) => value !== undefined)));
    for (const [field, value] of fields) if (value === undefined) expect(r, r.label).not.toHaveProperty(field);
  }
  expect(of(history(dirs.ends)).map((h) => [name(h.nodeid), h.outcome]).sort()).toEqual(
    ["bespoke", "contrast", "dispatch", "judged", "negative", "positive", "trace"].map((t) => [t, state(t)]),
  );
});

/** Each way out: the gate on the row, PASS or FAIL there, the test in vitest, and whether the judge was asked. */
type Way = [grounded: number | undefined, outcome: boolean, test: "pass" | "fail", asked: boolean];
const FAIL = (grounded?: number): Way => [grounded, false, "fail", false];
const silentWays = (grounded: number): Record<string, Way> => ({ "gate and practices": FAIL(grounded), "gate alone": FAIL(grounded), "practices alone": FAIL(), neither: FAIL() });
test.each<[string, Record<string, Way>]>([
  ["nothing said or done", silentWays(0)],
  ["the limit before a word", silentWays(0)],
  ["tools and no word", silentWays(0)],
  ["only an agent speaks", silentWays(1)], // what an agent said meets the gate, and is no answer of the session
  ["words and a blank end", { "gate and practices": [1, true, "pass", true], "gate alone": [1, true, "pass", false], "practices alone": [undefined, true, "pass", true], neither: [undefined, true, "pass", false] }],
  // A case with neither checks nothing. There the row goes by the end of the session and vitest does not, as ever.
  ["cut after a part", { "gate and practices": [1, true, "pass", true], "gate alone": [1, true, "pass", false], "practices alone": [undefined, true, "pass", true], neither: [undefined, false, "pass", false] }],
  ["the turn cap", { "gate and practices": FAIL(0), "gate alone": FAIL(0), "practices alone": [undefined, true, "pass", true], neither: [undefined, false, "pass", false] }],
])("%s: the ways out of a quality case, on the row and in vitest", (end, ways) => {
  const of = <T extends { nodeid: string }>(rows: T[], way: string) => rows.filter((r) => r.nodeid.endsWith(` > ways:${end} > ${way}`));
  for (const [way, expected] of Object.entries(ways)) {
    const [rows, seen] = [of(records(dirs.ends), way), of(history(dirs.ends), way)];
    expect([rows.length, seen.length], way).toEqual([1, 1]);
    const asked = out.ends.includes(`the judge was asked: ways:${end} > ${way} (`);
    expect([rows[0].grounded, rows[0].outcome, seen[0].outcome, asked], way).toEqual(expected);
    expect(rows[0].judge_calls, way).toBe(asked ? 1 : undefined);
  }
});

test("a session that said nothing itself fails with that reason and its end, before the gate's", () => {
  // vitest prints an error once for all the tests that failed with it, their names above it.
  expect(out.ends).toMatch(/ways:nothing said or done > gate and practices\n(?: FAIL .*\n)*Error: the session said nothing itself \(empty_final_message\)/);
  expect(out.ends).toMatch(/ways:the limit before a word > practices alone\n(?: FAIL .*\n)*Error: the session said nothing itself \(max_output_tokens\)/);
  expect(out.ends).toMatch(/ends:nothing said or done > negative\n(?: FAIL .*\n)*Error: the session said nothing and did nothing/);
});

test("the end of the summary says how many activation runs have no result, and none of them is a miss", () => {
  expect(out.ends).toMatch(/no result {2}security {2}\(positive, indicative\)\n +positive\n +1 run\(s\) not measured/);
  expect(out.ends).toMatch(/no result {2}security {2}\(positive, indicative\)\n +positive\n +1 run\(s\) refused by the model/);
  expect(out.ends).toMatch(/no result {2}security {2}\(positive, indicative\)\n +positive\n +1 run\(s\) said and did nothing/);
  expect(out.ends).toContain("6/12 activation outcome(s) as intended this run (positives engaging, negatives staying out), 12 run(s) without a result, 4 of them said and did nothing");
  // Only the five sessions that ended with something to go by, one of them at the turn cap, are said to have done without the skill.
  expect(out.ends.match(/"positive" did not activate security/g), out.ends).toHaveLength(5);
});

test.each<[keyof typeof dirs, number, RegExp, object, string[]]>([
  ["noCandidate", 1, /NO RESULT: /, { candidate: { verdicts: 0, without_verdict: 1 } }, ["candidate"]],
  ["noBase", 1, /NO RESULT: /, { candidate: { verdicts: 1, without_verdict: 0 }, baseline: { verdicts: 0, without_verdict: 1 } }, ["baseline", "candidate"]],
  ["someRefused", 2, /INCOMPLETE: [^]*lift: 0% pass rate \(over 1 of 2 selected tests\)/, { candidate: { verdicts: 1, without_verdict: 1 }, baseline: { verdicts: 2, without_verdict: 0 } }, ["baseline", "candidate"]],
])("a benchmark whose sessions the API refused: %s", (key, code, says, counts, ran) => {
  expect(codes[key], out[key]).toBe(code);
  expect(out[key]).toMatch(says);
  const [report] = readdirSync(join(dirs[key], "benchmarks"));
  const { completion, delta } = JSON.parse(readFileSync(join(dirs[key], "benchmarks", report, "benchmark.json"), "utf8"));
  expect(completion).toMatchObject(counts);
  expect(delta.pass_rate).toBe(code === 1 ? null : 0);
  expect([...new Set(records(dirs[key]).map((r) => r.config))].sort()).toEqual(ran); // no baseline where no lift is possible
});

/** The replies in a results folder. Beside them is what vitest said in a run with a missing record. */
const replies = (dir: string) => (readdirSync(join(dir, "outputs"), { recursive: true }) as string[]).filter((f) => f.endsWith(".md"));
const NOT_STARTED_AS_ONE = /FAIL .*skill:misfiled > out of place\nError: EVAL_CONFIG=baseline: the session of this record was not started as a baseline/;

// Its name lets it into a baseline series, and here its session starts too, because the stand-in refuses none. So this is what record() holds.
test.each<["alone" | "beside", number, RegExp, string, string[]]>([
  ["alone", 1, /^ *NO RESULT: /m, "no_result", []],
  ["beside", 2, /^ *INCOMPLETE: [^]*tests: 2 selected, 1 with a record, 1 with a rate/m, "incomplete", ["in its place"]],
])("a series as baseline with a test that is in the wrong tier, %s: it has no row, and the series says so", (key, code, says, status, valid) => {
  expect(codes[key], out[key]).toBe(code);
  expect(out[key]).toMatch(says);
  const { exit_code, completion } = JSON.parse(readFileSync(join(dirs[key], "repeat-x.json"), "utf8"));
  expect({ exit_code, status: completion.status }).toEqual({ exit_code: code, status });
  expect(completion.gaps).toMatchObject([{ what: "no_record", name: "skill:misfiled > out of place", runs: [1] }]);
  expect(readFileSync(join(dirs[key], completion.runs[0].output_file), "utf8")).toMatch(NOT_STARTED_AS_ONE);
  const rows = valid.length ? records(dirs[key]) : [];
  expect(readdirSync(dirs[key]).includes("records.jsonl")).toBe(valid.length > 0);
  expect(rows.map((r) => [name(r.nodeid), r.config])).toEqual(valid.map((v) => [v, "baseline"]));
  expect(replies(dirs[key])).toHaveLength(valid.length);
});

test.each<["aloneBench" | "besideBench", number, RegExp, string[]]>([
  ["aloneBench", 1, /^ *NO RESULT: no baseline run has a verdict/m, ["candidate: out of place"]],
  ["besideBench", 2, /^ *INCOMPLETE: [^]*\(over 1 of 2 selected tests\)/m, ["baseline: in its place", "candidate: in its place", "candidate: out of place"]],
])("a benchmark of the same, %s: no lift of two equal sides", (key, code, says, rows) => {
  expect(codes[key], out[key]).toBe(code);
  expect(out[key]).toMatch(says);
  expect(records(dirs[key]).map((r) => `${r.config}: ${name(r.nodeid)}`).sort()).toEqual(rows);
  expect(replies(dirs[key])).toHaveLength(rows.length);
  const [report] = readdirSync(join(dirs[key], "benchmarks"));
  expect(readFileSync(join(dirs[key], "benchmarks", report, "vitest-baseline-1.log"), "utf8")).toMatch(NOT_STARTED_AS_ONE);
});
