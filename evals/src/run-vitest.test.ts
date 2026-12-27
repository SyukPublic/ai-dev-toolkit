/**
 * No series without a count: eval:repeat and eval:benchmark start nothing when nobody can say how many tests they are about to
 * run. And no benchmark and no baseline series of a test that has no baseline, no series of one that leaves no record, nor any of the
 * two that ends as if it had measured what it did not. Both are run as they are, with list-fixture/fake-vitest.mjs in the place of Vitest, and a few times with the
 * real one, which list-fixture/only-list.mjs lets count tests and do nothing else. No model.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EVALS_DIR } from "./artifacts/paths.js";
import type { ListedTest } from "./run-vitest.js";

const fixture = (file: string) => pathToFileURL(join(EVALS_DIR, "src/list-fixture", file)).href;
const [FAKE, ONLY_LIST] = [fixture("fake-vitest.mjs"), fixture("only-list.mjs")];
const VITEST = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
/** Matches no suite: if the real Vitest were started after all, it would find nothing to run. */
const PATTERN = "no-such-suite";
const TOOLS = { "eval:repeat": "src/repeat.ts", "eval:benchmark": "src/records/benchmark.ts" };
/** What a command and its fixtures read. Whatever else a test sets is a switch of fake-vitest.mjs. */
const SETTING = /^(EVAL_|FIXTURE$)/;
/** An environment without anything in it that speaks to the harness, to vitest or to a fixture. */
const without = (outside: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(outside).filter(([k]) => !/^(EVAL_|FIXTURE$|FAKE_VITEST$|VITEST|TEST$|NODE_ENV$)/.test(k)));

let base = "";
beforeAll(() => void (base = mkdtempSync(join(tmpdir(), "eval-count-"))));
afterAll(() => {
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/**
 * `there`: files that are in the results before, by their names. `outside`: the environment that the tests were started in. `dir`: the
 * folder of an earlier one, whose results and commands are then there too.
 */
async function series(tool: string, args: string[], more: Record<string, string>, preload: string[] = [], times = ["-n", "2"], there: Record<string, string> = {}, outside = process.env, dir = mkdtempSync(join(base, "series-"))) {
  const started = join(dir, "started.txt");
  const results = join(dir, "results");
  if (Object.keys(there).length) mkdirSync(results);
  for (const [name, text] of Object.entries(there)) writeFileSync(join(results, name), text);
  const part = (setting: boolean) => Object.fromEntries(Object.entries(more).filter(([k]) => SETTING.test(k) === setting));
  const NODE_OPTIONS = [outside.NODE_OPTIONS, `--import ${ONLY_LIST}`].filter(Boolean).join(" ");
  const child = spawn(process.execPath, ["--import", "tsx", ...preload.flatMap((p) => ["--import", p]), tool, ...args, ...times], {
    cwd: EVALS_DIR,
    env: {
      ...without(outside), TEMP: dir, TMP: dir, TMPDIR: dir, EVAL_RESULTS_DIR: results, NODE_OPTIONS,
      FAKE_VITEST: JSON.stringify({ ...part(false), STARTED: started }), ...part(true),
    },
    timeout: 60_000, // a wrong number of runs, once accepted, would go on for years, and longer than this test
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (d) => (said += d));
  const code = await new Promise((done) => child.on("close", done));
  return {
    dir,
    code,
    said: said.replace(/\x1b\[[0-9;]*m/g, ""),
    /** The commands Vitest was started with, the real one or the other. */
    started: existsSync(started) ? readFileSync(started, "utf8").trim().split("\n") : [],
    results: existsSync(results) ? readdirSync(results) : [],
    read: (file: string) => readFileSync(join(results, file), "utf8"),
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
/** What the runs leave, see fake-vitest.mjs. */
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
    const { code, said, started, results, temp } = await series(tool, [PATTERN], {});
    expect(said).toContain("No test matches these arguments");
    expect({ code, started, results, temp }).toEqual({ code: 0, started: ["list"], results: [], temp: [] });
  });

  test.concurrent.each([
    ["rejects", /CANARY nobody handles this[^]*vitest list: an error that nobody handled/],
    ["throws", /CANARY this file does not load[^]*vitest list: exit code 1/],
  ])("the real Vitest and a file that %s on load: no run", async (how, reason) => {
    const args = ["src/list-fixture/load.eval.ts", "--config", "src/list-fixture/vitest.config.ts"];
    const { code, said, started, results, temp } = await series(tool, args, { FIXTURE: how });
    expect(said).toMatch(reason);
    expect(said).not.toMatch(/run 1\/2|candidate 1\/2/);
    expect({ code, started, results, temp }).toEqual({ code: 1, started: ["list"], results: [], temp: [] });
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
    // eval:repeat refuses these tests as well while the variable is set, and takes no others but these two tiers.
    expect(said).toContain("\n  No other test has a baseline. Narrow the selection to these two, for example with one of\n");
    expect(said).toContain("\n  For retrieval or workflow, unset EVAL_CONFIG and use eval:repeat.\n");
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

  test.concurrent.each<[string, string[]]>([
    ["each of the four", [SKILL, AGENT, RETRIEVAL, WORKFLOW]],
    ["skill", [SKILL]],
    ["agent", [AGENT]],
    ["retrieval", [RETRIEVAL]],
    ["workflow", [WORKFLOW]],
  ])("eval:repeat takes every tier, and counts it: %s", async (_, names) => {
    const { said, started } = await withFake(TOOLS["eval:repeat"], { out: listed(names) });
    expect(said).toContain(`${names.length} test(s) × 2 runs`);
    expect(started).toEqual(["list", "run", "run"]);
  });

  test.concurrent.each<[string, (string | ListedTest)[], RegExp]>([
    ["a unit test in a suite like a tier", [unitTest("skill:x > y")], /1 of 1 test[^]*not an eval +1  a\.test\.ts/],
    ["an eval and such a unit test", ["skill:x > y", unitTest("workflow:x > y")], /1 of 2 test[^]*not an eval +1  a\.test\.ts/],
    ["an eval without a suite", ["no session sees the memory"], /1 of 1 test[^]*no known tier +1  x\.eval\.ts/],
    ["a tier that is not known, and one of nothing", ["other:x > case", "skill: > case"], /2 of 2 test[^]*no known tier +2 /],
    ["a good tier anywhere but in front", ["other > skill:x > case", SKILL], /1 of 2 test[^]*no known tier +1 /],
    ["all four tiers and one test more", [SKILL, AGENT, RETRIEVAL, WORKFLOW, "alone"], /1 of 5 test[^]*no known tier +1 /],
  ])("eval:repeat, %s: refused as a whole, before the first run", async (_, names, reason) => {
    const { code, said, started, results } = await withFake(TOOLS["eval:repeat"], { out: listed(names) });
    expect(said).toMatch(/Nothing was started: .* not known to leave a record/);
    expect(said).toMatch(reason);
    expect({ code, started, results }).toEqual({ code: 1, started: ["list"], results: [] });
  });

  const labelled = (names: (string | ListedTest)[], env: Record<string, string>, args = ["-n", "2", "--label", "baseline"], dir?: string) =>
    series(TOOLS["eval:repeat"], [PATTERN], { LIST: JSON.stringify({ out: listed(names) }), RUNS: JSON.stringify(ALL_PASS), ...env }, [FAKE], args, {}, process.env, dir);
  const UNSET = "For retrieval or workflow, unset EVAL_CONFIG.";
  const NO_RECORD = "is refused without the variable too: it is not known to leave a record.";

  test.concurrent.each<[string, (string | ListedTest)[], RegExp, string[]]>([
    ["retrieval only", [RETRIEVAL], /: 1 of 1 test[^]*retrieval +1  x\.eval\.ts/, [UNSET]],
    ["workflow only", [WORKFLOW], /: 1 of 1 test[^]*workflow +1 /, [UNSET]],
    ["30 that have one, and last in the list one that has none", [...Array.from({ length: 29 }, (_, i) => `${SKILL} ${i}`), AGENT, WORKFLOW], /: 1 of 31 test[^]*workflow +1 /, [UNSET]],
    ["all four tiers", [SKILL, AGENT, RETRIEVAL, WORKFLOW], /: 2 of 4 test[^]*retrieval +1 [^]*workflow +1 /, [UNSET]],
    ["a tier that is not known", ["other:x > case"], /: 1 of 1 test[^]*no known tier +1 /, [NO_RECORD]],
    ["a unit test in a suite like the skill tier", [SKILL, unitTest("skill:x > y")], /: 1 of 2 test[^]*not an eval +1  a\.test\.ts/, [NO_RECORD]],
    ["a tier without a baseline and no tier", [SKILL, WORKFLOW, "alone"], /: 2 of 3 test[^]*workflow +1 [^]*no known tier +1 /, [UNSET, NO_RECORD]],
  ])("eval:repeat as baseline, %s: refused as a whole, before the first run", async (_, names, reason, advice) => {
    const { code, said, started, results } = await labelled(names, { EVAL_CONFIG: "baseline" });
    expect(said).toMatch(/Nothing was started: \d+ of \d+ test\(s\) have no baseline, and EVAL_CONFIG=baseline asks for one\./);
    expect(said).toMatch(reason);
    expect(said).toContain('-t "^skill:"   -t "^agent:"   -t "^(skill|agent):"');
    // To unset it is advised where that helps, and nowhere else.
    expect([UNSET, NO_RECORD].filter((line) => said.includes(line))).toEqual(advice);
    expect({ code, started, results }).toEqual({ code: 1, started: ["list"], results: [] });
  });

  test.concurrent("eval:repeat as baseline: the refusal leaves the label free, and tests that have one are run and saved under it", async () => {
    const refused = await labelled([SKILL, WORKFLOW], { EVAL_CONFIG: "baseline" });
    expect({ code: refused.code, results: refused.results }).toEqual({ code: 1, results: [] });
    const { code, said, started, results, read } = await labelled([SKILL, AGENT], { EVAL_CONFIG: "baseline" }, undefined, refused.dir);
    expect({ code, started, results: results.sort() }, said).toEqual({ code: 0, started: ["list", "list", "run", "run"], results: ["records.jsonl", "repeat-baseline.json"] });
    expect(JSON.parse(read("repeat-baseline.json"))).toMatchObject({ exit_code: 0, completion: { status: "complete" } });
    expect(new Set(read("records.jsonl").trim().split("\n").map((l) => JSON.parse(l).config))).toEqual(new Set(["baseline"]));
  });

  // The name of a file, which chooses no configuration.
  test.concurrent.each<[string, Record<string, string>]>([["not set", {}], ["candidate", { EVAL_CONFIG: "candidate" }]])("eval:repeat --label baseline with EVAL_CONFIG %s: every tier runs", async (_, env) => {
    const { code, said, started, results } = await labelled([SKILL, AGENT, RETRIEVAL, WORKFLOW], env);
    expect({ code, started, results: results.sort() }, said).toEqual({ code: 0, started: ["list", "run", "run"], results: ["records.jsonl", "repeat-baseline.json"] });
  });

  test.concurrent("eval:repeat as baseline, and nothing matches: an empty selection like any other", async () => {
    const { code, said, started, results } = await labelled([], { EVAL_CONFIG: "baseline" });
    expect(said).toContain("No test matches these arguments");
    expect({ code, started, results }).toEqual({ code: 0, started: ["list"], results: [] });
  });

  // The suites themselves, by the real `vitest list`. If they are not refused, their runs are stopped by only-list.mjs, and this fails.
  test.concurrent.each([["sandbox-write.eval.ts", 5], ["memory-isolation.eval.ts", 1]])("eval:repeat and the safety suite %s: refused", async (file, n) => {
    const { code, said, started, results } = await series(TOOLS["eval:repeat"], [file], {});
    expect(started).toEqual(["list"]);
    expect(said).toMatch(new RegExp(`Nothing was started: ${n} of ${n} test[^]*no known tier +${n}  ${file}`));
    expect({ code, results }).toEqual({ code: 1, results: [] });
  });
});

describe("what these tests start can do no harm", () => {
  test.concurrent.each([["run", PATTERN], ["watch", PATTERN], [PATTERN], ["--run", PATTERN]])("the real Vitest, asked for anything but a list, ends before it is loaded: %j %j", async (...args) => {
    const { code, said, started, results } = await series(VITEST, args, {}, [], []);
    expect(said).toContain("only-list.mjs: the real vitest was to do");
    expect(said).not.toMatch(/RUN|DEV|No test files found/);
    expect({ code, started, results }).toEqual({ code: 86, started: [String(args[0])], results: [] });
  });

  // Without arguments the real one would run every eval there is, and this file again, if the block did not hold. So another file of its name
  // stands in for it, which does nothing but leave a mark when it is loaded.
  test.concurrent("the same without any argument, by a vitest.mjs that only says whether it was loaded", async () => {
    const start = async (...args: string[]) => {
      const dir = mkdtempSync(join(base, "entry-"));
      const [entry, mark] = [join(dir, "vitest.mjs"), join(dir, "loaded.txt")];
      writeFileSync(entry, `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(mark)}, "");\n`);
      const { code, started } = await series(entry, args, {}, [], []);
      return { code, started, loaded: existsSync(mark) };
    };
    const [none, list] = await Promise.all([start(), start("list")]);
    expect(none).toEqual({ code: 86, started: ["undefined"], loaded: false });
    expect(list).toEqual({ code: 0, started: ["list"], loaded: true }); // so the mark does come if it is let through
  });

  // `../controlled.txt` is a file beside the results, in the folder of this one series.
  test.concurrent("nothing in the environment of the tests says what the stand-in does, or where it writes", async () => {
    const switches = { MEANWHILE: "../controlled.txt", HISTORY: "FFFFFF", CODE: "7", FULL: "1", BREAK: '{"1":"ENOENT"}', SAYS: "CANARY", RUNS: '{"candidate":["-"]}', LIST: "{}", STARTED: join(base, "not-by-us.txt") };
    const outside = { ...process.env, ...switches, FAKE_VITEST: JSON.stringify(switches), EVAL_REPEAT_MAX: "1", EVAL_ACTIVATION_FAIL_N: "1", FIXTURE: "throws" };
    const LIST = JSON.stringify({ out: listed(["workflow:x > one"]) });
    const run = (more: object) => series(TOOLS["eval:repeat"], [PATTERN], { LIST, RUNS: JSON.stringify({ candidate: ["F"] }), ...more }, [FAKE], ["-n", "2", "--label", "x"], { "../controlled.txt": "mine" }, outside);
    const [plain, path] = await Promise.all([run({}), run({ MEANWHILE: "../controlled.txt" })]);
    for (const { code, said, started, results, read } of [plain, path]) {
      expect({ code, started, results: results.sort(), control: read("../controlled.txt") }, said).toEqual({ code: 0, started: ["list", "run", "run"], results: ["records.jsonl", "repeat-x.json"], control: "mine" });
      expect(said).not.toContain("CANARY");
      expect(JSON.parse(read("repeat-x.json"))).toMatchObject({ exit_code: 0, activation_floor: { status: "not_judged", threshold: 5, cases: [{ measured: 2 }] } });
    }
    expect(existsSync(switches.STARTED)).toBe(false);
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
    ["each side has a verdict of the other test only, and the rest was not measured", ["P M"], ["M P"]],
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

describe("eval:repeat says whether it measured what it announced", () => {
  interface More {
    tier?: string;
    list?: (string | ListedTest)[];
    env?: Record<string, string>;
    args?: string[];
    there?: Record<string, string>;
  }
  const repeat = (runs: string[], { tier = "skill", list = [`${tier}:x > one`, `${tier}:x > two`], env = {}, args = ["-n", "2", "--label", "x"], there }: More = {}) =>
    series(TOOLS["eval:repeat"], [PATTERN], { LIST: JSON.stringify({ out: listed(list) }), RUNS: JSON.stringify({ candidate: runs }), ...env }, [FAKE], args, there);
  const CODE = { complete: 0, no_result: 1, incomplete: 2 };
  const WORDS = { complete: "COMPLETE", no_result: "NO RESULT", incomplete: "INCOMPLETE" };
  const BROKEN = 3;
  type Row = [name: string, runs: string[], floor: "met" | "breached" | "not_judged" | "not_applicable", more?: More];

  /** The console, the file and the exit code say the same. */
  const check = (status: keyof typeof CODE) => async (_: string, ...[runs, floor, more]: [string[], Row[2], More?]) => {
    const { code, said, started, read } = await repeat(runs, more);
    const exit = floor === "breached" ? BROKEN : CODE[status];
    const notStarted = Object.keys(JSON.parse(more?.env?.BREAK ?? "{}")).length;
    expect({ code, started }, said).toEqual({ code: exit, started: ["list", ...Array(2 - notStarted).fill("run")] });
    const { exit_code, completion, activation_floor, tests } = JSON.parse(read("repeat-x.json"));
    expect({ exit_code, status: completion.status, floor: activation_floor.status }).toEqual({ exit_code: exit, status, floor });
    expect(completion.runs).toHaveLength(2);
    const { expected, verdicts, without_verdict, without_record, contradictory } = completion.results;
    expect(verdicts + without_verdict + without_record + contradictory).toBe(expected);
    expect(Object.values<{ pass: { total: number } }>(tests).every((t) => t.pass.total === 0)).toBe(status === "no_result");
    expect(said).toMatch(new RegExp(`^  ${WORDS[status]}: `, "m"));
    expect(said).toContain(`Saved as 'x' (${WORDS[status]})`);
    expect(said).toContain(`\n  ${WORDS[status]}${floor === "breached" ? ", activation floor broken" : ""}, exit code ${exit}.\n`);
    expect(said).not.toContain("crashed");
  };

  test.concurrent.each<Row>([
    ["all pass", ["P"], "not_applicable"],
    ["all fail", ["F"], "not_applicable"],
    ["passes and fails", ["P F", "F P"], "not_applicable"],
    ["vitest ends with 1 for a reason of its own", ["P"], "not_applicable", { env: { CODE: "1" } }],
    ["a test with a second attempt", ["FP P"], "not_applicable"],
    ["one list that has descriptions missing", ["T"], "not_applicable", { tier: "agent" }],
    ["a list that nobody could confirm", ["U"], "not_applicable", { tier: "agent" }],
    ["skills that engaged", ["P"], "met", { tier: "workflow" }],
    ["skills that did not, too few times for the floor", ["F"], "not_judged", { tier: "workflow", env: { HISTORY: "FF" } }],
    ["the same with one engagement long ago", ["F"], "met", { tier: "workflow", env: { HISTORY: "FPFFF" } }],
    ["the same with a list that nobody could confirm", ["U"], "not_judged", { tier: "workflow", env: { HISTORY: "FFFFF" } }],
    ["a floor that was never reached, its data complete", ["F"], "breached", { tier: "workflow", env: { HISTORY: "FFF" } }],
  ])("complete: %s", check("complete"));

  test.concurrent.each<Row>([
    ["one run left nothing", ["-", "P"], "not_applicable"],
    ["one run has a test without a record", ["P -", "P"], "not_applicable"],
    ["a test is in no record of the series, so nobody knows whether it has a floor", ["P -"], "not_judged"],
    ["a second attempt of one test beside no record of the other", ["PP -"], "not_judged"],
    ["a record is missing and vitest ends with 0", ["P s", "P"], "not_applicable"],
    ["the judge or the measurement failed now and then", ["P J", "M P"], "not_applicable"],
    ["one test has no verdict in any run", ["P J"], "not_applicable"],
    ["one run had another list of skills", ["P", "P O"], "not_applicable", { tier: "agent" }],
    ["a test that nobody had listed", ["P P P"], "not_applicable"],
    ["a record says the other configuration", ["P", "P X"], "not_applicable"],
    ["the first run cannot be started", ["P"], "not_applicable", { env: { BREAK: '{"1":"ENOENT"}' } }],
    ["the last run cannot be started", ["P"], "not_applicable", { env: { BREAK: '{"2":"throws"}' } }],
    ["a floor that was never reached, and a record missing", ["F", "F -"], "breached", { tier: "workflow", env: { HISTORY: "FFF" } }],
    ["one case breaks the floor, the other left nothing", ["F -"], "breached", { tier: "workflow", env: { HISTORY: "FFF" } }],
    ["the unlisted test alone never engaged", ["P P FFFFF"], "met", { tier: "workflow" }],
  ])("incomplete: %s", check("incomplete"));

  test.concurrent.each<Row>([
    ["the sessions die", ["-"], "not_judged"],
    ["no record, and vitest ends with 0", ["s"], "not_judged"],
    ["only judge errors", ["J"], "not_applicable"],
    ["only runs that were not measured", ["M"], "not_applicable"],
    ["records of an unlisted test only", ["- - P"], "not_judged"],
    ["every record says the other configuration", ["X"], "not_judged"],
    ["no run can be started", ["P"], "not_judged", { env: { BREAK: '{"1":"ENOENT","2":"EMFILE"}' } }],
    ["a floor that history alone would break, and nothing measured", ["M"], "not_judged", { tier: "workflow", env: { HISTORY: "FFFFFF" } }],
    ["the same without a record", ["-"], "not_judged", { tier: "workflow", env: { HISTORY: "FFFFFF" } }],
  ])("no result: %s", check("no_result"));

  // The three of R03. A record that does not count here must not come back as history of the case.
  test.concurrent.each<[string, string, string[], object]>([
    ["0 of 4 before, one miss, and a record of an engagement that does not count", "FFFF", ["FX"], { code: 3, status: "incomplete", floor: "breached", engaged: 0, measured: 5 }],
    ["0 of 3 before, one miss, and a record of a miss that does not count", "FFF", ["FY"], { code: 2, status: "incomplete", floor: "not_judged", engaged: 0, measured: 4 }],
    ["0 of 6 before, and no verdict now", "FFFFFF", ["M"], { code: 1, status: "no_result", floor: "not_judged", engaged: 0, measured: 0 }],
  ])("the floor goes by the records that count: %s", async (_, HISTORY, runs, wanted) => {
    const { code, said, read } = await repeat(runs, { list: ["workflow:x > one"], env: { HISTORY }, args: ["-n", "1", "--label", "x"] });
    const { completion, activation_floor: floor } = JSON.parse(read("repeat-x.json"));
    const [{ engaged, measured, verdict }] = floor.cases;
    expect({ code, status: completion.status, floor: floor.status, engaged, measured }, said).toEqual(wanted);
    expect(verdict).toBe(floor.status);
    if (code !== 3) expect(said).toMatch(/Activation floor: not judged for 1 case\(s\), which is not the same as met/);
  });

  test.concurrent("the file alone says what the floor was held against, and which case broke it", async () => {
    const { read } = await repeat(["F P", "F -"], { tier: "workflow", env: { HISTORY: "FFF", EVAL_ACTIVATION_FAIL_N: "4" } });
    const { exit_code, completion, activation_floor } = JSON.parse(read("repeat-x.json"));
    expect({ exit_code, status: completion.status }).toEqual({ exit_code: 3, status: "incomplete" });
    expect(activation_floor).toEqual({
      status: "breached",
      threshold: 4,
      model: "claude-sonnet-5",
      cases: [
        { test: "C:/x/x.eval.ts > workflow:x > one", name: "workflow:x > one", skill: "x", verdict: "breached", engaged: 0, measured: 5, environment: "project/complete#aaa+target" },
        { test: "C:/x/x.eval.ts > workflow:x > two", name: "workflow:x > two", skill: "x", verdict: "met", engaged: 1, measured: 4, environment: "project/complete#aaa+target" },
      ],
      unknown: [],
    });
  });

  test.concurrent("a test without a record is named in the console and in the file, with its runs and what vitest said", async () => {
    const { said, read } = await repeat(["P -", "P -"]);
    expect(said).toMatch(/run 1\/2 {2}✗ 1\/1 cases {2}1 of 2 selected tests without a record \(vitest: exit code 1\)\n +skill:x > two: Error: CANARY the session of skill:x > two died\n/);
    expect(said).toContain("tests: 2 selected, 1 with a record, 1 with a rate\n    results: 2 of 4 verdicts, 2 without a record\n");
    expect(said).toContain("  no record: skill:x > two (run 1, 2)\n");
    const { completion, tests } = JSON.parse(read("repeat-x.json"));
    expect(Object.keys(tests)).toEqual(["C:/x/x.eval.ts > skill:x > one"]);
    expect(completion.gaps).toEqual([{ what: "no_record", test: "C:/x/x.eval.ts > skill:x > two", name: "skill:x > two", runs: [1, 2] }]);
    completion.runs.forEach((r: { invocation_id: string; output_file: string }, i: number) => {
      expect(r).toMatchObject({ run: i + 1, exit_code: 1, signal: null, records: 1, output_file: `outputs/${r.invocation_id}/vitest.log` });
      expect(read(r.output_file)).toContain(`the end of run ${i + 1} of the candidate`);
    });
  });

  test.concurrent("a run that cannot be started: the others are kept, with the reason, and it is not started again", async () => {
    const { said, read } = await repeat(["P", "F"], { env: { BREAK: '{"2":"ENOENT"}' }, args: ["-n", "3", "--label", "x"] });
    const { completion, tests } = JSON.parse(read("repeat-x.json"));
    expect(completion).toMatchObject({ status: "incomplete", results: { expected: 6, verdicts: 4, without_record: 2 } });
    expect(completion.runs).toMatchObject([{ exit_code: 0 }, { exit_code: null, records: 0, error: "spawn no-such-program ENOENT" }, { exit_code: 1 }]);
    expect(completion.runs[1]).not.toHaveProperty("output_file");
    expect(Object.values<{ pass: object }>(tests).map((t) => t.pass)).toEqual(Array(2).fill({ passed: 1, total: 2, rate: 0.5 }));
    expect(said).toMatch(/run 2\/3 {2}✗ 0\/0 cases {2}2 of 2 selected tests without a record \(vitest: could not be started, spawn no-such-program ENOENT\)/);
  });

  test.concurrent("a test that nobody had listed is in no rate, and tests of one full name are refused", async () => {
    const [more, twins] = await Promise.all([
      repeat(["P P F"]),
      repeat(["P"], { list: ["skill:x > a", { name: "skill:x > a", file: "c:/x/x.eval.ts" }] }),
    ]);
    const { completion, tests } = JSON.parse(more.read("repeat-x.json"));
    expect(Object.keys(tests)).toHaveLength(2);
    expect(completion.gaps).toMatchObject([{ what: "not_selected", name: "skill:x > not listed 2", runs: [1, 2] }]);
    expect(more.said).toContain("INCOMPLETE: the rates are over all the selected tests, but others ran too");
    expect(twins.said).toContain("Nothing was started: 1 full name(s) stand for more than one test");
    expect({ code: twins.code, started: twins.started, results: twins.results }).toEqual({ code: 1, started: ["list"], results: [] });
  });

  /** The value stands in the message as it was given, not as something read it. */
  const notWhole = (what: string, given: string) => new RegExp(`^${what} takes a whole number of runs in digits, 1 or more, and not ${JSON.stringify(given).replace(/[+.]/g, "\\$&")}\\.`, "m");
  // Then those that `Number` rounds to a whole one, and other ways to write one.
  const NOT_WHOLE = [
    "", " ", "0", "-1", "1.5", "two", "NaN", "Infinity", "1e400", "9007199254740992",
    "1.0000000000000001", "0.99999999999999999", "9007199254740990.5", "2.0", "2e0", "0x2", "+2", "02", " 2", "2 ", "２",
  ];
  test.concurrent.each<[string, RegExp, string[], Record<string, string>?]>([
    ...NOT_WHOLE.map((n): [string, RegExp, string[]] => [`-n ${JSON.stringify(n)}`, notWhole("-n", n), ["-n", n]]),
    ["--times 1.0000000000000001", notWhole("-n", "1.0000000000000001"), ["--times", "1.0000000000000001"]],
    ["-n without a value", /-n takes a whole number/, ["-n"]],
    ["-n that is too big, although a cap would make it small", /-n takes a whole number/, ["-n", "9007199254740993"], { EVAL_REPEAT_MAX: "2" }],
    ...["EVAL_REPEAT_MAX", "EVAL_ACTIVATION_FAIL_N"].flatMap((name) =>
      NOT_WHOLE.map((n): [string, RegExp, string[], Record<string, string>] => [`${name}=${JSON.stringify(n)}`, notWhole(name, n), ["-n", "2"], { [name]: n }]),
    ),
    ...["", "a/b", "..", "a b", "-n", "é", "a".repeat(101)].map((l): [string, RegExp, string[]] => [`--label ${JSON.stringify(l)}`, /--label is part of a file name/, ["--label", l]]),
    ["--label without a value", /--label is part of a file name/, ["--label"]],
  ])("%s: refused before anything starts", async (_, reason, args, env = {}) => {
    const { code, said, started, results } = await repeat(["P"], { args, env });
    expect(said).toMatch(reason);
    expect(said).toContain("Nothing was started.");
    expect({ code, started, results }, said).toEqual({ code: 1, started: [], results: [] });
  });

  // To take one of the two would be to ignore the other without a word. So the values do not matter, nor which of them comes first.
  test.concurrent.each<[string, string[], string]>([
    ["a wrong -n and then a sound --times", ["-n", "0", "--times", "1"], '-n (or --times) can be given only once, and not as -n "0" --times "1".'],
    ["a sound --times and then a wrong -n", ["--times", "1", "-n", "0"], '-n (or --times) can be given only once, and not as --times "1" -n "0".'],
    ["one that only looks sound", ["--times", "1.0000000000000001", "-n", "1"], '-n (or --times) can be given only once, and not as --times "1.0000000000000001" -n "1".'],
    ["two sound ones", ["-n", "1", "--times", "2"], '-n (or --times) can be given only once, and not as -n "1" --times "2".'],
    ["-n twice with one value", ["-n", "2", "-n", "2"], '-n (or --times) can be given only once, and not as -n "2" -n "2".'],
    ["--times three times", ["--times", "1", "--times", "2", "--times", "1"], '-n (or --times) can be given only once, and not as --times "1" --times "2" --times "1".'],
    ["a wrong label and then a sound one", ["--label", "a/b", "--label", "ok", "-n", "1"], '--label can be given only once, and not as --label "a/b" --label "ok".'],
    ["a sound label and then a wrong one", ["--label", "ok", "-n", "1", "--label", "a/b"], '--label can be given only once, and not as --label "ok" --label "a/b".'],
    ["one label twice", ["--label", "ok", "--label", "ok", "-n", "1"], '--label can be given only once, and not as --label "ok" --label "ok".'],
    ["a second label without a value", ["-n", "1", "--label", "ok", "--label"], '--label can be given only once, and not as --label "ok" --label "".'],
  ])("%s: refused before anything starts", async (_, args, reason) => {
    const { code, said, started, results } = await repeat(["P"], { args });
    expect(said).toContain(`${reason} Nothing was started.`);
    expect({ code, started, results }, said).toEqual({ code: 1, started: [], results: [] });
  });

  test.concurrent("--times is -n, and an option of vitest may still come twice", async () => {
    const { code, started, read } = await repeat(["P"], { args: ["--times", "1", "-t", "one", "-t", "two", "--label", "x"] });
    expect({ code, started, saved: JSON.parse(read("repeat-x.json")) }).toMatchObject({ code: 0, started: ["list", "run"], saved: { times: 1, vitestArgs: [PATTERN, "-t", "one", "-t", "two"] } });
  });

  test.concurrent("the cap holds as before, and completeness goes by what is left of -n", async () => {
    const { code, said, started, read } = await repeat(["P"], { args: ["-n", "7", "--label", `a.B-c_${"d".repeat(90)}`], env: { EVAL_REPEAT_MAX: "3" } });
    expect(said).toContain("capping -n 7 → 3");
    expect({ code, started }).toEqual({ code: 0, started: ["list", "run", "run", "run"] });
    expect(JSON.parse(read(`repeat-a.B-c_${"d".repeat(90)}.json`))).toMatchObject({ times: 3, completion: { results: { expected: 6, verdicts: 6 } } });
  });

  test.concurrent("a label that has a file: nothing is started, and the file stays as it is", async () => {
    const { code, said, started, results, read } = await repeat(["P"], { there: { "repeat-x.json": "a series" } });
    expect(said).toMatch(/The label 'x' is taken, there is .*repeat-x\.json already[^]*Take another label\. Nothing was started\./);
    expect({ code, started, results, file: read("repeat-x.json") }).toEqual({ code: 1, started: [], results: ["repeat-x.json"], file: "a series" });
  });

  test.concurrent("the same with a link that leads nowhere", async () => {
    const elsewhere = mkdtempSync(join(base, "results-"));
    symlinkSync(join(elsewhere, "nowhere"), join(elsewhere, "repeat-x.json"), "junction"); // Windows asks no privilege for this kind, others ignore it
    const { code, said, started } = await repeat(["P"], { env: { EVAL_RESULTS_DIR: elsewhere } });
    expect(said).toContain("The label 'x' is taken");
    expect({ code, started, results: readdirSync(elsewhere) }).toEqual({ code: 1, started: [], results: ["repeat-x.json"] });
  });

  test.concurrent.each<[string, string[], string, string, string]>([
    ["while a complete series runs", ["P"], "skill", "run", "COMPLETE"],
    ["while one runs that breaks the floor", ["F"], "workflow", "run", "COMPLETE, activation floor broken"],
    ["while the command writes its own", ["P"], "skill", "save", "COMPLETE"],
  ])("a file that appears is not overwritten: %s", async (_, runs, tier, MEANWHILE, status) => {
    const { code, said, results, read } = await repeat(runs, { tier, env: { MEANWHILE, HISTORY: tier === "workflow" ? "FFFF" : "" } });
    expect(read("repeat-x.json")).toBe("of somebody else");
    expect(said).toMatch(/NOT SAVED: .*repeat-x\.json: a file of this name appeared while the series ran, and it is not overwritten/);
    expect(said).toMatch(/Its rows are in .*records\.jsonl, with the invocation_id \S+, \S+\n/);
    expect(said).toContain(`\n  ${status}, NOT SAVED, exit code 1.\n`);
    expect(said).not.toMatch(/saved as/i);
    expect({ code, results: results.sort() }).toEqual({ code: 1, results: ["records.jsonl", "repeat-x.json"] });
  });

  test.concurrent("a file that cannot be written whole: exit code 1, no word of a saved series, and no half of a file", async () => {
    const { code, said, results } = await repeat(["P"], { env: { FULL: "1" } });
    expect(said).toMatch(/NOT SAVED: .*repeat-x\.json: ENOSPC[^]*COMPLETE, NOT SAVED, exit code 1\./);
    expect(said).not.toMatch(/saved as/i);
    expect({ code, results }).toEqual({ code: 1, results: ["records.jsonl"] });
  });

  test.concurrent("the same while somebody else makes a file of that name: that one stays", async () => {
    const { code, said, results, read } = await repeat(["P"], { env: { MEANWHILE: "save", FULL: "1" } });
    expect(said).toMatch(/NOT SAVED: .*repeat-x\.json: ENOSPC/);
    expect({ code, results: results.sort(), file: read("repeat-x.json") }).toEqual({ code: 1, results: ["records.jsonl", "repeat-x.json"], file: "of somebody else" });
  });

  test.concurrent("a series that is not saved and left no record is said to be nowhere, and of the others the runs that left one", async () => {
    const [none, one] = await Promise.all([repeat(["s"], { env: { MEANWHILE: "run" } }), repeat(["s", "P"], { env: { MEANWHILE: "run" } })]);
    expect(none.said).toMatch(/NOT SAVED: .*\nIt left no record either\.\n/);
    expect(none.said).not.toContain("records.jsonl");
    expect(one.said).toMatch(/\nIts rows are in .*records\.jsonl, with the invocation_id [\w-]+\n/);
  });

  test.concurrent("every test that left no record in the whole series is named, however many, and of the other gaps the first ten", async () => {
    const list = Array.from({ length: 24 }, (_, i) => `skill:x > test ${String(i).padStart(2, "0")}`);
    // One has a rate, eleven leave nothing, and twelve have no verdict.
    const { code, said } = await repeat([["P", ...Array(11).fill("-"), "J"].join(" ")], { list, args: ["-n", "2"] });
    const summary = said.slice(said.indexOf("Repeat summary"));
    const named = (what: string) => [...summary.matchAll(new RegExp(`^  ${what}: skill:x > (test \\d+) \\(run 1, 2\\)$`, "gm"))].map((m) => m[1]);
    expect(named("no record")).toEqual(list.slice(1, 12).map((t) => t.slice("skill:x > ".length)));
    expect(named("a record without a verdict")).toHaveLength(10);
    expect(summary).toContain("  and 2 more such lines\n");
    expect(code).toBe(2);
  });

  test.concurrent("a run in which a test took part that nobody had selected is not marked as a good one", async () => {
    const [good, more] = await Promise.all([repeat(["P"]), repeat(["P P P"])]);
    expect(good.said).toMatch(/run 1\/2 {2}✓ 2\/2 cases/);
    expect(more.said).toMatch(/run 1\/2 {2}✗ 2\/2 cases\n +1 test\(s\) that were not selected left a record/);
  });

  test.concurrent("without a label nothing is saved, and the exit code is the same", async () => {
    const { code, said, results } = await repeat(["P -"], { args: ["-n", "1"] });
    expect(said).toMatch(/\n {2}INCOMPLETE, exit code 2\.\n/);
    expect({ code, results: results.sort() }).toEqual({ code: 2, results: ["outputs", "records.jsonl"] });
  });
});
