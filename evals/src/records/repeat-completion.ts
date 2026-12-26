/**
 * What a series of eval:repeat amounts to, in three answers that are kept apart:
 *
 *   completion        whether it measured what it announced: every selected test, in every run
 *     complete          each of them has the verdicts it needs in each run, and these are in the printed rates. A single attempt of
 *                       `--retry` may have none
 *     incomplete        there are rates, but something is missing from them, a test took part that nobody had selected, or a
 *                       record contradicts the process that wrote it
 *     no_result         no test has a rate
 *   activation floor  whether a skill that is to be used has NEVER engaged, over the recorded lifetime of its case
 *   the rates         PASS and FAIL. They decide neither of the two, nor the exit code
 *
 * Which rows count and what is missing is decided by the rules of eval:benchmark, `rowsOf` and `tally` in completion.ts.
 */

import type { ListedTest } from "../run-vitest.js";
import { STATUS, countedRows, fullName, namesakes, rowsOf, tally, type Missing, type SeriesRun } from "./completion.js";
import {
  activationFloorBreaches,
  aggregate,
  floorCases,
  isConfirmed,
  isUnscored,
  testId,
  writtenBy,
  type ActivationAggregate,
  type EvalRecord,
  type NodeAggregate,
} from "./stats.js";

const GAPS: Record<Missing, string> = {
  no_record: "no record",
  no_verdict: "a record without a verdict",
  left_out: "a verdict in another skill environment, so not in the rate",
  contradictory: "a record of another configuration than the process that wrote it, so in no rate",
  not_selected: "not in the list this series began with, so in no rate",
};
export interface RepeatGap {
  what: Missing;
  test: string;
  /** Its name without the file, or with so much of the path as tells it from a namesake in another file. */
  name: string;
  /** The runs it concerns. */
  runs: number[];
  /** What the `contradictory` records say. */
  says?: string[];
}

export interface RepeatCompletion {
  status: "complete" | "incomplete" | "no_result";
  /** Why there is no rate; on `no_result` only. */
  reason?: string;
  /** Selected by `vitest list`, with a record in any run, and with a rate. */
  tests: { selected: number; recorded: number; rated: number };
  /** Tests × runs. `expected` is the sum of the last three and `verdicts`; `in_rate` is a part of `verdicts`. */
  results: { expected: number; verdicts: number; in_rate: number; without_verdict: number; without_record: number; contradictory: number };
  gaps: RepeatGap[];
  runs: {
    run: number;
    invocation_id: string;
    exit_code: number | null;
    signal: string | null;
    /** Why there was no process at all. */
    error?: string;
    records: number;
    /** Everything vitest said, without its colours. For a run in which a selected test left no record. */
    output_file?: string;
  }[];
}

export interface FloorCase {
  test: string;
  name: string;
  skill: string;
  /** `met`: it engaged at least once. `not_judged` is neither of the two, and `why` says what is in the way. */
  verdict: "breached" | "met" | "not_judged";
  why?: string;
  /**
   * Over the lifetime of the case at the model of the floor, with the list of skills it had in this series: how often it engaged, in how
   * many measurements. They are what is known, also where the verdict is `not_judged`. 0 of 0 if no record of that model in this series
   * says whether the skill engaged, because then there is no list to go by.
   */
  engaged: number;
  measured: number;
  environment: string;
}

export interface ActivationFloor {
  /** `met` only if every case is, and every selected test left a record: without one nobody knows whether it has a floor. */
  status: "breached" | "met" | "not_judged" | "not_applicable";
  /** So many measurements without one engagement are a breach. */
  threshold: number;
  model: string;
  cases: FloorCase[];
  /** Selected tests of which no record of this series counts. */
  unknown: string[];
}

/** Everything vitest said in a run. By the id of that process, which no other has, so no series overwrites that of another. */
const outputFile = (id: string): string => `outputs/${id}/vitest.log`;

/** A test can leave several rows with labels of their own, `contrast` in dsl/case.ts, and then needs a verdict for each. */
const eachLabel = (rows: EvalRecord[]): boolean => {
  const judged = new Set(rows.filter((r) => !isUnscored(r)).map((r) => r.label));
  return rows.every((r) => judged.has(r.label));
};

const namesOf = (tests: string[]) => {
  const called = namesakes(tests);
  return (test: string): string => called.get(test) ?? test.split(" > ").slice(1).join(" > ");
};

/** `rates` is `aggregate` over `countedRows`. */
export function repeatCompletion(
  tests: ListedTest[],
  times: number,
  runs: SeriesRun<string>[],
  ledger: EvalRecord[],
  rates: Record<string, NodeAggregate>,
): RepeatCompletion {
  const environment = new Map(Object.entries(rates).map(([id, r]) => [testId(id), r.environment]));
  const { n, recorded, missing } = tally(tests, times, runs, ledger, environment, eachLabel);
  const nameOf = namesOf([...tests.map(fullName), ...missing.map((m) => m.test)]);
  const gaps = new Map<string, RepeatGap>();
  for (const { what, test, run, says } of missing) {
    const key = JSON.stringify([what, test, says]);
    if (!gaps.has(key)) gaps.set(key, { what, test, name: nameOf(test), runs: [], ...(says ? { says } : {}) });
    gaps.get(key)!.runs.push(run.run);
  }
  const rated = Object.values(rates).filter((r) => r.pass.total > 0).length;
  const status = rated === 0 ? "no_result" : gaps.size || n.not_run ? "incomplete" : "complete";
  const reason = n.verdicts
    ? "there are verdicts, but none in a skill environment that gives a rate"
    : recorded.size
      ? "no record that counts has a verdict"
      : "no selected test left a record";
  return {
    status,
    ...(status === "no_result" ? { reason } : {}),
    tests: { selected: tests.length, recorded: recorded.size, rated },
    results: {
      expected: n.expected,
      verdicts: n.verdicts,
      in_rate: n.counted,
      without_verdict: n.without_verdict,
      without_record: n.without_record,
      contradictory: n.contradictory,
    },
    gaps: [...gaps.values()],
    runs: runs.map((r) => ({
      run: r.run,
      invocation_id: r.id,
      exit_code: r.code,
      signal: r.signal,
      ...(r.error !== undefined ? { error: r.error } : {}),
      records: writtenBy(ledger, r.id).length,
      // Without a process nobody said anything.
      ...(r.error === undefined && rowsOf(tests, r, ledger).missing.length ? { output_file: outputFile(r.id) } : {}),
    })),
  };
}

/**
 * The activation floor of the cases in this series. Their lifetime is the ledger, with one difference: of the rows that this series
 * wrote itself, only those that count. A row that was refused here must not come back as history.
 *
 * It is a statement on one model. A case for which this series has no usable result of that model is not judged, however long its history, and
 * whatever another model did. So a breach and `no_result` exclude each other. A record that names no model is of none, in the history and in
 * this series.
 */
export function activationFloor(
  tests: ListedTest[],
  runs: SeriesRun<string>[],
  ledger: EvalRecord[],
  rates: Record<string, NodeAggregate>,
  threshold: number,
  model: string,
): ActivationFloor {
  const counted = countedRows(tests, runs, ledger);
  const own = new Set(writtenBy(ledger, ...runs.map((r) => r.id)));
  // No word stands in for a missing name: "unknown" may be the name that was asked for.
  const ofModel = (r: EvalRecord) => Boolean(r.model) && r.model === model;
  const lifetime = [...ledger.filter((r) => !own.has(r)), ...counted].filter(ofModel);
  const here = counted.filter(ofModel);
  const breached = new Set(activationFloorBreaches(here, lifetime, threshold).map((a) => a.nodeid));
  const ratedIn = (some: Record<string, NodeAggregate>) => new Set(Object.values(some).filter((r) => r.pass.total > 0).map((r) => testId(r.nodeid)));
  const [rated, ratedHere] = [ratedIn(rates), ratedIn(aggregate(here))];

  const judge = (a: ActivationAggregate): Pick<FloorCase, "verdict" | "why"> => {
    if (!rated.has(a.nodeid) || !ratedHere.has(a.nodeid)) return { verdict: "not_judged", why: `this series has no usable result of ${model} for it` };
    if (breached.has(a.nodeid)) return { verdict: "breached" };
    if (a.engaged.total === 0) return { verdict: "not_judged", why: "no run says whether the skill engaged" };
    if (!isConfirmed(a.environment)) return { verdict: "not_judged", why: "the list of skills of its sessions is not confirmed as complete" };
    if (a.engaged.passed > 0) return { verdict: "met" };
    return { verdict: "not_judged", why: `never engaged, but ${a.engaged.total} measurement(s) are fewer than ${threshold}` };
  };
  const nameOf = namesOf(tests.map(fullName));
  const atModel = floorCases(here, lifetime);
  // Known from another model only. They have a floor, so they are named, and nothing that the other model did is said of them.
  const elsewhere = floorCases(counted, []).filter((a) => atModel.every((b) => b.nodeid !== a.nodeid));
  const cases = [...atModel, ...elsewhere.map((a) => ({ ...a, engaged: { passed: 0, total: 0, rate: 0 } }))].map((a): FloorCase => ({
    test: a.nodeid,
    name: nameOf(a.nodeid),
    skill: a.skill,
    ...judge(a),
    engaged: a.engaged.passed,
    measured: a.engaged.total,
    environment: a.environment,
  }));
  const seen = new Set(counted.map((r) => testId(r.nodeid)));
  const unknown = tests.map(fullName).filter((t) => !seen.has(t));
  const any = (verdict: FloorCase["verdict"]) => cases.some((c) => c.verdict === verdict);
  const status = any("breached") ? "breached" : any("not_judged") || unknown.length ? "not_judged" : cases.length ? "met" : "not_applicable";
  return { status, threshold, model, cases, unknown };
}

/** 1 is also the end of a command that started nothing or could not save the series. */
export const exitCode = (completion: RepeatCompletion, floor: ActivationFloor): number =>
  completion.status === "no_result" ? 1 : floor.status === "breached" ? 3 : completion.status === "incomplete" ? 2 : 0;

/** The status in words, which stands before any rate. `absent`: a line for each test that left no record in the whole series, `gaps`: the others. */
export function repeatInWords(c: RepeatCompletion): { status: string; counts: string[]; absent: string[]; gaps: string[] } {
  const r = c.results;
  // With all of it in the rates nothing is missing, and the status must not say so.
  const beside = [
    c.gaps.some((g) => g.what === "contradictory") && "there are records of another configuration than the process that wrote them",
    c.gaps.some((g) => g.what === "not_selected") && "others ran too, so this is not the series that was announced",
  ].filter(Boolean);
  const status = {
    complete: "every selected test has a verdict in every run, and all of them are in the rates.",
    incomplete: r.in_rate === r.expected ? `the rates are over all the selected tests, but ${beside.join(", and ")}.` : "the rates are not over everything that was to be measured.",
    no_result: `${c.reason}. So there is no rate, which is not a rate of zero.`,
  }[c.status];
  const rest = [
    r.verdicts > r.in_rate && `${r.verdicts - r.in_rate} of them not in a rate`,
    r.without_verdict && `${r.without_verdict} recorded without a verdict`,
    r.without_record && `${r.without_record} without a record`,
    r.contradictory && `${r.contradictory} with a record of another configuration`,
  ].filter(Boolean);
  const isAbsent = (g: RepeatGap) => g.what === "no_record" && g.runs.length === c.runs.length;
  const line = (g: RepeatGap) => `${GAPS[g.what]}: ${g.name} (run ${g.runs.join(", ")}${g.says ? `; it says ${g.says.map((s) => JSON.stringify(s)).join(", ")}` : ""})`;
  return {
    status: `${STATUS[c.status]}: ${status}`,
    counts: [
      `tests: ${c.tests.selected} selected, ${c.tests.recorded} with a record, ${c.tests.rated} with a rate`,
      [`results: ${r.verdicts} of ${r.expected} verdicts`, ...rest].join(", "),
    ],
    absent: c.gaps.filter(isAbsent).map(line),
    gaps: c.gaps.filter((g) => !isAbsent(g)).map(line),
  };
}
