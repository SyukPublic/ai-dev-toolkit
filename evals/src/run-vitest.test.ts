/**
 * No series without a count: eval:repeat and eval:benchmark start nothing when nobody can say how many tests they are about to
 * run. Both are run as they are, with list-fixture/fake-vitest.mjs in the place of Vitest, and three times with the real one. No model.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EVALS_DIR } from "./artifacts/paths.js";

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

async function series(tool: string, args: string[], more: Record<string, string>, preload: string[] = []) {
  const dir = mkdtempSync(join(base, "series-"));
  const started = join(dir, "started.txt");
  const results = join(dir, "results");
  const child = spawn(process.execPath, ["--import", "tsx", ...preload.flatMap((p) => ["--import", p]), tool, ...args, "-n", "2"], {
    cwd: EVALS_DIR,
    env: { ...env, TEMP: dir, TMP: dir, TMPDIR: dir, EVAL_RESULTS_DIR: results, STARTED: started, ...more },
  });
  let said = "";
  child.stdout.on("data", (d) => (said += d));
  child.stderr.on("data", (d) => (said += d));
  const code = await new Promise((done) => child.on("close", done));
  return {
    code,
    said: said.replace(/\x1b\[[0-9;]*m/g, ""),
    /** The commands Vitest was started with. */
    started: existsSync(started) ? readFileSync(started, "utf8").trim().split("\n") : [],
    results: existsSync(results) ? readdirSync(results) : [],
    temp: readdirSync(dir).filter((f) => /^(marketplace-)?eval-/.test(f)),
  };
}

const tests = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ name: `test ${i}`, file: "x.eval.ts" })));
interface Answer {
  out?: string;
  err?: string;
  code?: number;
}
const withFake = (tool: string, list: Answer) =>
  series(tool, [PATTERN], { LIST: JSON.stringify(list) }, [FAKE]);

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
