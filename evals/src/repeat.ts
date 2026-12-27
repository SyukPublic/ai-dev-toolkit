/**
 * Run the same eval pattern N times to measure stability (LLM evals are probabilistic — one
 * green run proves little). Wraps `vitest run`, so vitest flags (-t, path patterns) pass through;
 * only -n/--times and --label are consumed here, each of the two at most once. Aggregates the records its own runs wrote into
 * per-test pass rate, a per-practice breakdown, and metric stats (mean ± stddev). They are found by the
 * id of each vitest process, so another series may write to the ledger at the same time.
 *
 *   pnpm eval:repeat skills/onion-architecture -n 5 --label baseline
 *
 * --label saves the aggregate to results/repeat-<label>.json so two labeled series can be diffed
 * with `pnpm eval:delta baseline candidate`. A label whose file is there already is refused.
 *
 * Exit code 0: complete, PASS or FAIL alike. 2: there are rates, but not over everything that was selected. 3: the activation
 * floor is broken, in a series of either kind. 1: there is no rate, nothing was started, or the series could not be saved. An
 * empty selection starts nothing and is 0. What counts as what: records/repeat-completion.ts.
 */

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GREEN, RED, DIM, RESET, rateColor } from "./ansi.js";
import { ACTIVATION_FLOOR_FAIL_N, EVAL_ACTIVATION_MODEL, EVAL_CONFIG, IS_BASELINE, REPEAT_WARN_SESSIONS } from "./config.js";
import { gitInfo } from "./git.js";
import { SESSIONS_NOTE, runVitestOnce, testsToRun, type ListedTest } from "./run-vitest.js";
import { RESULTS_DIR } from "./artifacts/paths.js";
import {
  STATUS,
  countedRows,
  ended,
  explained,
  fullName,
  namesakes,
  noNameOfTheirOwn,
  perTier,
  rowsOf,
  tierOf,
  withoutBaseline,
  withoutColours,
  type SeriesRun,
} from "./records/completion.js";
import { activationFloor, exitCode, repeatCompletion, repeatInWords, type ActivationFloor } from "./records/repeat-completion.js";
import {
  aggregate,
  isConfirmed,
  isUnscored,
  isWithoutSkills,
  loadRecords,
  type NodeAggregate,
  type Stats,
} from "./records/stats.js";
import { isTaken, saveNew } from "./save-new.js";

/**
 * vitest treats a path pattern as a SUBSTRING filter, so a bare directory arg like
 * `agents/architecture-reviewer` also matches any sibling whose name EXTENDS it (e.g. a future
 * `agents/architecture-reviewer-x/...`), silently doubling the run onto the wrong agent. Expand
 * any positional arg that points at a directory into the exact `.eval.ts` file paths inside it
 * (which are NOT substrings of a sibling directory's files), so the run stays scoped to exactly
 * the intended eval. Args that already name a file, or that don't resolve to a directory, pass
 * through.
 */
function resolveEvalPatterns(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    // Preserve flags and the value that follows a value-taking flag (e.g. -t <pattern>).
    if (a.startsWith("-")) {
      out.push(a);
      if (a === "-t" || a === "--testNamePattern") out.push(args[++i]);
      continue;
    }
    if (existsSync(a) && statSync(a).isDirectory()) {
      const evals = readdirSync(a)
        .filter((f) => f.endsWith(".eval.ts"))
        .map((f) => join(a, f));
      if (evals.length) {
        out.push(...evals);
        continue;
      }
    }
    out.push(a);
  }
  return out;
}

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const statLine = (label: string, s: Stats) =>
  `      ${label}: ${s.mean.toFixed(0)} ± ${s.stddev.toFixed(0)} [${s.min}–${s.max}]`;

function printTest(agg: NodeAggregate, times: number): void {
  const shortId = agg.nodeid.split(" > ").slice(-1)[0];
  console.log(`\n  ${rateColor(agg.pass.rate)}${agg.pass.passed}/${agg.pass.total} ${agg.pass.total ? pct(agg.pass.rate) : "no verdict"}${RESET}  ${shortId}`);
  if (agg.unscored) {
    console.log(
      `      ${RED}${agg.unscored} run(s) not scored${RESET} ${DIM}— the judge gave no verdict, or the run could not be measured; they are` +
        ` in no rate. See judge_error and measurement_error in results/records.jsonl${RESET}`,
    );
  }
  if (agg.metrics.durationMs.n === 0) return; // no run was measured, so nothing else is known of the case
  if (!isWithoutSkills(agg.environment) && !isConfirmed(agg.environment)) {
    console.log(`      ${RED}skill descriptions not confirmed complete${RESET} ${DIM}(${agg.environment})${RESET}`);
  }
  if (agg.leftOut) {
    console.log(`      ${RED}${agg.leftOut} run(s) left out${RESET} ${DIM}— their skill environment is not ${agg.environment}${RESET}`);
  }
  for (const [skill, u] of Object.entries(agg.skillUse)) {
    console.log(
      `      ${DIM}skill ${skill}: loaded in ${u.loaded} run(s)` +
        `${u.failed ? `, ${RESET}${RED}refused in ${u.failed}${RESET}${DIM}` : ""}` +
        `${u.read ? `, a file of it read in ${u.read}` : ""} (loading is not following)${RESET}`,
    );
  }
  const practices = Object.entries(agg.practices);
  if (practices.length) {
    for (const [text, s] of practices) {
      console.log(`      ${rateColor(s.rate)}${s.passed}/${s.total} ${pct(s.rate).padStart(4)}${RESET}  ${text}`);
    }
  }
  console.log(statLine("turns   ", agg.metrics.numTurns));
  console.log(statLine("duration", agg.metrics.durationMs));
  console.log(statLine("tok_out ", agg.metrics.outputTokens));
  if (times < 5) console.log(`      ${DIM}(n=${times}: stddev indicative only)${RESET}`);
}

/** Under EVAL_CONFIG=baseline a test that cannot leave the artifact out is refused here, and not one by one in runs that the others pay for. */
function noBaseline(tests: ListedTest[]): string | undefined {
  const without = IS_BASELINE ? withoutBaseline(tests) : [];
  if (!without.length) return undefined;
  return [
    `  ${RED}Nothing was started: ${without.length} of ${tests.length} test(s) have no baseline, and EVAL_CONFIG=baseline asks for one.${RESET}`,
    ...perTier(without),
    "  Only the skill and the agent tier can leave the artifact out. Narrow the selection to these two, for example with one of",
    '    -t "^skill:"   -t "^agent:"   -t "^(skill|agent):"',
    // Each only where it helps: without the variable, a test that leaves no record is refused by the next check.
    ...(without.some((t) => tierOf(t) !== undefined) ? ["  For retrieval or workflow, unset EVAL_CONFIG."] : []),
    ...(without.some((t) => tierOf(t) === undefined) ? ["  A test of no known tier, or one that is no eval, is refused without the variable too: it is not known to leave a record."] : []),
  ].join("\n");
}

/** Only the evals of a tier are known to leave a record, and without one there is nothing to say of a test. */
function withoutRecord(tests: ListedTest[]): string | undefined {
  const without = tests.filter((t) => tierOf(t) === undefined);
  if (!without.length) return undefined;
  return [
    `  ${RED}Nothing was started: ${without.length} of ${tests.length} test(s) are not known to leave a record.${RESET}`,
    ...perTier(without),
    "  A series goes by the records of its tests. The evals of a tier leave them: those whose outermost suite is skill:<name>,",
    "  agent:<name>, retrieval:<name> or workflow:<name>. Leave the others out with a path or -t, for example",
    '    -t "^(skill|agent|retrieval|workflow):"',
    "  or run them with pnpm vitest run.",
  ].join("\n");
}

const savedAs = (label: string): string => join(RESULTS_DIR, `repeat-${label}.json`);

/** Digits and nothing else. `Number` alone rounds "1.0000000000000001" to a whole number and takes "0x2" for one. */
function inDigits(text: string): number | undefined {
  const n = /^[1-9][0-9]*$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(n) ? n : undefined;
}

function printFloor(floor: ActivationFloor): void {
  const of = (verdict: string) => floor.cases.filter((c) => c.verdict === verdict);
  const [breaches, open] = [of("breached"), of("not_judged")];
  if (breaches.length) {
    console.log(`\n${RED}Activation floor: ${breaches.length} case(s) have NEVER engaged${RESET}`);
    for (const b of breaches) {
      console.log(`  ${RED}0/${b.measured}${RESET} lifetime (${floor.model})  ${b.skill}  ${DIM}${b.test.split(" > ").slice(-1)[0]}${RESET}`);
    }
    console.log(
      `\n${DIM}Not once in ${floor.threshold}+ runs is not model variance. Before touching` +
        ` the skill's description,\n  check the case itself: is every path in the prompt present in` +
        ` the workspace, and does the\n  workspace CLAUDE.md route the question elsewhere? Read` +
        ` results/outputs/ for the trace —\n  a skill cannot engage on a file that does not exist.` +
        `${RESET}`,
    );
  }
  // Silence would pass for a floor that is met.
  if (open.length) console.log(`\n${DIM}Activation floor: not judged for ${open.length} case(s), which is not the same as met${RESET}`);
  for (const c of open) console.log(`  ${DIM}${c.engaged}/${c.measured} lifetime (${floor.model})  ${c.skill}  ${c.test.split(" > ").slice(-1)[0]}: ${c.why}${RESET}`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  // Runs are capped to keep token spend bounded — LLM sessions are expensive. The default of 2 is
  // enough to catch a blatantly flaky case; 5 is the point where the printed stddev stops being
  // "indicative only" (see printTest). Raise the ceiling for a deliberate stability run with
  // EVAL_REPEAT_MAX, which is also what -n is capped to.
  const cap = process.env.EVAL_REPEAT_MAX ?? "5";
  const floorN = process.env.EVAL_ACTIVATION_FAIL_N ?? String(ACTIVATION_FLOOR_FAIL_N);
  // As they were given, name and value. -n and --times are one setting.
  const counts: [string, string][] = [];
  const labels: [string, string][] = [];
  const vitestArgs: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-n" || a === "--times") counts.push([a, argv[++i] ?? ""]);
    else if (a === "--label") labels.push([a, argv[++i] ?? ""]);
    else vitestArgs.push(a);
  }
  const wanted = counts.at(-1)?.[1] ?? "2";
  const label = labels.at(-1)?.[1];
  // Refused whatever the values are: to take one of them would be to ignore the other without a word.
  const twice = (name: string, given: [string, string][]) =>
    given.length > 1 && `${name} can be given only once, and not as ${given.map(([as, value]) => `${as} ${JSON.stringify(value)}`).join(" ")}.`;
  // All of it before the first session: found later, a wrong value has already cost the series, or decides nothing without a word.
  const [asked, maxTimes, threshold] = [wanted, cap, floorN].map(inDigits);
  const wrong = [
    twice("-n (or --times)", counts),
    twice("--label", labels),
    asked === undefined && `-n takes a whole number of runs in digits, 1 or more, and not ${JSON.stringify(wanted)}.`,
    maxTimes === undefined && `EVAL_REPEAT_MAX takes a whole number of runs in digits, 1 or more, and not ${JSON.stringify(cap)}.`,
    threshold === undefined && `EVAL_ACTIVATION_FAIL_N takes a whole number of runs in digits, 1 or more, and not ${JSON.stringify(floorN)}.`,
    label !== undefined &&
      !/^[A-Za-z0-9][\w.-]{0,99}$/.test(label) &&
      `--label is part of a file name: up to 100 letters, digits, ".", "_" and "-", the first a letter or digit, and not ${JSON.stringify(label)}.`,
  ].filter((w) => w !== false);
  if (vitestArgs.length === 0 || asked === undefined || maxTimes === undefined || threshold === undefined || wrong.length) {
    for (const w of wrong) console.error(`${w} Nothing was started.`);
    console.error("usage: pnpm eval:repeat <vitest pattern> [-n times] [-t testNamePattern] [--label name]");
    process.exit(1);
  }
  if (label !== undefined && isTaken(savedAs(label))) {
    console.error(`The label '${label}' is taken, there is ${savedAs(label)} already.\nIt is not overwritten. Take another label. Nothing was started.`);
    process.exit(1);
  }
  const times = Math.min(asked, maxTimes);
  if (times < asked) console.error(`  ${DIM}capping -n ${asked} → ${times} (token economy)${RESET}`);
  vitestArgs.splice(0, vitestArgs.length, ...resolveEvalPatterns(vitestArgs));

  console.log(`\nRepeat: ${vitestArgs.map((a) => (a.includes(" ") ? JSON.stringify(a) : a)).join(" ")}`);
  const selected = testsToRun(vitestArgs);
  if (selected === undefined) return;
  // The baseline first: what withoutRecord() advises would lead straight to it.
  const refused = noBaseline(selected) ?? withoutRecord(selected) ?? noNameOfTheirOwn(selected);
  if (refused) {
    console.error(refused);
    process.exitCode = 1;
    return;
  }
  const nCases = selected.length;
  console.log(`  ${nCases} test(s) × ${times} runs  (full traces in results/outputs/)\n`);
  // Cost tripwire. A case is a real model session, and a pattern that matches more than intended
  // is invisible in the summary that follows — it just looks like a broader series. Quoting the
  // args above makes a mangled -t value legible; this makes an unexpectedly wide match legible.
  if (nCases * times > REPEAT_WARN_SESSIONS) {
    console.log(
      `  ${RED}${nCases * times} test runs${RESET} — more than ${REPEAT_WARN_SESSIONS} (${SESSIONS_NOTE}).\n` +
        `  If that is more than you meant, check the pattern above:\n` +
        `  ${DIM}a -t value is ONE argument (quote it), and every bare positional is a separate` +
        ` file filter.${RESET}\n`,
    );
  }
  const runs: SeriesRun<string>[] = [];
  const called = namesakes(selected.map(fullName));
  for (let i = 1; i <= times; i++) {
    const run: SeriesRun<string> = { config: EVAL_CONFIG, run: i, ...(await runVitestOnce(`run ${i}/${times}`, vitestArgs)) };
    runs.push(run);
    const rows = rowsOf(selected, run, loadRecords());
    const { counted: fresh, contradictory, missing, unplanned } = rows;
    const scored = fresh.filter((r) => !isUnscored(r));
    const passed = scored.filter((r) => r.outcome).length;
    const lost = fresh.length - scored.length;
    const mark = fresh.length && passed === fresh.length && !missing.length && !contradictory.length && !unplanned.length ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
    console.log(
      `  run ${i}/${times}  ${mark} ${passed}/${scored.length} cases${lost ? `  ${RED}${lost} not scored${RESET}` : ""}` +
        (missing.length ? `  ${RED}${missing.length} of ${nCases} selected tests without a record${RESET} (vitest: ${ended(run)})` : ""),
    );
    for (const l of explained(run, rows, called)) console.log(`        ${l}`);
  }

  const ledger = loadRecords();
  const tests = aggregate(countedRows(selected, runs, ledger));
  const completion = repeatCompletion(selected, times, runs, ledger, tests);
  // The activation floor. `indicative` deliberately stops one miss from failing a suite, but it
  // cannot tell a 4-in-5 skill from one that has never engaged at all — so "never engaged, ever" is
  // asserted HERE, where an exit code is ours to set.
  //
  // Judged on the case's whole recorded LIFETIME at this model, not on this series: a skill that
  // engages 1 run in 17 (measured: onion-architecture) produces an all-zero series of 5 about 73%
  // of the time, and failing on that would make the gate noise. Scoped to the cases of this series,
  // so it never fails on an unrelated old one. And only on rows whose skill descriptions were
  // confirmed complete: a session shown the bare name cannot convict the description.
  const floor = activationFloor(selected, runs, ledger, tests, threshold, EVAL_ACTIVATION_MODEL);
  let code = exitCode(completion, floor);
  const status = STATUS[completion.status];
  const colour = completion.status === "complete" ? GREEN : RED;
  const said = repeatInWords(completion);

  completion.runs.forEach((r, i) => {
    if (!r.output_file) return;
    try {
      mkdirSync(dirname(join(RESULTS_DIR, r.output_file)), { recursive: true });
      writeFileSync(join(RESULTS_DIR, r.output_file), withoutColours(runs[i].output));
    } catch (e) {
      // The results are worth more than what vitest said about those that are missing.
      console.log(`  ${RED}vitest's output of run ${r.run} could not be kept:${RESET} ${e instanceof Error ? e.message : e}`);
      delete r.output_file;
    }
  });

  console.log(`\n${"=".repeat(60)}\nRepeat summary (${times} runs)\n${"=".repeat(60)}`);
  console.log(`  ${colour}${said.status}${RESET}`);
  for (const l of said.counts) console.log(`    ${l}`);
  for (const id of Object.keys(tests).sort()) printTest(tests[id], times);
  if (said.absent.length || said.gaps.length) console.log("");
  for (const a of said.absent) console.log(`  ${RED}${a}${RESET}`); // all of them: nothing else in the summary has their names
  for (const g of said.gaps.slice(0, GAPS_SHOWN)) console.log(`  ${RED}${g}${RESET}`);
  if (said.gaps.length > GAPS_SHOWN) console.log(`  ${RED}and ${said.gaps.length - GAPS_SHOWN} more such lines${RESET}`);
  printFloor(floor);

  let saved = "";
  if (label !== undefined) {
    const git = gitInfo();
    const file = savedAs(label);
    try {
      saveNew(file, JSON.stringify({ label, git_sha: git.sha, dirty: git.dirty, times, vitestArgs, exit_code: code, completion, activation_floor: floor, tests }, null, 2));
      console.log(`\n${colour}Saved as '${label}' (${status})${RESET} -> ${file}`);
      console.log(`Compare with: pnpm eval:delta <baseline-label> ${label}`);
    } catch (e) {
      code = 1;
      saved = ", NOT SAVED";
      const why = (e as NodeJS.ErrnoException).code === "EEXIST" ? "a file of this name appeared while the series ran, and it is not overwritten" : e instanceof Error ? e.message : e;
      console.error(`\n${RED}NOT SAVED:${RESET} ${file}: ${why}`);
      const recorded = completion.runs.filter((r) => r.records).map((r) => r.invocation_id);
      console.error(recorded.length ? `Its rows are in ${join(RESULTS_DIR, "records.jsonl")}, with the invocation_id ${recorded.join(", ")}` : "It left no record either.");
    }
  }
  process.exitCode = code;
  console.log(`\n  ${status}${floor.status === "breached" ? ", activation floor broken" : ""}${saved}, exit code ${code}.`);
}

/** Of the gaps in tests that did leave a record, and of what does not belong here. More of them would push the rates out of sight. */
const GAPS_SHOWN = 10;

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
