/**
 * Vitest as eval:repeat and eval:benchmark see it, for src/run-vitest.test.ts. Preloaded into one of them (`--import`) it
 * puts itself in the place of the real one; started by it, it writes down its command and answers `list` with what
 * LIST says. A `run` costs nothing. It leaves no record, or the rows that RUNS says:
 *
 *   { "candidate": ["P F", "P -"], "baseline": ["P"] }
 *
 * One string for each run of a configuration, the last one for all that follow. In it one word for each listed test, the last
 * one for all that follow; words beyond the list are tests that nobody listed. A letter is one attempt:
 *   P pass   F fail   J the judge gave no verdict   M not measured   - dies, no record   s no record and no error
 *   X a pass whose record says the other configuration
 *   for the agent tier also a pass with another list of skills:   O another complete one   T a partial one   U not known
 * It ends with 1 when anything failed or died, as Vitest was measured to, or with CODE. SAYS is a text that it says on both of its
 * outputs, one byte at a time.
 *
 * BREAK has runs that cannot be started, by their number in the series, as Node was measured to fail:
 *   ENOENT an `error`, then a `close`   throws an exception out of spawn   EMFILE an `error` alone, and a child without streams
 * or `late`, a run that can: an `error` while it runs, as after a signal that did not reach it.
 */
import cp from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const env = process.env;

async function run() {
  for (const byte of Buffer.from(env.SAYS ?? "")) {
    for (const stream of [process.stdout, process.stderr]) stream.write(Buffer.of(byte));
    await new Promise((done) => setTimeout(done, 5)); // so that the reader gets them one by one
  }
  const plan = JSON.parse(env.RUNS)[env.EVAL_CONFIG];
  const ledger = join(env.EVAL_RESULTS_DIR, "records.jsonl");
  const counter = `${env.STARTED}.${env.EVAL_CONFIG}`;
  const nth = existsSync(counter) ? readFileSync(counter, "utf8").length : 0;
  appendFileSync(counter, "x");
  const words = plan[Math.min(nth, plan.length - 1)].split(" ");
  const tests = JSON.parse(JSON.parse(env.LIST).out);
  for (let i = tests.length; i < words.length; i++) tests.push({ ...tests[0], name: `${tests[0].name.split(" > ")[0]} > not listed ${i}` });
  mkdirSync(env.EVAL_RESULTS_DIR, { recursive: true });
  const root = dirname(tests[0].file);
  process.stdout.write(`\n RUN  v2.1.9 ${root}\n\n⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯\n`);
  tests.forEach(({ file, name }, i) => {
    for (const letter of words[Math.min(i, words.length - 1)]) {
      if ("FJM-".includes(letter)) process.exitCode = 1;
      if (letter === "-") process.stdout.write(`\n FAIL  ${file.slice(root.length + 1)} > ${name}\nError: CANARY the session of ${name} died\n`);
      if ("-s".includes(letter)) continue;
      const verdict = !"JM".includes(letter);
      const passed = verdict && letter !== "F";
      const skills = { skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: { T: "partial", U: "unknown" }[letter] ?? "complete" };
      const row = {
        schema: 1, run_id: "r", invocation_id: env.EVAL_HANDED_INVOCATION_ID, git_sha: "s", dirty: false, config: letter === "X" ? { candidate: "baseline", baseline: "candidate" }[env.EVAL_CONFIG] : env.EVAL_CONFIG, session_id: "s",
        nodeid: `${file} > ${name}`, label: name, outcome: passed, ...(letter === "J" ? { judge_error: "no JSON" } : {}), ...(letter === "M" ? { measurement_error: "the time was up" } : {}),
        ...(name.startsWith("agent:") ? { ...skills, ...(letter === "U" ? {} : { skill_listing_id: { O: "bbb", T: "ccc" }[letter] ?? "aaa" }) } : {}),
        ...(verdict ? { score: Number(passed) } : {}), practices: verdict ? [{ practice: "does it", passed, evidence: "" }] : [],
        num_turns: 1, metrics: { durationMs: 1, inputTokens: 1, outputTokens: 1, toolCallCount: 0 }, trace: false, output_file: "o",
      };
      appendFileSync(ledger, `${JSON.stringify(row)}\n`);
    }
  });
  if (env.CODE) process.exitCode = Number(env.CODE);
  process.stdout.write(`\n Test Files  1 (1)\n      Tests  the end of run ${nth + 1} of the ${env.EVAL_CONFIG}\n`);
}

if (process.argv[1] === self) {
  const command = process.argv[2];
  appendFileSync(env.STARTED, `${command}\n`);
  if (command === "list") {
    const { out = "", err = "", code = 0 } = JSON.parse(env.LIST);
    process.stdout.write(out);
    process.stderr.write(err);
    process.exitCode = code;
  } else if (env.RUNS) await run();
} else {
  for (const name of ["spawn", "spawnSync"]) {
    const real = cp[name];
    cp[name] = (command, args, ...rest) => real(command, args.map((a) => (/vitest\.mjs$/.test(a) ? self : a)), ...rest);
  }
  const spawn = cp.spawn;
  const broken = JSON.parse(env.BREAK ?? "{}");
  let runs = 0;
  cp.spawn = (command, args, ...rest) => {
    const how = args.includes("run") ? broken[++runs] : undefined;
    if (how === "ENOENT") return spawn("no-such-program", args, ...rest);
    if (how === "throws") return spawn(command, [...args, "a\0b"], ...rest);
    const child = how === "EMFILE" ? new EventEmitter() : spawn(command, args, ...rest);
    if (how) process.nextTick(() => child.emit("error", new Error(how === "EMFILE" ? "spawn EMFILE" : "kill EPERM")));
    return child;
  };
  syncBuiltinESMExports();
}
