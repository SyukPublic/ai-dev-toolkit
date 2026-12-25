/**
 * Version-over-version comparison: which cases flipped between two runs.
 *
 *   pnpm eval:compare              # last two runs
 *   pnpm eval:compare --list       # list recorded runs
 *   pnpm eval:compare <a> <b>      # two specific run ids
 *
 * Reads results/records.jsonl, NOT results/history.jsonl. history stores the VITEST STATE, where an
 * indicative activation miss is deliberately a `pass` — so the old version of this tool was
 * structurally blind to every activation positive. Measured divergence at the time: `mermaid-diagram`
 * 1/4 in records against 4/4 in history, `typescript-expert` 3/11 against 6/6. records carries the
 * real outcome plus `model`, `config` and per-practice verdicts.
 *
 * A run is the rows of one `run_id` (src/run-id.ts). **Older rows keep the ids they were written with**:
 * first one per worker, so one `pnpm eval` shows up as several small runs, then one per second, which
 * parallel processes shared. A case with several rows in one run has no outcome here: no row of them is
 * "the" result, so it is listed and compared with nothing.
 *
 * history.jsonl is read for the one thing records cannot say, why a case has no score. See
 * records/unscored.ts for what counts as proof of that.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DIM, GREEN, RED, RESET, YELLOW } from "./ansi.js";
import { RESULTS_DIR } from "./artifacts/paths.js";
import { isUnscored, ledgerRows, loadRecords, relation, skillEnvironment, skillRefsUsed, testId, type EvalRecord } from "./records/stats.js";
import { unscored, type HistoryRow } from "./records/unscored.js";

/**
 * A case counts as STABLE at a model when its pooled lifetime rate sits at one of the extremes. Only
 * then does a single flip mean something.
 *
 * This is the rule the old tool lacked, and without it a records-backed compare is worse than the
 * history-backed one it replaces: activation positives for broad subjects genuinely sit at 11–32% on
 * haiku (`security` 12/37, `run-plan` 5/27, `onion-architecture` 2/18), so they flip almost every run.
 * Reporting those as regressions would bury the real ones. Same reasoning, and the same "judge the
 * LIFETIME, not the series" discipline, as the activation floor in repeat.ts.
 */
const STABLE_HI = 0.9;
const STABLE_LO = 0.1;
/** Below this many lifetime rows the extremes are not trustworthy either — 3/3 is not 100%. */
const MIN_LIFETIME = 5;

export type FlipVerdict = "regressed" | "improved" | "variance";

/**
 * Classify a flip. A flip matters when the LATER run departs from the case's own norm — not merely
 * when the lifetime rate is extreme.
 *
 * Getting this wrong was caught while testing against the real ledger: a case whose lifetime at haiku
 * is 0/5 flipped pass→fail and was reported as a REGRESSION, when failing is precisely what it always
 * does there — the anomaly was the other run passing. Symmetrically, a case at 11/12 that passed in the
 * later run is not an "improvement"; the earlier run was the outlier. Only two of the four combinations
 * are news.
 */
export function classifyFlip(
  passedInB: boolean,
  lt: { passed: number; total: number; rate: number },
  /**
   * B's session ended in a genuine failure (`error_subtype: "error"` — an API error, a crash) rather
   * than by producing a bad answer. Such a row is not a regression at any lifetime rate: measured, an
   * `API Error: 529 Overloaded` cost a whole run of five and its rows carry `outputTokens: 0` with an
   * empty `practices`, which reads as a failing case. A turn-cap end is NOT this — it is the normal,
   * passing ending for a negative activation case, so callers must not pass `error_max_turns` here.
   */
  bFailedToRun = false,
): FlipVerdict {
  if (lt.total < MIN_LIFETIME) return "variance"; // 3/3 is not 100%
  if (bFailedToRun) return "variance";
  if (lt.rate >= STABLE_HI && !passedInB) return "regressed";
  if (lt.rate <= STABLE_LO && passedInB) return "improved";
  return "variance";
}

interface Run {
  /** Every row of the run. */
  rows: EvalRecord[];
  /** Usually one; a run id shared on purpose can cover several revisions. */
  shas: Set<string>;
  dirty: boolean;
  models: Set<string>;
  /** Reasoning-effort levels behind the run; "default" is a row taken before EVAL_EFFORT existed. */
  efforts: Set<string>;
  configs: Set<string>;
  /** Skill-payload settings behind the run: "refs" / "skill-only" / "unknown". See skillRefsUsed. */
  skillRefs: Set<string>;
  /** Revisions of the plugins under test; empty on rows predating `plugins_digest`. */
  plugins: Set<string>;
  /** case → what its session was given to choose skills from. See skillEnvironment. */
  environments: Map<string, string>;
  /** Only cases with exactly one row, and a scored one. */
  outcomes: Map<string, boolean>;
  labels: Map<string, string>;
  /** Cases with more than one row: nothing says which of them is the result. */
  repeated: Map<string, EvalRecord[]>;
  /** Cases whose session failed to RUN (not a bad answer). Absent on rows predating the field. */
  failedToRun: Set<string>;
}

/** A contrast case leaves two rows under one test name, told apart by the end of the label (dsl/case.ts). */
export const caseOf = (r: EvalRecord): string => testId(r.nodeid) + (/ \[(?:treatment|control)\]$/.exec(r.label)?.[0] ?? "");

export function loadRuns(records: EvalRecord[]): Map<string, Run> {
  const runs = new Map<string, Run>();
  for (const r of records) {
    const run =
      runs.get(r.run_id) ??
      ({
        rows: [],
        shas: new Set<string>(),
        dirty: false,
        models: new Set<string>(),
        efforts: new Set<string>(),
        configs: new Set<string>(),
        skillRefs: new Set<string>(),
        plugins: new Set<string>(),
        environments: new Map<string, string>(),
        outcomes: new Map<string, boolean>(),
        labels: new Map<string, string>(),
        repeated: new Map<string, EvalRecord[]>(),
        failedToRun: new Set<string>(),
      } satisfies Run);
    run.rows.push(r);
    run.shas.add(r.git_sha);
    run.dirty ||= Boolean(r.dirty);
    if (r.model) run.models.add(r.model);
    run.efforts.add(r.effort ?? "default");
    if (r.config) run.configs.add(r.config);
    for (const s of skillRefsUsed([r])) run.skillRefs.add(s);
    if (r.plugins_digest) run.plugins.add(r.plugins_digest);
    runs.set(r.run_id, run);
  }
  for (const run of runs.values()) {
    const cases = new Map<string, EvalRecord[]>();
    for (const r of run.rows) cases.set(caseOf(r), [...(cases.get(caseOf(r)) ?? []), r]);
    for (const [id, rows] of cases) {
      const [r] = rows;
      run.labels.set(id, r.label);
      if (rows.length > 1) {
        run.repeated.set(id, rows);
        continue;
      }
      // A run that measured nothing has no environment, so there is none to warn about.
      if (r.measurement_error === undefined) run.environments.set(id, skillEnvironment(r));
      // A row without a verdict has no outcome to compare. Left out here, it shows up below among the
      // cases that were run and not scored.
      if (!isUnscored(r)) run.outcomes.set(id, r.outcome);
      // "error", not "error_max_turns": a turn-cap end is the normal, passing ending for a negative
      // activation case, while "error" means the session never got to produce an answer.
      if (r.error_subtype === "error") run.failedToRun.add(id);
    }
  }
  return runs;
}

/**
 * What is normal for the case of ONE ROW: the pooled pass rate of the rows of that case that were run the way this one
 * was, itself included. All of it is asked of the row and nothing of its run, which can hold several models: activation
 * cases have their own. Pooling across models compares nothing, and neither does pooling two effort levels, or a session
 * that had the artifact or the skills with one that had not. A model, a configuration or an effort that a row does not
 * name is matched by rows that do not name it either, and never taken for one of the values. Rows with another list
 * count when both lists are confirmed complete: this tool compares versions, and against the runs of the very same list a
 * description that got worse would have no norm to fall from. A row whose environment is not known has no history:
 * nothing shows which rows are like it.
 */
export function lifetime(records: EvalRecord[], of: EvalRecord) {
  const [id, environment] = [caseOf(of), skillEnvironment(of)];
  const rows = records.filter(
    (r) =>
      caseOf(r) === id &&
      r.model === of.model &&
      r.config === of.config &&
      r.effort === of.effort &&
      relation(skillEnvironment(r), environment) !== "different" &&
      !isUnscored(r),
  );
  const passed = rows.filter((r) => r.outcome).length;
  return { passed, total: rows.length, rate: rows.length ? passed / rows.length : 0 };
}

const shortNode = (nodeid: string, label: string) => {
  const file = nodeid.split(" > ")[0].split(/[\\/]/).pop() ?? "?";
  return `${file} > ${label}`;
};

const shaOf = (r: Run) => [...r.shas].join(",") + (r.dirty ? "-dirty" : "");

/** What is to be said of the cases of one run that have no single score. Nothing when each has one. */
export function reportUnscored(id: string, rows: EvalRecord[], repeated: Run["repeated"], history: HistoryRow[]): string[] {
  const out: string[] = [];
  const list = (head: string, why: string, nodeids: string[], mark: string, color = YELLOW) => {
    if (!nodeids.length) return;
    out.push(`\n${color}${head} in ${id}: ${nodeids.length}${RESET}`);
    if (why) out.push(`${DIM}  ${why}${RESET}`);
    out.push(...nodeids.map((n) => `   ${mark} ${n}`));
  };
  const u = unscored(rows, history);
  list("failed without a record", "not known at which step; see the output of that run.", u.failed, "!");
  list("not scored", "the judge gave no verdict (judge_error), or the run could not be measured (measurement_error).", u.judge, "?");
  for (const [why, nodeids] of Object.entries(u.unclear)) list("no record, reason not proven", `${why}.`, nodeids, "?");
  const counts = [...repeated].map(([node, rs]) => {
    const scored = rs.filter((r) => !isUnscored(r));
    const lost = rs.length - scored.length;
    return `${node}  ${DIM}${scored.filter((r) => r.outcome).length}/${scored.length} passed${lost ? `, ${lost} not scored` : ""}${RESET}`;
  });
  list("several records of one case", "none of them is the result of the run, so they are compared with nothing.", counts, "?");
  list("skipped on purpose", "", u.skipped, "-", DIM);
  const processes = new Set(rows.flatMap((r) => r.invocation_id ?? [])).size;
  if (processes > 1) u.unknown.unshift(`${processes} vitest processes wrote records under this run id (EVAL_RUN_ID)`);
  if (u.unknown.length) out.push(`\n${DIM}about ${id}:${RESET}`, ...u.unknown.map((w) => `${DIM}   ${w}${RESET}`));
  return out;
}

/**
 * The history first. A process writes it when it is over, after all its records, so the records of every run in it are
 * on disk by then. Read the other way round, a case recorded between the two reads looks like one without a record.
 */
function loadLedgers(): { history: HistoryRow[]; records: EvalRecord[] } {
  const history = loadHistory();
  return { history, records: loadRecords() };
}

function loadHistory(): HistoryRow[] {
  const file = join(RESULTS_DIR, "history.jsonl");
  if (!existsSync(file)) return [];
  return ledgerRows(readFileSync(file, "utf8"));
}

export function main(args = process.argv.slice(2)): void {
  const { history, records } = loadLedgers();
  const runs = loadRuns(records);
  if (runs.size === 0) {
    console.log("No runs recorded yet. Run `pnpm eval` first.");
    return;
  }

  if (args.includes("--list")) {
    for (const [id, r] of runs) {
      const passed = [...r.outcomes.values()].filter(Boolean).length;
      const models = [...r.models].join(",") || "unknown";
      console.log(
        `${id}  sha ${shaOf(r).padEnd(16)} ` +
          `${String(passed).padStart(3)}/${String(r.outcomes.size).padEnd(3)} passed  ${models}` +
          (r.repeated.size ? `  ${r.repeated.size} case(s) with several records` : ""),
      );
    }
    return;
  }

  const ids = args.length === 2 ? args : [...runs.keys()].slice(-2);
  if (ids.length < 2) return console.log("Need at least two runs to compare.");
  const missing = ids.filter((id) => !runs.has(id));
  if (missing.length) {
    console.log(`No records under run id(s): ${missing.join(", ")}  (try --list)`);
    // A run in which no case left a record is only in the history.
    for (const id of missing) {
      const seen = history.filter((h) => h.run_id === id);
      if (seen.length) reportUnscored(id, [], new Map(), seen).forEach((l) => console.log(l));
    }
    return;
  }
  const [a, b] = ids.map((id) => runs.get(id)!);

  console.log(`A ${ids[0]}  sha ${shaOf(a)}  ${[...a.models].join(",")}`);
  console.log(`B ${ids[1]}  sha ${shaOf(b)}  ${[...b.models].join(",")}`);
  const samePlugins = [...a.plugins].join(",") === [...b.plugins].join(",");
  if (!samePlugins) {
    console.log(`${DIM}plugins under test: ${[...a.plugins].join(",") || "not recorded"} vs ${[...b.plugins].join(",") || "not recorded"}${RESET}`);
  }
  if ([...a.shas].join(",") === [...b.shas].join(",") && samePlugins) {
    console.log(`${DIM}note: same git sha — differences are run-to-run noise, not a version change.${RESET}`);
  }
  // A model switch restarts every pooled statistic, so a cross-model diff measures the model rather
  // than the change. Same trap the activation floor and summary already guard against.
  const sameModel = [...a.models].join(",") === [...b.models].join(",");
  if (!sameModel) {
    console.log(
      `${YELLOW}warning: different models (${[...a.models].join(",") || "?"} vs ` +
        `${[...b.models].join(",") || "?"}) — this diff measures the model, not the change.${RESET}`,
    );
  }
  // Reasoning effort is the same trap wearing different clothes, and it is worse in one way: nothing
  // else in the output hints at it, and the two series can share a model AND a sha while measuring
  // different amounts of thinking. "default" is a row taken before EVAL_EFFORT existed.
  const sameEffort = [...a.efforts].sort().join(",") === [...b.efforts].sort().join(",");
  if (!sameEffort) {
    console.log(
      `${YELLOW}warning: different reasoning effort (${[...a.efforts].sort().join(",")} vs ` +
        `${[...b.efforts].sort().join(",")}) — this diff measures the effort level, not the change.${RESET}`,
    );
  }
  // The same trap as the model switch, one level down and much easier to miss: for the 5 skills that
  // ship a references/ directory, "SKILL.md" and "SKILL.md + references" are different measurements
  // (fastify injects 177,440 chars against SKILL.md's 4,574), and nothing else in the output would
  // reveal that the two runs were not asking the same question. "unknown" is a pre-field row, so a
  // mixed set including it is only suspect for those 5 suites.
  const refs = new Set([...a.skillRefs, ...b.skillRefs]);
  if (refs.size > 1) {
    console.log(
      `${YELLOW}warning: mixed skill payloads (${[...refs].join(", ")}) — for the skills that ship ` +
        `references/, this diff measures what was injected, not the change.${RESET}`,
    );
  }
  const shared = [...b.environments].filter(([id]) => a.environments.has(id));
  const relations = shared.map(([id, env]) => relation(a.environments.get(id)!, env));
  const otherList = relations.filter((r) => r === "other-list").length;
  if (otherList) {
    console.log(
      `${DIM}note: ${otherList} case(s) saw another list of skills, both complete: names or descriptions ` +
        `changed between the runs.${RESET}`,
    );
  }
  const moved = shared.filter((_, i) => relations[i] === "different");
  if (moved.length) {
    const kinds = [...new Set(moved.map(([id, env]) => `${a.environments.get(id)} vs ${env}`))].sort();
    console.log(
      `${YELLOW}warning: ${moved.length} case(s) were given other skills, or a skill list that differs or is not ` +
        `confirmed (${kinds.join("; ")}) — for them this diff may measure that, not the change.${RESET}`,
    );
  }
  const configs = new Set([...a.configs, ...b.configs]);
  if (configs.size > 1) {
    console.log(`${YELLOW}warning: mixed configs (${[...configs].join(", ")}) — candidate and baseline are not comparable.${RESET}`);
  }

  const gained: string[] = [];
  const lost: string[] = [];
  const unstable: string[] = [];

  for (const node of [...a.outcomes.keys()].sort()) {
    if (!b.outcomes.has(node)) continue;
    const oa = a.outcomes.get(node)!;
    const ob = b.outcomes.get(node)!;
    if (oa === ob) continue;

    const label = b.labels.get(node) ?? a.labels.get(node) ?? node;
    // The norm is that of B's row, since B is the run being judged; an outcome means there is exactly one. When the
    // two runs used different models the comparison is suspect anyway and the warning above says so.
    const lt = lifetime(records, b.rows.find((r) => caseOf(r) === node)!);
    const pct = lt.total ? `${lt.passed}/${lt.total} ${Math.round(lt.rate * 100)}%` : "unknown, no comparable rows";
    const bFailedToRun = b.failedToRun.has(node);
    const why = bFailedToRun ? `${DIM} [session errored, not a bad answer]${RESET}` : "";
    const line = `${shortNode(node, label)}  ${DIM}lifetime ${pct}${RESET}${why}`;

    const verdict = classifyFlip(ob, lt, bFailedToRun);
    if (verdict === "regressed") lost.push(`- ${line}`);
    else if (verdict === "improved") gained.push(`+ ${line}`);
    else unstable.push(`${ob ? "+" : "-"} ${line}`);
  }

  console.log(`\n${GREEN}improved (fail→pass): ${gained.length}${RESET}`);
  gained.forEach((n) => console.log(`   ${n}`));
  console.log(`${RED}regressed (pass→fail): ${lost.length}${RESET}`);
  lost.forEach((n) => console.log(`   ${n}`));

  if (unstable.length) {
    // Deliberately NOT counted as improvements or regressions: these cases flip on their own.
    console.log(
      `\n${DIM}within known variance: ${unstable.length} — flipped, but not away from the norm:` +
        ` either the lifetime rate at this\n  model sits between ${Math.round(STABLE_LO * 100)}% and` +
        ` ${Math.round(STABLE_HI * 100)}%, or the OTHER run was the outlier and this one matches\n` +
        `  its usual behaviour. Fewer than ${MIN_LIFETIME} lifetime rows lands here too. Use` +
        ` \`pnpm eval:repeat <pattern> -n 5\`\n  to say anything about these.${RESET}`,
    );
    unstable.forEach((n) => console.log(`   ${DIM}${n}${RESET}`));
  }
  if (!gained.length && !lost.length && !unstable.length) console.log("\n(no flips between these runs)");

  for (const [id, run] of [[ids[0], a], [ids[1], b]] as const) {
    reportUnscored(id, run.rows, run.repeated, history.filter((h) => h.run_id === id)).forEach((l) => console.log(l));
  }
}

// Run ONLY when invoked as a script. Without this guard, importing `classifyFlip` from a test would
// execute main() as an import side effect — the same footgun as `scripts/tag-releases.mjs`, which once
// created and pushed four real release tags because an ESM import ran its top-level code.
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
