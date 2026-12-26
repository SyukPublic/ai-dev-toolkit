/**
 * Run one child `vitest` quietly, with a live spinner + elapsed seconds so a long model run
 * visibly makes progress instead of hanging the terminal in silence. Full per-run trace is
 * suppressed (EVAL_QUIET) and captured; the caller prints the outcome line once the run ends.
 * Falls back to a single static line when stdout is not a TTY (CI logs).
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DIM, RED, RESET } from "./ansi.js";
import { HANDED_ID_ENV, newRunId } from "./run-id.js";

const EVALS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/**
 * Vitest's own ESM entry, run with the CURRENT node binary and NO shell.
 *
 * This replaced `pnpm exec vitest` + `shell: true`, which was there because pnpm is a `.cmd` shim
 * on Windows that spawn cannot resolve without a shell. The cure was worse than the disease:
 * `shell: true` re-joins the args ARRAY into one command string with no quoting whatsoever, so
 * every argument containing a space was re-split by the shell. `-t "engages on a backend
 * layer-placement question"` reached vitest as `-t engages` plus five stray positional FILE
 * patterns — which silently widened a one-case run into a whole-suite run (26 model sessions
 * instead of 2) while the name filter `engages` matched every positive activation case. Resolving
 * the entry through require() keeps it correct under pnpm's hoisting, and dropping the shell means
 * arguments are passed through verbatim.
 */
const VITEST_ENTRY = (() => {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
})();

/**
 * What Vitest 2.1.9 prints when an error on load was handled by nobody: this line, and directly below it the error, which
 * names its kind. Measured for a rejection, an exception out of a timer and a worker that dies. The line alone is only a
 * quotation, and so is any other text with these words in it.
 */
const UNHANDLED =
  /^There were unhandled errors during test collection\n(?:\{$|\w*Error\b)[^]*?^ {2}type: '(?:Unhandled Rejection|Uncaught Exception|Unhandled Error)'/m;

/** A test as `vitest list` names it: its suites and its title, joined by " > ", and its file. */
export interface ListedTest {
  name: string;
  file: string;
}

/**
 * Which tests the arguments select, by `vitest list` (it loads the files and runs nothing), or why that is not known,
 * with all that Vitest said: a file may print a lot while it loads, and the cause comes last.
 *
 * Exit code 0 is not enough: Vitest 2.1.9 ends with 0 and an EMPTY output after an error that nobody handled, while an
 * empty selection is the list `[]`. Text on stderr is not an error by itself: what a file prints while it loads goes
 * there (default-reporter.ts).
 */
export function countTests(vitestArgs: string[]): { tests: ListedTest[] } | { error: string; said: string } {
  // --json comes last: it takes an optional path, and a pattern after it would be the name of a file to write.
  const list = spawnSync(process.execPath, [VITEST_ENTRY, "list", ...vitestArgs, "--json"], {
    cwd: EVALS_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
  const failed = (error: string) => ({ error, said: list.stderr?.trim() || (list.stdout ?? "").trim().slice(0, 2000) });
  if (list.error) return failed(list.error.message);
  if (list.status !== 0) return failed(list.signal ? `ended by ${list.signal}` : `exit code ${list.status}`);
  const plain = list.stderr.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r\n/g, "\n");
  if (UNHANDLED.test(plain)) return failed("an error that nobody handled while the files were loaded");
  if (!list.stdout.trim()) return failed("no output, not even an empty list");
  let tests: unknown;
  try {
    tests = JSON.parse(list.stdout);
  } catch (e) {
    return failed(`its output is no JSON (${e instanceof Error ? e.message : e})`);
  }
  const isTest = (t: any) => typeof t?.name === "string" && typeof t?.file === "string" && t.file.trim() !== "";
  if (!Array.isArray(tests) || !tests.every(isTest)) return failed("its JSON is not a list of tests");
  return { tests };
}

/**
 * The tests a series is about to run, or undefined when it must not start: nobody could say then what it is
 * going to cost. An empty selection is an answer, everything else that is no number is a failure of the command.
 */
export function testsToRun(vitestArgs: string[]): ListedTest[] | undefined {
  const count = countTests(vitestArgs);
  if ("error" in count) {
    if (count.said) console.error(`${count.said}\n`);
    console.error(`  ${RED}The tests could not be counted, so nothing was started.${RESET} vitest list: ${count.error}`);
    process.exitCode = 1;
    return undefined;
  }
  if (count.tests.length === 0) {
    console.log("  No test matches these arguments, so nothing was started.");
    return undefined;
  }
  return count.tests;
}

/** Tests are what can be counted beforehand. How many sessions they open shows only when they run. */
export const SESSIONS_NOTE = "an estimate of the model sessions, not their number: a unit test opens none, a judged case more than one";

/** One vitest process, how it ended and all it said. */
export interface VitestRun {
  id: string;
  code: number | null;
  signal: string | null;
  output: string;
  /** Why there was no process at all, so none of it wrote a row under this id. */
  error?: string;
}

/**
 * Run vitest once; resolves with the id of that process, which all its rows carry (`writtenBy` in records/stats.ts),
 * with its combined stdout+stderr (for crash diagnosis), and with how it ended: an exit code, or the signal that ended it.
 * Neither says what became of a test: 1 is also the end of a run with an ordinary FAIL. An EVAL_RUN_ID set by the caller
 * stays the name of the run and is on the rows as well; it does not tell the children of one series apart, nor two series.
 * If there is no process, `error` says why. That is a run without records, and the series goes on.
 *
 * NOTE: `--reporter=dot` REPLACES the reporters configured in vitest.config.ts rather than adding
 * to them, so neither the trend ledger nor the activation summary is produced by a repeat run.
 * That is why results/history.jsonl is sparse compared with records.jsonl and cannot be used to
 * cross-check a repeat series — records.jsonl is the only ledger these runs write, and their rows say so
 * (`history: false`).
 */
export function runVitestOnce(
  label: string,
  vitestArgs: string[],
  extraEnv: Record<string, string> = {},
): Promise<VitestRun> {
  const id = newRunId();
  return new Promise((resolve) => {
    const notStarted = (e: unknown) => resolve({ id, output: "", code: null, signal: null, error: e instanceof Error ? e.message : String(e) });
    const start = Date.now();
    let out = "";
    let child: ChildProcess;
    try {
      child = spawn(process.execPath, [VITEST_ENTRY, "run", "--reporter=dot", ...vitestArgs], {
        cwd: EVALS_DIR,
        env: { ...process.env, EVAL_QUIET: "1", ...extraEnv, [HANDED_ID_ENV]: id },
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      return notStarted(e); // for some reasons spawn throws, for others it sends `error`
    }
    // The bytes of one letter can come in two chunks, so each stream decodes for itself. Without a process there may be no streams.
    for (const stream of [child.stdout, child.stderr]) stream?.setEncoding("utf8").on("data", (d) => (out += d));

    let timer: ReturnType<typeof setInterval> | undefined;
    if (process.stdout.isTTY) {
      let f = 0;
      const tick = () => {
        const secs = Math.round((Date.now() - start) / 1000);
        process.stdout.write(`\r  ${label}  ${FRAMES[(f = (f + 1) % FRAMES.length)]} running… ${DIM}${secs}s${RESET}   `);
      };
      tick();
      timer = setInterval(tick, 120);
    } else {
      process.stdout.write(`  ${label} running…\n`);
    }

    const clear = () => {
      if (!timer) return;
      clearInterval(timer);
      timer = undefined;
      process.stdout.write("\r\x1b[K"); // clear the spinner line; caller prints the result
    };
    // No such program is an `error` and then a `close`, no free handles an `error` alone. Whatever comes first ends it.
    child.on("error", (e) => {
      if (child.pid !== undefined) return void (out += `\n${e}\n`); // it runs all the same, and its `close` will come
      clear();
      notStarted(e);
    });
    child.on("close", (code, signal) => {
      clear();
      resolve({ id, output: out, code, signal });
    });
  });
}
