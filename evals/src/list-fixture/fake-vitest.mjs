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
 *   X a pass whose record says the other configuration   Y a fail whose record does
 *   for the agent and the workflow tier also a pass with another list of skills:   O another complete one   T a partial one   U not known
 * eval:repeat has the runs of the candidate. A test of the workflow tier is an activation case: a pass says that the skill engaged.
 * HISTORY has such letters too: rows of every listed test that other processes left before the series.
 *
 * It ends with 1 when anything failed or died, as Vitest was measured to, or with CODE. SAYS is a text that it says on both of its
 * outputs, one byte at a time.
 *
 * BREAK has runs that cannot be started, by their number in the series, as Node was measured to fail:
 *   ENOENT an `error`, then a `close`   throws an exception out of spawn   EMFILE an `error` alone, and a child without streams
 * or `late`, a run that can: an `error` while it runs, as after a signal that did not reach it.
 * MEANWHILE lets somebody else make the file of the label x, and no other file: "run" while a run goes on, "save" at the moment the
 * command writes its own. FULL lets the disk end in the middle of that.
 *
 * All of these names are keys of one variable, FAKE_VITEST, which the test always sets. So nothing that the tests find in their environment
 * can switch anything here, or say where to write.
 */
import cp from "node:child_process";
import { EventEmitter } from "node:events";
import fs, { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const fake = JSON.parse(process.env.FAKE_VITEST);
const CONFIG = process.env.EVAL_CONFIG ?? "candidate";
const RESULTS = process.env.EVAL_RESULTS_DIR;
const LEDGER = join(RESULTS, "records.jsonl");

function somebodyElse() {
  const file = join(RESULTS, "repeat-x.json");
  mkdirSync(RESULTS, { recursive: true });
  rmSync(file, { force: true }); // another file, and not other words in one that is there
  writeFileSync(file, "of somebody else");
}

/** The record of one attempt. */
function row({ file, name }, letter, invocation_id) {
  const verdict = !"JM".includes(letter);
  const passed = verdict && !"FY".includes(letter);
  const activation = name.startsWith("workflow:");
  const skills = { skill_source: activation ? "project" : "plugins", skill_listing_mode: "full", skill_listing_visibility: { T: "partial", U: "unknown" }[letter] ?? "complete" };
  return {
    schema: 1, run_id: "r", invocation_id, git_sha: "s", dirty: false, config: "XY".includes(letter) ? { candidate: "baseline", baseline: "candidate" }[CONFIG] : CONFIG, session_id: "s",
    nodeid: `${file} > ${name}`, label: name, outcome: passed, ...(letter === "J" ? { judge_error: "no JSON" } : {}), ...(letter === "M" ? { measurement_error: "the time was up" } : {}),
    ...(/^(agent|workflow):/.test(name) ? { ...skills, ...(letter === "U" ? {} : { skill_listing_id: { O: "bbb", T: "ccc" }[letter] ?? "aaa" }) } : {}),
    ...(activation ? { model: "claude-sonnet-5", case_kind: "activation", skill: "x", should_activate: true, indicative: true, skill_described: true, ...(verdict ? { activated: passed } : {}) } : {}),
    ...(verdict && !activation ? { score: Number(passed) } : {}), practices: verdict && !activation ? [{ practice: "does it", passed, evidence: "" }] : [],
    num_turns: 1, metrics: { durationMs: 1, inputTokens: 1, outputTokens: 1, toolCallCount: 0 }, trace: false, output_file: "o",
  };
}
function record(...rows) {
  mkdirSync(RESULTS, { recursive: true });
  for (const r of rows) appendFileSync(LEDGER, `${JSON.stringify(r)}\n`);
}

async function run() {
  for (const byte of Buffer.from(fake.SAYS ?? "")) {
    for (const stream of [process.stdout, process.stderr]) stream.write(Buffer.of(byte));
    await new Promise((done) => setTimeout(done, 5)); // so that the reader gets them one by one
  }
  if (fake.MEANWHILE === "run") somebodyElse();
  const plan = JSON.parse(fake.RUNS)[CONFIG];
  const counter = `${fake.STARTED}.${CONFIG}`;
  const nth = existsSync(counter) ? readFileSync(counter, "utf8").length : 0;
  appendFileSync(counter, "x");
  const words = plan[Math.min(nth, plan.length - 1)].split(" ");
  const tests = JSON.parse(JSON.parse(fake.LIST).out);
  for (let i = tests.length; i < words.length; i++) tests.push({ ...tests[0], name: `${tests[0].name.split(" > ")[0]} > not listed ${i}` });
  const root = dirname(tests[0].file);
  process.stdout.write(`\n RUN  v2.1.9 ${root}\n\n⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯\n`);
  tests.forEach(({ file, name }, i) => {
    for (const letter of words[Math.min(i, words.length - 1)]) {
      if ("FYJM-".includes(letter)) process.exitCode = 1;
      if (letter === "-") process.stdout.write(`\n FAIL  ${file.slice(root.length + 1)} > ${name}\nError: CANARY the session of ${name} died\n`);
      if ("-s".includes(letter)) continue;
      record(row({ file, name }, letter, process.env.EVAL_HANDED_INVOCATION_ID));
    }
  });
  if (fake.CODE) process.exitCode = Number(fake.CODE);
  process.stdout.write(`\n Test Files  1 (1)\n      Tests  the end of run ${nth + 1} of the ${CONFIG}\n`);
}

if (process.argv[1] === self) {
  const command = process.argv[2];
  appendFileSync(fake.STARTED, `${command}\n`);
  if (command === "list") {
    const { out = "", err = "", code = 0 } = JSON.parse(fake.LIST);
    process.stdout.write(out);
    process.stderr.write(err);
    process.exitCode = code;
    for (const letter of fake.HISTORY ?? "") record(...JSON.parse(out).map((t) => row(t, letter, "of another process")));
  } else if (fake.RUNS) await run();
} else {
  for (const name of ["spawn", "spawnSync"]) {
    const real = cp[name];
    cp[name] = (command, args, ...rest) => real(command, args.map((a) => (/vitest\.mjs$/.test(a) ? self : a)), ...rest);
  }
  const spawn = cp.spawn;
  const broken = JSON.parse(fake.BREAK ?? "{}");
  let runs = 0;
  cp.spawn = (command, args, ...rest) => {
    const how = args.includes("run") ? broken[++runs] : undefined;
    if (how === "ENOENT") return spawn("no-such-program", args, ...rest);
    if (how === "throws") return spawn(command, [...args, "a\0b"], ...rest);
    const child = how === "EMFILE" ? new EventEmitter() : spawn(command, args, ...rest);
    if (how) process.nextTick(() => child.emit("error", new Error(how === "EMFILE" ? "spawn EMFILE" : "kill EPERM")));
    return child;
  };
  const write = fs.writeFileSync;
  fs.writeFileSync = (to, text, ...rest) => {
    if (typeof to !== "number") return write(to, text, ...rest);
    if (fake.MEANWHILE === "save") somebodyElse();
    if (!fake.FULL) return write(to, text, ...rest);
    write(to, text.slice(0, 40));
    throw new Error("ENOSPC: no space left on device, write");
  };
  syncBuiltinESMExports();
}
