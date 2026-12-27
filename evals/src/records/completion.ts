/**
 * Whether a benchmark measured what it announced: every selected test, in every run, with the artifact and without it.
 *
 *   complete     every one of them has a verdict and is in the lift. PASS or FAIL and the sign of the lift do not matter
 *   incomplete   there is a lift, but something is missing from it, a test took part that nobody had selected, or a record
 *                contradicts the process that wrote it
 *   no_result    there is no lift
 *
 * It goes by the full name of each test in each process, and never by comparing numbers of rows: `--retry` gives a test
 * several rows, which would make up for one that has none, and a test that never left a row is in no row to count.
 * Which rows count is decided once, in `rowsOf`, for the stop, for the completeness and for the lift.
 * How vitest ended is written down and decides nothing. It ends with 1 for an ordinary FAIL, for a dead session and for an
 * error after the last test alike, and on Windows also when it was killed.
 *
 * Complete by what the rows say. A session that the API refused has no verdict (`measurement_error`); one that the model
 * refused has, and is a FAIL.
 *
 * What a series is held against, `rowsOf` and `tally`, is the same for eval:repeat; its status is in repeat-completion.ts.
 */

import { posix } from "node:path";
import { DIM, RED, RESET } from "../ansi.js";
import type { ListedTest, VitestRun } from "../run-vitest.js";
import { isUnscored, relation, skillEnvironment, testId, writtenBy, type EvalRecord } from "./stats.js";

export type Config = "candidate" | "baseline";

/** One vitest process of a series. */
export interface SeriesRun<C extends string = Config> extends VitestRun {
  config: C;
  run: number;
}

/** Tests × runs of one configuration. `expected` is the sum of the last four and `verdicts`; `in_lift` is a part of `verdicts`. */
export interface Side {
  expected: number;
  verdicts: number;
  in_lift: number;
  without_verdict: number;
  without_record: number;
  /** There is a record, but none that counts, see `rowsOf`. */
  contradictory: number;
  /** Never started, which is not the same as lost. */
  not_run: number;
}

const GAPS = {
  no_record: "no record",
  no_verdict: "a record without a verdict",
  left_out: "a verdict that is not in the lift",
  contradictory: "a record of another configuration than the process that wrote it, so in none of the numbers",
  not_selected: "not in the list this benchmark began with, so in none of its numbers",
};
export interface Gap {
  what: keyof typeof GAPS;
  test: string;
  /** Its name without the file, or with so much of the path as tells it from a namesake in another file. */
  name: string;
  /** What the `contradictory` records say, in each of the runs below: runs whose records say something else are another gap. */
  says?: string[];
  /** The runs it concerns. */
  candidate?: number[];
  baseline?: number[];
}

export interface Completion {
  status: "complete" | "incomplete" | "no_result";
  /** Why there is no lift; on `no_result` only. */
  reason?: string;
  /** Selected by `vitest list`, with a record in any run, and with a part in the lift. */
  tests: { selected: number; recorded: number; compared: number };
  candidate: Side;
  baseline: Side;
  baseline_started: boolean;
  gaps: Gap[];
  runs: {
    config: Config;
    run: number;
    invocation_id: string;
    exit_code: number | null;
    signal: string | null;
    /** Why there was no process at all. */
    error?: string;
    records: number;
    /** Everything vitest said, without its colours, beside the report. For a run in which a selected test left no record. */
    output_file?: string;
  }[];
}

export const EXIT_CODE = { complete: 0, no_result: 1, incomplete: 2 } as const;
export const STATUS = { complete: "COMPLETE", incomplete: "INCOMPLETE", no_result: "NO RESULT" } as const;

/** What a test is identified by, everywhere in a benchmark. */
export const fullName = (t: ListedTest): string => testId(`${t.file} > ${t.name}`);
const withoutFile = (test: string): string => test.split(" > ").slice(1).join(" > ");
export const ended = (r: Pick<SeriesRun, "code" | "signal" | "error">): string =>
  r.error !== undefined ? `could not be started, ${r.error}` : r.signal ? `ended by ${r.signal}` : `exit code ${r.code}`;

/** Full names that several of the tests have. A row says no more than that name, so nobody could tell whose it is. */
export function sharedNames(tests: ListedTest[]): string[] {
  const names = tests.map(fullName);
  return [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
}

/**
 * The tests whose name another file has as well, each with the shortest end of its path that no namesake has: the name alone would
 * leave open which of them is meant.
 */
export function namesakes(tests: string[]): Map<string, string> {
  const end = (test: string, parts: number): string => test.split(" > ")[0].split("/").slice(-parts).join("/");
  const out = new Map<string, string>();
  for (const test of new Set(tests)) {
    const others = tests.filter((t) => t !== test && withoutFile(t) === withoutFile(test));
    if (!others.length) continue;
    let parts = 1;
    while (others.some((o) => end(o, parts) === end(test, parts))) parts++;
    out.set(test, `${end(test, parts)} > ${withoutFile(test)}`);
  }
  return out;
}

/**
 * The rows of one run, held against the tests that were selected. A row counts for a run if its process wrote it, it is of a selected
 * test, and it says the configuration that the process was started in. One that says another contradicts its process: nobody
 * knows which of the two is wrong, so it counts for neither. The rows that count have the nodeid as `vitest list` spelled it, so that
 * whoever groups them by it goes by the same test; the ledger keeps its own.
 */
export function rowsOf(tests: ListedTest[], run: Pick<SeriesRun<string>, "id" | "config">, ledger: EvalRecord[]) {
  const listed = new Map(tests.map((t) => [fullName(t), `${t.file} > ${t.name}`]));
  const all = writtenBy(ledger, run.id);
  const recorded = new Set(all.map((r) => testId(r.nodeid)));
  const planned = all.flatMap((r) => {
    const nodeid = listed.get(testId(r.nodeid));
    return nodeid === undefined ? [] : [{ ...r, nodeid }];
  });
  return {
    counted: planned.filter((r) => r.config === run.config),
    contradictory: planned.filter((r) => r.config !== run.config),
    missing: [...listed.keys()].filter((t) => !recorded.has(t)),
    unplanned: [...recorded].filter((t) => !listed.has(t)),
  };
}

/** The rows of these runs that count. */
export const countedRows = (tests: ListedTest[], runs: SeriesRun<string>[], ledger: EvalRecord[]): EvalRecord[] =>
  runs.flatMap((run) => rowsOf(tests, run, ledger).counted);

export type Missing = keyof typeof GAPS;

/**
 * Tests × runs of one configuration, and what is missing from them, by the name of each test in each process. `environment` has the
 * skill environment of the rows that are in the number which the command gives of a test; a verdict outside it is left out.
 * `hasVerdict` says whether the rows that one test left in one run are a verdict.
 */
export function tally<C extends string>(
  tests: ListedTest[],
  times: number,
  own: SeriesRun<C>[],
  ledger: EvalRecord[],
  environment: Map<string, string | null>,
  hasVerdict = (rows: EvalRecord[]): boolean => rows.some((r) => !isUnscored(r)),
) {
  const names = tests.map(fullName);
  const n = { expected: names.length * times, verdicts: 0, counted: 0, without_verdict: 0, without_record: 0, contradictory: 0, not_run: 0 };
  n.not_run = n.expected - names.length * own.length;
  const recorded = new Set<string>();
  const missing: { what: Missing; test: string; run: SeriesRun<C>; says?: string[] }[] = [];
  for (const run of own) {
    const rows = rowsOf(tests, run, ledger);
    for (const test of names) {
      const of = (some: EvalRecord[]) => some.filter((r) => testId(r.nodeid) === test);
      const [left, against] = [of(rows.counted), of(rows.contradictory)];
      const judged = left.filter((r) => !isUnscored(r));
      if (against.length) missing.push({ what: "contradictory", test, run, says: [...new Set(against.map((r) => String(r.config)))].sort() });
      if (!rows.missing.includes(test)) recorded.add(test);
      if (rows.missing.includes(test)) n.without_record++, missing.push({ what: "no_record", test, run });
      else if (!left.length) n.contradictory++;
      else if (!hasVerdict(left)) n.without_verdict++, missing.push({ what: "no_verdict", test, run });
      else {
        n.verdicts++;
        if (judged.every((r) => skillEnvironment(r) === environment.get(test))) n.counted++;
        else missing.push({ what: "left_out", test, run });
      }
    }
    for (const test of rows.unplanned) missing.push({ what: "not_selected", test, run });
  }
  return { n, recorded, missing };
}

/**
 * Why no baseline could give these candidate rows a lift, or undefined when one could. `commonRuns` in benchmark.ts takes a
 * verdict in an environment that compares with itself, on both sides; this is its rule for the one side that is known.
 * Not `isConfirmed`: a session without skills and a known partial list compare as well.
 */
export function noLiftPossible(candidate: EvalRecord[]): string | undefined {
  const environments = [...new Set(candidate.filter((r) => !isUnscored(r)).map(skillEnvironment))].sort();
  if (!environments.length) return "no candidate run has a verdict";
  if (environments.some((env) => relation(env, env) === "same")) return undefined;
  return `the candidate has verdicts, but none in a skill environment that can be compared (${environments.join(", ")})`;
}

/** `report` is the one over `countedRows`. Without a run of the baseline, the series was stopped by `noLiftPossible`. */
export function completion(
  tests: ListedTest[],
  times: number,
  runs: SeriesRun[],
  ledger: EvalRecord[],
  report: { delta: { pass_rate: number | null }; tests: Record<string, { environment: string | null }> },
): Completion {
  const names = tests.map(fullName);
  const environment = new Map(Object.entries(report.tests).map(([id, t]) => [testId(id), t.environment]));
  const recorded = new Set<string>();
  const gaps = new Map<string, Omit<Gap, "name">>();
  const gap = (what: Gap["what"], test: string, { config, run }: SeriesRun, says?: string[]): void => {
    const key = JSON.stringify([what, test, says]);
    if (!gaps.has(key)) gaps.set(key, { what, test, ...(says ? { says } : {}) });
    (gaps.get(key)![config] ??= []).push(run);
  };

  const side = (config: Config): Side => {
    const { n, recorded: seen, missing } = tally(tests, times, runs.filter((r) => r.config === config), ledger, environment);
    for (const test of seen) recorded.add(test);
    for (const m of missing) gap(m.what, m.test, m.run, m.says);
    const { counted: in_lift, verdicts, expected, ...rest } = n;
    return { expected, verdicts, in_lift, ...rest };
  };
  const [candidate, baseline] = [side("candidate"), side("baseline")];
  const called = namesakes([...names, ...[...gaps.values()].map((g) => g.test)]);
  const status = report.delta.pass_rate === null ? "no_result" : gaps.size || candidate.not_run || baseline.not_run ? "incomplete" : "complete";
  const reason =
    noLiftPossible(countedRows(tests, runs.filter((r) => r.config === "candidate"), ledger)) ??
    (baseline.verdicts ? "both configurations have verdicts, but no test can be compared" : "no baseline run has a verdict");

  return {
    status,
    ...(status === "no_result" ? { reason } : {}),
    tests: { selected: names.length, recorded: recorded.size, compared: names.filter((n) => typeof environment.get(n) === "string").length },
    candidate,
    baseline,
    baseline_started: runs.some((r) => r.config === "baseline"),
    gaps: [...gaps.values()].map((g) => ({ ...g, name: called.get(g.test) ?? withoutFile(g.test) })),
    runs: runs.map((r) => ({
      config: r.config,
      run: r.run,
      invocation_id: r.id,
      exit_code: r.code,
      signal: r.signal,
      ...(r.error !== undefined ? { error: r.error } : {}),
      records: writtenBy(ledger, r.id).length,
      // Without a process nobody said anything.
      ...(r.error === undefined && rowsOf(tests, r, ledger).missing.length ? { output_file: `vitest-${r.config}-${r.run}.log` } : {}),
    })),
  };
}

/** The status in words, the same for the console and the Markdown. It stands before any number of the lift. */
export function inWords(c: Completion): { status: string; counts: string[]; gaps: string[] } {
  // With all of it in the lift nothing is missing, and the status must not say so.
  const whole = [c.candidate, c.baseline].every((s) => s.in_lift === s.expected);
  const beside = [
    c.gaps.some((g) => g.what === "contradictory") && "there are records of another configuration than the process that wrote them",
    c.gaps.some((g) => g.what === "not_selected") && "others ran too, so this is not the series that was announced",
  ].filter(Boolean);
  const status = {
    complete: "every selected test has a verdict in every run of both configurations, and all of them are in the lift.",
    incomplete: whole
      ? `the lift is over all the selected tests, but ${beside.join(", and ")}.`
      : "the lift is not over everything that was to be measured.",
    no_result: `${c.reason}. So there is no lift, which is not a lift of zero.`,
  }[c.status];
  // Without a lift every verdict is out of it. Why a test does not compare is in the notes of the report then.
  const lift = c.status !== "no_result";
  const side = (name: Config): string => {
    const s = c[name];
    if (s.not_run === s.expected) return `${name}: not started, because no lift was possible any more`;
    const rest = [
      lift && s.verdicts > s.in_lift && `${s.verdicts - s.in_lift} of them not in the lift`,
      s.without_verdict && `${s.without_verdict} recorded without a verdict`,
      s.without_record && `${s.without_record} without a record`,
      s.contradictory && `${s.contradictory} with a record of another configuration`,
    ].filter(Boolean);
    return [`${name}: ${s.verdicts} of ${s.expected} verdicts`, ...rest].join(", ");
  };
  const runs = (g: Gap): string =>
    (["candidate", "baseline"] as const).flatMap((config) => (g[config] ? [`${config} run ${g[config].join(", ")}`] : [])).join("; ") +
    (g.says ? `; it says ${g.says.map((c) => JSON.stringify(c)).join(", ")}` : "");
  return {
    status: `${STATUS[c.status]}: ${status}`,
    counts: [
      `tests: ${c.tests.selected} selected, ${c.tests.recorded} with a record, ${c.tests.compared} compared`,
      side("candidate"),
      side("baseline"),
    ],
    gaps: c.gaps.filter((g) => lift || g.what !== "left_out").map((g) => `${GAPS[g.what]}: ${g.name} (${runs(g)})`),
  };
}

/** Vitest colours its output on Windows even when it goes to nobody's screen. */
export const withoutColours = (output: string): string => output.replace(/\x1b\[[0-9;]*m/g, "");

/**
 * What vitest's output says of tests without a record, in its own words. `own` has the error of a test by its exact file and name, or
 * else that of the innermost suite or the file around it, and says so. Vitest 2.1.9 lists the two kinds apart, "Failed Suites" and
 * "Failed Tests", with paths from the root in its RUN line. What does not fit exactly is of nobody known, and left out.
 * `unhandled` is the first error that nobody handled; it names no test.
 */
export function quoted(output: string, missing: string[], called = new Map<string, string>()): { own: string[]; unhandled?: string } {
  const lines = withoutColours(output).split(/\r?\n/);
  const root = lines.flatMap((l) => /^ *RUN +v\d\S* +(.+?)\s*$/.exec(l)?.[1] ?? [])[0];
  /** Several FAIL lines can share the error below them. A rule ends it, and what follows is of another test. */
  const after = (at: number): string | undefined => {
    const line = lines.slice(at + 1).find((l) => l.trim() && !/^\s*FAIL /.test(l))?.trim();
    return line?.startsWith("⎯") ? undefined : line?.slice(0, 200);
  };
  let kind = "";
  const failed = lines.flatMap((l, at) => {
    kind = /^\s*⎯+ (Failed Suites|Failed Tests|Unhandled) /.exec(l)?.[1] ?? kind;
    const line = /^\s*FAIL +(.+)$/.exec(l)?.[1];
    if (line === undefined) return [];
    // Vitest names a file twice, "x.eval.ts [ x.eval.ts ]", and only among the suites. Any other end in brackets is part of a name.
    const [file, ...suites] = (kind === "Failed Suites" ? line.replace(/^(.+) \[ \1 \]$/, "$1") : line).split(" > ");
    const absolute = /^([A-Za-z]:)?[\\/]/.test(file); // on another drive than the root
    if (!absolute && root === undefined) return [];
    return [{ kind, at, test: testId([absolute ? file : posix.join(root, file), ...suites].join(" > ")), suite: suites.join(" > ") }];
  });
  const own = missing.flatMap((test) => {
    const itself = failed.find((f) => f.kind === "Failed Tests" && f.test === test);
    const around = failed.filter((f) => f.kind === "Failed Suites" && test.startsWith(`${f.test} > `)).sort((a, b) => b.test.length - a.test.length)[0];
    const of = itself ?? around;
    const error = of && after(of.at);
    const whose = itself ? "" : ` (the error of ${around?.suite ? `the suite ${around.suite}` : "its file"})`;
    return error ? [`${called.get(test) ?? withoutFile(test)}${whose}: ${error}`] : [];
  });
  const unhandled = lines.findIndex((l) => /⎯ Unhandled (Error|Rejection) ⎯/.test(l));
  return { own, unhandled: unhandled < 0 ? undefined : after(unhandled) };
}

/** What is wrong with the records of one run, for the console: why some are missing, as far as vitest's output says it, and which do not count. */
export function explained(run: SeriesRun<string>, { missing, contradictory, unplanned }: ReturnType<typeof rowsOf>, called: Map<string, string>): string[] {
  const { own, unhandled } = quoted(run.output, missing, called);
  const lines = own.slice(0, 3).map((e) => `${DIM}${e}${RESET}`);
  if (own.length > 3) lines.push(`${DIM}and ${own.length - 3} more${RESET}`);
  const rest = missing.length - own.length;
  if (rest && run.error === undefined) {
    const said = unhandled ? `vitest names an error that nobody handled, and not whose it is: ${unhandled}` : "vitest's output has no error that is surely theirs";
    lines.push(`${DIM}${own.length ? `the other ${rest}` : `${rest} without a record`}: ${said}${RESET}`);
  }
  if (contradictory.length) {
    const says = [...new Set(contradictory.map((r) => JSON.stringify(r.config)))].join(", ");
    lines.push(`${RED}${contradictory.length} record(s) say the configuration ${says}, but this process ran the ${run.config}${RESET} ${DIM}— in no number here${RESET}`);
  }
  if (unplanned.length) lines.push(`${RED}${unplanned.length} test(s) that were not selected left a record${RESET} ${DIM}— in no number here${RESET}`);
  return lines;
}

/** Any other file holds unit tests, whatever their suites are called. */
const isEval = (t: ListedTest): boolean => t.file.endsWith(".eval.ts");
/** The tier of a test: that of its outermost suite (dsl/describe.ts). Undefined for a unit test, and for an eval of no known tier. */
export const tierOf = (t: ListedTest): string | undefined => (isEval(t) ? /^(skill|agent|retrieval|workflow):\S.* > /.exec(t.name)?.[1] : undefined);

/**
 * The tests that have no baseline: only the skill and the agent tier can leave the artifact out (src/tasks.ts). The name of the
 * outermost suite is all that `vitest list` says of a tier, so whatever is not known to have one is among them.
 */
export const withoutBaseline = (tests: ListedTest[]): ListedTest[] => tests.filter((t) => !["skill", "agent"].includes(tierOf(t) ?? ""));

/** How many of these tests are of which tier, and where they are, a line for each. */
export function perTier(tests: ListedTest[]): string[] {
  const tiers = new Map<string, ListedTest[]>();
  for (const t of tests) {
    const tier = !isEval(t) ? "not an eval" : (tierOf(t) ?? "no known tier");
    tiers.set(tier, [...(tiers.get(tier) ?? []), t]);
  }
  return [...tiers].map(([tier, of]) => {
    const files = [...new Set(of.map((t) => t.file.split(/[\\/]/).at(-1)))];
    const more = files.length > 3 ? ` and ${files.length - 3} more` : "";
    return `    ${tier.padEnd(13)} ${String(of.length).padStart(4)}  ${files.slice(0, 3).join(", ")}${more}`;
  });
}

/** Two tests of one full name leave records that nobody can tell apart. The refusal in words, or undefined. */
export function noNameOfTheirOwn(tests: ListedTest[]): string | undefined {
  const shared = sharedNames(tests);
  if (!shared.length) return undefined;
  return [
    `  ${RED}Nothing was started: ${shared.length} full name(s) stand for more than one test.${RESET}`,
    ...shared.map((name) => `    ${name}`),
    "  A record says which test it is of by this name alone, so nobody could see that one of them left none.",
    "  Give each test a name of its own, or leave them out with -t.",
  ].join("\n");
}
