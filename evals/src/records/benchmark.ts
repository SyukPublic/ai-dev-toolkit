/**
 * Benchmark a skill/agent's LIFT: run a pattern N times with the artifact injected (candidate)
 * and N times without it (baseline: raw model), then report mean ± stddev / min / max per
 * configuration, the delta, a per-practice matrix, and deterministic analyst flags. This is the
 * with_skill vs without_skill comparison from skill-creator v2.
 *
 * The lift is computed over the runs both configurations have in common: per case, those of one skill environment
 * (`skillEnvironment`), and only cases where both sides have a verdict in it. A candidate that had the skills against
 * a baseline whose list nobody confirmed measures the list, so there the lift is N/A, with the reason, and no number.
 * The order of the rows decides nothing.
 *
 * Exit code 0: complete, whatever the lift. 2: there is a lift, but not over everything that was selected. 1: there is none, or
 * nothing was started. An empty selection starts nothing and is 0. What counts as complete: completion.ts.
 *
 *   pnpm eval:benchmark skills/cpp-style -t "^skill:" -n 5
 *
 * Skill and agent tier only: they alone read EVAL_CONFIG (src/tasks.ts), so for any other test both configurations would be
 * the same runs, and the lift chance. A selection with such a test in it is refused as a whole, before the first run. The
 * suites of a skill hold trigger cases of the workflow tier as well, hence the `-t`.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GREEN, RED, YELLOW, DIM, RESET } from "../ansi.js";
import { NotStarted, SESSIONS_NOTE, runVitestOnce, testsToRun, type ListedTest } from "../run-vitest.js";
import { EVAL_AGENT_RUN, EVAL_MODEL, EVAL_JUDGE_MODEL } from "../config.js";
import { RESULTS_DIR } from "../artifacts/paths.js";
import { gitInfo } from "../git.js";
import {
  EXIT_CODE,
  STATUS,
  completion,
  countedRows,
  ended,
  fullName,
  inWords,
  namesakes,
  noLiftPossible,
  quoted,
  rowsOf,
  sharedNames,
  withoutColours,
  type Completion,
  type Config,
  type SeriesRun,
} from "./completion.js";
import {
  aggregate,
  byConfig,
  calcStats,
  computeFlags,
  isUnscored,
  loadRecords,
  isConfirmed,
  relation,
  skillEnvironment,
  testId,
  type EvalRecord,
  type Flag,
  type NodeAggregate,
  type Series,
  type Stats,
} from "./stats.js";

/** One run. If there was no process, it is a run without a record that says why, and what the other runs measured is kept. */
async function runOnce(label: string, vitestArgs: string[], config: Config): Promise<Omit<SeriesRun, "config" | "run">> {
  try {
    return await runVitestOnce(label, vitestArgs, { EVAL_CONFIG: config });
  } catch (e) {
    if (!(e instanceof NotStarted)) throw e;
    return { id: e.id, code: null, signal: null, output: "", error: e.message };
  }
}

/** Run one config N times, with a live spinner per run, and return the vitest processes. Each run prints one outcome
 *  line read from the records it wrote of the selected tests; full per-run trace is suppressed (EVAL_QUIET) and lives
 *  in results/outputs/. */
async function runConfig(config: Config, times: number, vitestArgs: string[], tests: ListedTest[]): Promise<SeriesRun[]> {
  const runs: SeriesRun[] = [];
  const called = namesakes(tests.map(fullName));
  for (let i = 1; i <= times; i++) {
    const label = `${config.padEnd(9)} ${i}/${times}`;
    const run: SeriesRun = { config, run: i, ...(await runOnce(label, vitestArgs, config)) };
    runs.push(run);
    const { counted: fresh, contradictory, missing, unplanned } = rowsOf(tests, run, loadRecords());
    const explain = () => {
      const { own, unhandled } = quoted(run.output, missing, called);
      for (const e of own.slice(0, 3)) console.log(`        ${DIM}${e}${RESET}`);
      if (own.length > 3) console.log(`        ${DIM}and ${own.length - 3} more${RESET}`);
      const rest = missing.length - own.length;
      if (rest && run.error === undefined) {
        const said = unhandled ? `vitest names an error that nobody handled, and not whose it is: ${unhandled}` : "vitest's output has no error that is surely theirs";
        console.log(`        ${DIM}${own.length ? `the other ${rest}` : `${rest} without a record`}: ${said}${RESET}`);
      }
      if (contradictory.length) {
        const says = [...new Set(contradictory.map((r) => JSON.stringify(r.config)))].join(", ");
        console.log(`        ${RED}${contradictory.length} record(s) say the configuration ${says}, but this process ran the ${config}${RESET} ${DIM}— in no number here${RESET}`);
      }
      if (unplanned.length) console.log(`        ${RED}${unplanned.length} test(s) that were not selected left a record${RESET} ${DIM}— in no number here${RESET}`);
    };
    if (fresh.length === 0) {
      console.log(`  ${label}  ${RED}${contradictory.length ? "no record that counts" : "no record of any selected test"}${RESET} (vitest: ${ended(run)})`);
      explain();
      continue;
    }
    const scored = fresh.filter((r) => !isUnscored(r));
    const passed = scored.filter((r) => r.outcome).length;
    const lost = fresh.length - scored.length;
    const scores = fresh.map((r) => r.score).filter((s): s is number => s !== undefined);
    const meanScore = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) : null;
    const mark = passed === fresh.length && !missing.length && !contradictory.length ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
    console.log(
      `  ${label}  ${mark} ${passed}/${scored.length} cases` +
        (meanScore !== null ? `  score ${meanScore}%` : "") +
        (lost ? `  ${RED}${lost} not scored${RESET}` : "") +
        (missing.length ? `  ${RED}${missing.length} of ${tests.length} selected tests without a record${RESET} (vitest: ${ended(run)})` : ""),
    );
    explain();
  }
  return runs;
}

interface CaseReport {
  /** Null when the two sides have no runs that can be compared; `why` says what is in the way. */
  environment: string | null;
  why?: string;
  /**
   * Of the shared runs. Without any, each side's own, which must not be set against each other; absent for a side
   * whose runs are of several environments, because there is no single rate to give.
   */
  candidate?: NodeAggregate;
  baseline?: NodeAggregate;
}

/**
 * Split one case into the runs its two sides share: those of one skill environment that compares and has a verdict on
 * both sides. Of several, a confirmed one goes first, then the one with more runs. If that still leaves more than one,
 * none is taken: each may give another lift, and only the order of the rows could choose between them.
 */
function commonRuns(cand: EvalRecord[], base: EvalRecord[]) {
  const environmentsOf = (rows: EvalRecord[]) => [...new Set(rows.map(skillEnvironment))].sort();
  const verdicts = (rows: EvalRecord[], env: string) =>
    rows.filter((r) => !isUnscored(r) && skillEnvironment(r) === env).length;
  const both = (env: string) => Math.min(verdicts(cand, env), verdicts(base, env));
  const compares = (env: string) => relation(env, env) === "same";
  const order = (a: string, b: string) => Number(isConfirmed(b)) - Number(isConfirmed(a)) || both(b) - both(a);

  const shared = environmentsOf(cand).filter((env) => compares(env) && both(env) > 0).sort(order);
  const best = shared.filter((env) => order(shared[0], env) === 0);
  if (best.length === 1) {
    const [environment] = best;
    const of = (rows: EvalRecord[]) => rows.filter((r) => skillEnvironment(r) === environment);
    /** Why the runs of another environment on one side are in no number. */
    const reason = (env: string, own: EvalRecord[], other: EvalRecord[]): string => {
      if (!compares(env)) return "their skill list is not confirmed";
      if (!verdicts(other, env)) return "the other side has no verdict in their skill environment";
      if (!verdicts(own, env)) return "their own side has no verdict in their skill environment";
      return isConfirmed(environment) && !isConfirmed(env)
        ? "their case has shared runs with a confirmed skill list, which go first"
        : "their case has more shared runs in another skill environment";
    };
    const reasons = (own: EvalRecord[], other: EvalRecord[]) =>
      own.map(skillEnvironment).filter((env) => env !== environment).map((env) => reason(env, own, other));
    return { environment, cand: of(cand), base: of(base), leftOut: [...reasons(cand, base), ...reasons(base, cand)] };
  }

  const [c, b] = [cand, base].map((rows) => environmentsOf(rows.filter((r) => !isUnscored(r))));
  const unproven = c.filter((env) => b.includes(env) && !compares(env));
  const why = best.length
    ? `${best.length} shared skill environments are equally good, and each may give another lift (${best.join(", ")})`
    : !c.length || !b.length
      ? `no ${(c.length ? base : cand).length ? "verdict in the " : ""}${c.length ? "baseline" : "candidate"} runs`
      : `skill environment ${c.join(", ")} vs ${b.join(", ")}` +
        (unproven.length ? ` (on both sides but not confirmed: ${unproven.join(", ")})` : "");
  const leftOut = [...cand, ...base].map(() => "their case is not compared, for the reason given with it");
  return { environment: null, why, cand, base, leftOut };
}

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** One configuration over the shared runs. The rate is the mean of the cases' rates, so a case with runs left out on
 *  one side weighs the same on both; with equal numbers of runs that is the plain pooled rate. */
function summarize(all: EvalRecord[], shared: EvalRecord[], cases: NodeAggregate[]) {
  // As in `aggregate`: what a run cost that measured nothing is on its row and in no mean; a run whose judge failed counts.
  const measured = shared.filter((r) => r.measurement_error === undefined);
  return {
    n: shared.filter((r) => !isUnscored(r)).length,
    unscored: shared.filter(isUnscored).length,
    left_out: all.length - shared.length,
    pass_rate: mean(cases.map((c) => c.pass.rate)),
    outputTokens: calcStats(measured.map((r) => r.metrics?.outputTokens ?? 0)),
    durationMs: calcStats(measured.map((r) => r.metrics?.durationMs ?? 0)),
    numTurns: calcStats(measured.map((r) => r.num_turns ?? 0)),
  };
}

export interface BenchmarkMetadata {
  pattern: string;
  task_model: string;
  judge_model: string;
  runs_per_configuration: number;
  git_sha: string;
  dirty: boolean;
  timestamp: string;
}

/**
 * The comparison of the rows it is given. `baselineStarted` is false when the series was stopped before the baseline, and `called`
 * has the tests that need more than their short name in a note (`namesakes`).
 */
export function buildReport(
  cand: EvalRecord[],
  base: EvalRecord[],
  metadata: BenchmarkMetadata,
  baselineStarted = true,
  called = new Map<string, string>(),
) {
  const nodeids = [...new Set([...cand, ...base].map((r) => r.nodeid))].sort();
  const tests: Record<string, CaseReport> = {};
  const shared = { cand: [] as EvalRecord[], base: [] as EvalRecord[] };
  const notes: string[] = [];
  const leftOut = new Map<string, number>();
  const flags: { nodeid: string; practice?: string; flags: Flag[] }[] = [];

  for (const id of nodeids) {
    const of = (rows: EvalRecord[]) => rows.filter((r) => r.nodeid === id);
    const runs = commonRuns(of(cand), of(base));
    for (const why of runs.leftOut) leftOut.set(why, (leftOut.get(why) ?? 0) + 1);
    const c: NodeAggregate | undefined = aggregate(runs.cand)[id];
    const b: NodeAggregate | undefined = aggregate(runs.base)[id];
    if (runs.environment === null) {
      const alone = (side?: NodeAggregate) => (side?.leftOut ? undefined : side);
      const judged = (rows: EvalRecord[]) => rows.some((r) => !isUnscored(r));
      // Nothing is missing of a baseline that was not to run: it is the candidate that compares with nothing.
      const stopped = !baselineStarted && judged(runs.cand);
      const why = stopped ? "its skill environment compares with nothing, so the baseline was not started" : runs.why;
      tests[id] = { environment: null, why, candidate: alone(c), baseline: alone(b) };
      notes.push(`not compared, ${why}: ${called.get(testId(id)) ?? shortName(id)}`);
      // The other flags set one side against the other.
      flags.push({ nodeid: id, flags: [stopped || (judged(runs.cand) && judged(runs.base)) ? "not_comparable" : "missing_data"] });
      continue;
    }
    tests[id] = { environment: runs.environment, candidate: c, baseline: b };
    shared.cand.push(...runs.cand);
    shared.base.push(...runs.base);
    const testFlags = computeFlags(c.pass, b.pass, {
      candTokens: c.metrics.outputTokens.mean,
      baseTokens: b.metrics.outputTokens.mean,
    });
    if (testFlags.length) flags.push({ nodeid: id, flags: testFlags });
    for (const text of practiceTexts(tests[id])) {
      const pf = computeFlags(c.practices[text], b.practices[text]);
      if (pf.length) flags.push({ nodeid: id, practice: text, flags: pf });
    }
  }

  const compared = Object.values(tests).filter((t) => t.environment !== null);
  const sides = compared.map((t) => ({ c: t.candidate!, b: t.baseline! }));
  /** Mean over the compared cases of candidate − baseline; null without one. */
  const delta = (of: (a: NodeAggregate) => number) => mean(sides.map(({ c, b }) => of(c) - of(b)));
  const run_summary = {
    candidate: summarize(cand, shared.cand, sides.map((s) => s.c)),
    baseline: summarize(base, shared.base, sides.map((s) => s.b)),
  };
  for (const [why, n] of [...leftOut].sort(([a], [b]) => (a < b ? -1 : 1))) {
    notes.push(`${n} run(s) are in no number of the comparison: ${why}`);
  }

  return {
    metadata,
    run_summary,
    delta: {
      pass_rate: delta((a) => a.pass.rate),
      outputTokens: delta((a) => a.metrics.outputTokens.mean),
      numTurns: delta((a) => a.metrics.numTurns.mean),
      cases_compared: compared.length,
      cases: nodeids.length,
    },
    notes,
    tests,
    flags,
  };
}

/** As written to benchmark.json. Every number in the other two outputs comes from here. */
export type Report = ReturnType<typeof buildReport> & { completion: Completion };

/**
 * The report of a series. It compares the rows that `countedRows` gives, as `completion` does. What else its processes left, a test
 * that came later or a row that contradicts its process, is named there and is in no number.
 */
export function reportOn(tests: ListedTest[], runs: SeriesRun[], ledger: EvalRecord[], metadata: BenchmarkMetadata): Report {
  const { candidate = [], baseline = [] } = byConfig(countedRows(tests, runs, ledger));
  const built = buildReport(candidate, baseline, metadata, runs.some((r) => r.config === "baseline"), namesakes(tests.map(fullName)));
  return { completion: completion(tests, metadata.runs_per_configuration, runs, ledger, built), ...built };
}

const shortName = (nodeid: string): string => nodeid.split(" > ").at(-1)!;
const practiceTexts = (t: CaseReport): string[] => [
  ...new Set([...Object.keys(t.candidate?.practices ?? {}), ...Object.keys(t.baseline?.practices ?? {})]),
];

const NA = "N/A";
const pct = (r: number | null) => (r === null ? NA : `${Math.round(r * 100)}%`);
const signed = (d: number, digits = 0) => `${d > 0 ? "+" : ""}${d.toFixed(digits)}`;
const cell = (s: Stats) => (s.n ? `${s.mean.toFixed(0)} ± ${s.stddev.toFixed(0)} [${s.min}–${s.max}] (n=${s.n})` : NA);
/** The lift in words, the same in the console and in the Markdown. */
const lift = ({ delta: d, completion: { tests: t } }: Report): string =>
  d.pass_rate === null
    ? `${NA}, no case has comparable runs on both sides`
    : `${signed(d.pass_rate * 100)}% pass rate` + (t.compared < t.selected ? ` (over ${t.compared} of ${t.selected} selected tests)` : "");

/**
 * The outermost suite of an eval that has a baseline (src/dsl/describe.ts). Its name is all that `vitest list` says of a
 * tier, so whatever is not known to have one is refused.
 */
const WITH_BASELINE = /^(skill|agent):\S.* > /;
/** Any other file holds unit tests, which have no baseline, whatever their suites are called. */
const isEval = (t: ListedTest): boolean => t.file.endsWith(".eval.ts");

/** Why these tests cannot be benchmarked, or undefined when all of them can. */
export const refusal = (tests: ListedTest[]): string | undefined => noBaseline(tests) ?? noNameOfTheirOwn(tests);

function noNameOfTheirOwn(tests: ListedTest[]): string | undefined {
  const shared = sharedNames(tests);
  if (!shared.length) return undefined;
  return [
    `  ${RED}Nothing was started: ${shared.length} full name(s) stand for more than one test.${RESET}`,
    ...shared.map((name) => `    ${name}`),
    "  A record says which test it is of by this name alone, so nobody could see that one of them left none.",
    "  Give each test a name of its own, or leave them out with -t.",
  ].join("\n");
}

function noBaseline(tests: ListedTest[]): string | undefined {
  const without = tests.filter((t) => !isEval(t) || !WITH_BASELINE.test(t.name));
  if (!without.length) return undefined;
  const tiers = new Map<string, ListedTest[]>();
  for (const t of without) {
    const tier = !isEval(t) ? "not an eval" : (/^(retrieval|workflow):\S.* > /.exec(t.name)?.[1] ?? "no known tier");
    tiers.set(tier, [...(tiers.get(tier) ?? []), t]);
  }
  const perTier = [...tiers].map(([tier, of]) => {
    const files = [...new Set(of.map((t) => t.file.split(/[\\/]/).at(-1)))];
    const more = files.length > 3 ? ` and ${files.length - 3} more` : "";
    return `    ${tier.padEnd(13)} ${String(of.length).padStart(4)}  ${files.slice(0, 3).join(", ")}${more}`;
  });
  return [
    `  ${RED}Nothing was started: ${without.length} of ${tests.length} test(s) have no baseline.${RESET}`,
    ...perTier,
    "  A benchmark compares runs with and without the artifact, and only the skill and the agent tier can leave it out.",
    "  Elsewhere both sides would be the same runs. Narrow the selection to these two, for example with one of",
    '    -t "^skill:"   -t "^agent:"   -t "^(skill|agent):"',
    "  or use eval:repeat, which takes every tier.",
  ].join("\n");
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let runs = "5";
  let label: string | undefined;
  const vitestArgs: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-n" || a === "--runs" || a === "--times") runs = argv[++i] ?? "";
    else if (a === "--label") label = argv[++i];
    else vitestArgs.push(a);
  }
  // Completeness is counted in runs, so there is no such thing as one and a half of them.
  const times = runs.trim() ? Number(runs) : NaN;
  const countable = Number.isSafeInteger(times) && times >= 1;
  if (vitestArgs.length === 0 || !countable) {
    if (!countable) console.error(`-n takes a whole number of runs, 1 or more, and not ${JSON.stringify(runs)}. Nothing was started.`);
    console.error("usage: pnpm eval:benchmark <vitest pattern> [-t testNamePattern] [-n runs] [--label name]");
    process.exit(1);
  }
  if (EVAL_AGENT_RUN === "subagent") {
    // Here and not in the child runs: those of the candidate come first and would be paid for.
    console.error("EVAL_AGENT_RUN=subagent has no baseline: without its definition there is no agent to start.");
    process.exit(1);
  }

  // Sequential — never parallelize benchmark runs (subscription rate limits).
  console.log(`\nBenchmark: ${vitestArgs.join(" ")}`);
  const tests = testsToRun(vitestArgs);
  if (tests === undefined) return;
  const refused = refusal(tests);
  if (refused) {
    console.error(refused);
    process.exitCode = 1;
    return;
  }
  const nCases = tests.length;
  console.log(`  ${nCases} test(s) × ${times} runs × 2 configs = ${nCases * times * 2} test runs (${SESSIONS_NOTE})`);
  console.log(`  ${GREEN}candidate${RESET} = artifact injected (with skill)   ${DIM}·${RESET}   ${YELLOW}baseline${RESET} = raw model, no artifact\n`);
  const series = await runConfig("candidate", times, vitestArgs, tests);
  const why = noLiftPossible(countedRows(tests, series, loadRecords()));
  if (why === undefined) series.push(...(await runConfig("baseline", times, vitestArgs, tests)));
  else console.log(`  ${RED}The baseline was not started:${RESET} ${why}, so no baseline could give a lift.`);

  const git = gitInfo();
  const timestamp = new Date().toISOString();
  const report = reportOn(tests, series, loadRecords(), {
    pattern: vitestArgs.join(" "),
    task_model: EVAL_MODEL,
    judge_model: EVAL_JUDGE_MODEL,
    runs_per_configuration: times,
    git_sha: git.sha,
    dirty: git.dirty,
    timestamp,
  });

  const outDir = join(RESULTS_DIR, "benchmarks", timestamp.replace(/[:.]/g, "-"));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "benchmark.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(outDir, "benchmark.md"), renderMarkdown(report));
  report.completion.runs.forEach(({ output_file: file }, i) => file && writeFileSync(join(outDir, file), withoutColours(series[i].output)));
  const { status } = report.completion;
  process.exitCode = EXIT_CODE[status];
  console.log(renderConsole(report));
  console.log(`\n  ${STATUS[status]}, exit code ${EXIT_CODE[status]}. Full report: ${join(outDir, "benchmark.md")}`);
}

/** More of them would push the lift out of sight. */
const GAPS_SHOWN = 10;

/** Compact candidate | baseline | Δ table, then the practices (where the artifact earns its keep). */
export function renderConsole(report: Report): string {
  const { metadata, run_summary: sum, delta, tests } = report;
  const W = 18;
  const row = (metric: string, c: string, b: string, d: number | null, text: string, higherIsBetter = false) => {
    const col = d === null ? YELLOW : d === 0 ? DIM : d > 0 === higherIsBetter ? GREEN : RED;
    return `  ${metric.padEnd(12)}${c.padEnd(W)}${b.padEnd(W)}${col}${d === null ? NA : text}${RESET}`;
  };
  const num = (s: Stats, digits: number) => (s.n ? s.mean.toFixed(digits) : NA);
  const [c, b] = [sum.candidate, sum.baseline];
  const said = inWords(report.completion);
  const whole = report.completion.status === "complete";
  const lines = [
    `\n${"=".repeat(64)}\nBenchmark: ${metadata.pattern}  (${metadata.runs_per_configuration} runs/config)\n${"=".repeat(64)}`,
    `  ${whole ? GREEN : RED}${said.status}${RESET}`,
    ...said.counts.map((l) => `    ${l}`),
    "",
    `  ${GREEN}candidate${RESET} = with artifact   ${YELLOW}baseline${RESET} = raw model   Δ = candidate − baseline, mean over the cases\n`,
    `  ${"metric".padEnd(12)}${"candidate".padEnd(W)}${"baseline".padEnd(W)}Δ`,
    row("pass_rate", pct(c.pass_rate), pct(b.pass_rate), delta.pass_rate, `${signed((delta.pass_rate ?? 0) * 100)}%`, true),
    row("tok_out", num(c.outputTokens, 0), num(b.outputTokens, 0), delta.outputTokens, signed(delta.outputTokens ?? 0)),
    row("num_turns", num(c.numTurns, 1), num(b.numTurns, 1), delta.numTurns, signed(delta.numTurns ?? 0, 1)),
  ];

  const practices = Object.values(tests)
    .filter((t) => t.environment !== null)
    .flatMap((t) =>
      practiceTexts(t).map((text) => {
        const rate = (a?: NodeAggregate) => (a?.practices[text] ? pct(a.practices[text].rate) : "—").padStart(4);
        return `    ${rate(t.candidate)} → ${rate(t.baseline)}  ${text}`;
      }),
    );
  if (practices.length) lines.push(`\n  practices (candidate → baseline):`, ...practices);

  const d = delta.pass_rate;
  lines.push(`\n  ${d === null ? YELLOW : d > 0 ? GREEN : d < 0 ? RED : DIM}lift: ${lift(report)}${RESET}`);
  for (const g of said.gaps.slice(0, GAPS_SHOWN)) lines.push(`  ${RED}${g}${RESET}`);
  if (said.gaps.length > GAPS_SHOWN) lines.push(`  ${RED}and ${said.gaps.length - GAPS_SHOWN} more such lines, all of them in the report${RESET}`);
  for (const n of report.notes) lines.push(`  ${RED}${n}${RESET}`);
  if (report.flags.length) {
    lines.push(`  ${YELLOW}flags:${RESET}`);
    for (const f of report.flags) lines.push(`    ${YELLOW}${f.flags.join(", ").padEnd(22)}${RESET} ${f.practice ?? "(whole test)"}`);
  }
  return lines.join("\n");
}

export function renderMarkdown(report: Report): string {
  const { metadata: m, run_summary: sum } = report;
  const rateCell = (s?: Series) => (s && s.total ? `${pct(s.rate)} (${s.passed}/${s.total})` : "—");
  const lines: string[] = [];
  lines.push(`# Benchmark — ${m.pattern}`);
  lines.push("");
  lines.push(
    `Task model \`${m.task_model}\` · judge \`${m.judge_model}\` · ` +
      `${m.runs_per_configuration} runs/config · sha \`${m.git_sha}${m.dirty ? "-dirty" : ""}\` · ${m.timestamp}`,
  );
  lines.push("");
  const said = inWords(report.completion);
  lines.push(`**${said.status}**`, "", ...said.counts.map((l) => `- ${l}`), "");
  lines.push("## Summary (per configuration, comparable runs only)");
  lines.push("");
  lines.push("| metric | candidate | baseline |");
  lines.push("|---|---|---|");
  lines.push(`| pass_rate | ${pct(sum.candidate.pass_rate)} | ${pct(sum.baseline.pass_rate)} |`);
  lines.push(`| tokens_out | ${cell(sum.candidate.outputTokens)} | ${cell(sum.baseline.outputTokens)} |`);
  lines.push(`| duration_ms | ${cell(sum.candidate.durationMs)} | ${cell(sum.baseline.durationMs)} |`);
  lines.push(`| num_turns | ${cell(sum.candidate.numTurns)} | ${cell(sum.baseline.numTurns)} |`);
  lines.push("");
  lines.push(`**Lift (candidate − baseline, mean over the cases):** ${lift(report)}.`);
  for (const n of report.notes) lines.push("", `**Note:** ${n}`);
  if (said.gaps.length) lines.push("", "## What is missing", "", ...said.gaps.map((g) => `- ${g}`));
  const outputs = report.completion.runs.flatMap(({ config, run, exit_code: code, signal, error, output_file: file }) =>
    file || error !== undefined ? [`- ${config} run ${run}, vitest: ${ended({ code, signal, error })}${file ? `, all it said: [${file}](${file})` : ""}`] : [],
  );
  if (outputs.length) lines.push("", "The runs with a missing record:", "", ...outputs);
  lines.push("");
  lines.push("## Per-practice matrix");
  lines.push("");
  lines.push("| test / practice | candidate | baseline |");
  lines.push("|---|---|---|");
  for (const [id, t] of Object.entries(report.tests)) {
    const apart = t.environment === null ? " (not compared: each side by itself)" : "";
    lines.push(`| **${shortName(id)}**${apart} | ${rateCell(t.candidate?.pass)} | ${rateCell(t.baseline?.pass)} |`);
    for (const text of practiceTexts(t)) {
      lines.push(`| ${text} | ${rateCell(t.candidate?.practices[text])} | ${rateCell(t.baseline?.practices[text])} |`);
    }
  }
  lines.push("");
  lines.push("## Flags");
  lines.push("");
  if (!report.flags.length) lines.push("_none_");
  for (const f of report.flags) {
    lines.push(`- \`${f.flags.join(", ")}\` — ${shortName(f.nodeid)}${f.practice ? ` — ${f.practice}` : ""}`);
  }
  lines.push("");
  return lines.join("\n");
}

// Only as a script: importing it for a test must not start sessions.
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
