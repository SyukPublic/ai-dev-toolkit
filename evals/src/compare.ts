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
import { countsFor, flagOf, hadReferences, payloadMatch } from "./records/payload.js";
import { isUnscored, ledgerRows, loadRecords, relation, skillEnvironment, skillsMatch, skillsPart, testId, type EvalRecord } from "./records/stats.js";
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
/**
 * A nonempty sample includes B itself, so the 10% limit requires at least ten rows. The same minimum separates the two
 * groups of unflagged flips. Keep it explicit because rounding up `1 / (1 - STABLE_HI)` gives 11. An empty sample has
 * a stored rate of 0, which without a minimum would make any PASS an improvement.
 */
const MIN_LIFETIME = 10;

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
   * B's session ended in a genuine failure (`error_subtype: "error"` — an API error, a crash; on a row from before
   * 2026-12-26, since then such a row has a `measurement_error` and no outcome to compare) rather
   * than by producing a bad answer. Such a row is not a regression at any lifetime rate: measured, an
   * `API Error: 529 Overloaded` cost a whole run of five and its rows carry `outputTokens: 0` with an
   * empty `practices`, which reads as a failing case. A turn-cap end is NOT this — it is the normal,
   * passing ending for a negative activation case, so callers must not pass `error_max_turns` here.
   */
  bFailedToRun = false,
): FlipVerdict {
  if (lt.total < MIN_LIFETIME) return "variance"; // printed as "not enough history"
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
  /** Revisions of the plugins under test; empty on rows predating `plugins_digest`. */
  plugins: Set<string>;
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
        plugins: new Set<string>(),
        outcomes: new Map<string, boolean>(),
        labels: new Map<string, string>(),
        repeated: new Map<string, EvalRecord[]>(),
        failedToRun: new Set<string>(),
      } satisfies Run);
    run.rows.push(r);
    run.shas.add(r.git_sha);
    run.dirty ||= Boolean(r.dirty);
    if (r.model) run.models.add(r.model);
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
 *
 * In the skill tier the norm is of one payload as well, SKILL.md alone or with the references (`countsFor`). A row that does
 * not prove which one it had is in no norm but its own. `of` has to be one of `records`, the same object, for that.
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
      countsFor(r, of) &&
      !isUnscored(r),
  );
  const passed = rows.filter((r) => r.outcome).length;
  return { passed, total: rows.length, rate: rows.length ? passed / rows.length : 0 };
}

const shortNode = (nodeid: string, label: string) => {
  const file = nodeid.split(" > ")[0].split(/[\\/]/).pop() ?? "?";
  return `${file} > ${label}`;
};

/**
 * What the output calls each of these cases (id → label): file and label, as everywhere. Where two would have one name, as
 * much of the id as tells them apart: the suite and the test, then one folder after the other. The whole id is the last
 * resort, and unique.
 */
function namesOf(cases: Map<string, string>): Map<string, string> {
  const left = [...cases].map(([id, label]) => {
    const folders = [...id.split(" > ")[0].matchAll(/[\\/]/g)].map((m) => id.slice(m.index + 1)).reverse();
    return { id, names: [shortNode(id, label), ...folders, id] };
  });
  for (;;) {
    const uses = new Map<string, number>();
    for (const { names } of left) uses.set(names[0], (uses.get(names[0]) ?? 0) + 1);
    const clashing = left.filter(({ names }) => uses.get(names[0])! > 1 && names.length > 1);
    if (!clashing.length) return new Map(left.map(({ id, names }) => [id, names[0]]));
    clashing.forEach(({ names }) => names.shift());
  }
}

/** A bare word such as `opus`. Which model it stood for was up to the CLI of that day, and the row does not say. */
const ALIAS = /^[a-z]+(\[\w+\])?$/i;

/**
 * The models a row names: those that answered, where the run left evidence of it, else the one asked for. An empty name stays
 * in the list: evidence that is blank or has a gap is not made whole by what was asked for, nor by the rest of the list.
 */
const modelsOf = (r: EvalRecord): string[] => [...new Set((r.model_used ?? r.model ?? "").split(",").map((m) => m.trim()))].sort();

/**
 * Do two results come from the same model? `unknown` is an answer of its own: a row that names no model, an alias or
 * several models proves neither. Without `model_used` the full ID that was asked for is taken for the model, as older rows
 * have nothing else. The API may add a date to a name: the name without one is the same model, another date is not.
 */
export function modelMatch(a: EvalRecord, b: EvalRecord): "same" | "different" | "unknown" {
  const [x, y] = [a, b].map((r) => {
    const names = modelsOf(r);
    return names.length === 1 && !ALIAS.test(names[0]) ? names[0] : undefined; // "" is no name either
  });
  if (!x || !y) return "unknown";
  const undated = (name: string) => name.replace(/-\d{8}$/, "");
  return x === y || undated(x) === y || x === undated(y) ? "same" : "different";
}

/** A condition of a run that is not under test, and what is said where two results do not share it. */
interface Condition<Kind extends string = "different" | "unknown"> {
  match(a: EvalRecord, b: EvalRecord): "same" | Kind;
  shown(r: EvalRecord): string;
  /** How a warning begins, how it ends, and the mark at a flip. Printed in this order. */
  said: Record<Kind, readonly [head: string, tail: string, mark: string]>;
}

const MODEL: Condition = {
  match: modelMatch,
  shown: (r) => modelsOf(r).map((m) => (ALIAS.test(m) ? `alias ${m}` : m || "not recorded")).join(" + "),
  said: {
    different: ["different models for", "Model differences may affect these results; the effect of the evaluated change cannot be isolated.", "different models"],
    unknown: ["model identity could not be established for", "Model comparability is unconfirmed.", "model unconfirmed"],
  },
};

const PAYLOAD: Condition = {
  match: payloadMatch,
  // Only for rows of the skill tier whose skill had references, or may have had: any other row matches.
  shown: (r) => {
    const flag = flagOf(r);
    if (flag === undefined) return "not recorded";
    const known = hadReferences(r) !== undefined;
    return flag ? (known ? "with references" : "with references, if any") : known ? "SKILL.md alone" : "SKILL.md alone, references unknown";
  },
  said: {
    different: ["different skill payloads for", "What was injected may affect these results; the effect of the evaluated change cannot be isolated.", "different payloads"],
    unknown: ["the skill payload could not be established for", "Payload comparability is unconfirmed.", "payload unconfirmed"],
  },
};

/**
 * What a row says of its effort: the level that was asked for, and the one the CLI reported. A request is no proof of the level
 * (the SDK lowers one it does not support), and a row that asked for none does not even name one.
 */
const EFFORT: Condition<"different" | "requested" | "unknown"> = {
  match: (a, b) => {
    const [p, q] = [a.effort || undefined, b.effort || undefined];
    const [x, y] = [a.effort_used || undefined, b.effort_used || undefined];
    if (x && y) return x === y ? "same" : "different";
    if (p !== q) return p && q ? "requested" : "unknown";
    // One request on both sides passes for one level, unless the one report there is says something else than was asked for.
    const reported = x ?? y;
    return !reported || reported === p ? "same" : "unknown";
  },
  shown: (r) => (r.effort || "default") + (r.effort_used ? `, reported ${r.effort_used}` : ""),
  said: {
    different: ["different reported effort for", "The effort may affect these results; the effect of the evaluated change cannot be isolated.", "different reported effort"],
    requested: ["different requested effort for", "The levels that ran are not confirmed on both sides; the effect of the evaluated change cannot be isolated.", "different requested effort"],
    unknown: ["the reasoning effort could not be established for", "Effort comparability is unconfirmed.", "effort unconfirmed"],
  },
};

const CONFIG: Condition = {
  match: (a, b) => (!a.config || !b.config ? "unknown" : a.config === b.config ? "same" : "different"),
  shown: (r) => r.config || "not recorded",
  said: {
    different: ["different configurations for", "The configuration may affect these results; the effect of the evaluated change cannot be isolated.", "different configurations"],
    unknown: ["the configuration could not be established for", "Comparability of the configurations is unconfirmed.", "configuration unconfirmed"],
  },
};

/** How the agent tier ran the agent. The CLI counts for a real agent only, as in `skillEnvironment`; in the other tiers all is one. */
const AGENT_RUN: Condition = {
  match: (a, b) => {
    if (a.agent_run !== b.agent_run) return "different";
    if (!a.agent_run) return "same";
    return !a.cli_version || !b.cli_version ? "unknown" : a.cli_version === b.cli_version ? "same" : "different";
  },
  shown: (r) => (r.agent_run ? `${r.agent_run}, CLI ${r.cli_version || "not recorded"}` : "injected"),
  said: {
    different: ["different agent runs for", "How the agent was run may affect these results; the effect of the evaluated change cannot be isolated.", "different agent runs"],
    unknown: ["the way the agent was run could not be established for", "Comparability of the agent runs is unconfirmed.", "agent run unconfirmed"],
  },
};

const SKILLS: Condition = {
  match: (a, b) => skillsMatch(skillEnvironment(a), skillEnvironment(b)),
  shown: (r) => skillsPart(skillEnvironment(r)),
  said: {
    different: ["different skill environments for", "The skills a session was shown may affect these results; the effect of the evaluated change cannot be isolated.", "different skill environments"],
    unknown: ["the skill environment could not be confirmed for", "Comparability of the skill environments is unconfirmed.", "skill environment unconfirmed"],
  },
};

/**
 * What is to be said of the conditions behind the results that are compared: of the cases with one scored row in either
 * run, and no others. A run has no single model (activation cases have their own) and holds tiers to which the payload means
 * nothing, so what is true of two runs says nothing here.
 * Every shared case is looked at and not the flips alone, since "no flip" between two models is no news about the change
 * either. `marks` and `names` are for the lines of the flips, where a case is called as in the warnings; `compared` is the
 * number of shared cases.
 */
export function reportConditions(a: Run, b: Run): { compared: number; lines: string[]; marks: Map<string, string>; names: Map<string, string> } {
  const results = (run: Run) => new Map(run.rows.map((r) => [caseOf(r), r] as const).filter(([id]) => run.outcomes.has(id)));
  const [ra, rb] = [results(a), results(b)];
  const shared = [...ra.keys()].filter((id) => rb.has(id)).sort();
  const names = namesOf(new Map(shared.map((id) => [id, b.labels.get(id)!])));
  const [lines, marks] = [[] as string[], new Map<string, string>()];
  if (!shared.length) lines.push(`${DIM}note: no case has a result in both runs, so nothing is compared here.${RESET}`);
  const conditions: Condition<string>[] = [MODEL, EFFORT, CONFIG, AGENT_RUN, PAYLOAD, SKILLS];
  for (const { match, shown, said } of conditions) {
    for (const [kind, [head, tail, mark]] of Object.entries(said)) {
      const ids = shared.filter((id) => match(ra.get(id)!, rb.get(id)!) === kind);
      if (!ids.length) continue;
      const pairs = new Map<string, number>();
      for (const id of ids) {
        const pair = `${shown(ra.get(id)!)} vs ${shown(rb.get(id)!)}`;
        pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
        marks.set(id, `${marks.get(id) ?? ""} ${YELLOW}[${mark}: ${pair}]${RESET}`);
      }
      const which = [...pairs].sort().map(([pair, n]) => (pairs.size > 1 ? `${pair}: ${n}` : pair)).join("; ");
      lines.push(`${YELLOW}warning: ${head} ${ids.length} of ${shared.length} shared case(s) (${which}). ${tail}${RESET}`);
      // Named only where the others are not concerned.
      if (ids.length < shared.length) lines.push(...ids.map((id) => `${DIM}   ~ ${names.get(id)}${RESET}`));
    }
  }
  // Another complete list is no other condition: what stands in it is part of what is under test. Two ids of texts (#) prove that the
  // texts differ, if only in their order. An id made of the revision (~) proves nothing about a text.
  const others = shared.map((id) => [ra, rb].map((run) => skillsPart(skillEnvironment(run.get(id)!)))).filter(([x, y]) => relation(x, y) === "other-list");
  const texts = others.filter((pair) => pair.every((e) => e.includes("#"))).length;
  for (const [n, what] of [[texts, "their recorded texts differ"], [others.length - texts, "the rows do not show whether their texts differ"]] as const) {
    if (n) lines.push(`${DIM}note: for ${n} of ${shared.length} shared case(s) both skill lists were complete, and ${what}.${RESET}`);
  }
  return { compared: shared.length, lines, marks, names };
}

/**
 * The Git metadata of the two runs, where each names one commit and it is the same. Of whole runs and not of cases: a row that is
 * compared with nothing counts as well. No statement about versions, nor about why results differ.
 */
export function reportRevision(a: Run, b: Run): string | undefined {
  const [sha, other] = [...new Set([...a.shas, ...b.shas])];
  if (other !== undefined || !/^[0-9a-f]{7,40}$/.test(sha)) return undefined;
  const dirty = a.dirty && b.dirty ? "Both runs report" : a.dirty ? "Run A reports" : b.dirty ? "Run B reports" : "Neither run reports";
  return `note: Both runs record the same Git SHA. ${dirty} uncommitted changes.`;
}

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

  console.log(`A ${ids[0]}  sha ${shaOf(a)}  ${[...a.models].sort().join(",")}`);
  console.log(`B ${ids[1]}  sha ${shaOf(b)}  ${[...b.models].sort().join(",")}`);
  const [pa, pb] = [a, b].map((r) => [...r.plugins].sort().join(",") || "not recorded");
  if (pa !== pb) console.log(`${DIM}plugins under test: ${pa} vs ${pb}${RESET}`);
  // Two results of two models may differ because of the model, and nothing here can tell that from the effect of the
  // change. Same trap the activation floor and summary already guard against. The same goes for the effort, the
  // configuration, the way an agent was run, the skills that were shown, and a skill given with or without its references.
  const conditions = reportConditions(a, b);
  const revision = conditions.compared ? reportRevision(a, b) : undefined;
  if (revision) console.log(`${DIM}${revision}${RESET}`);
  conditions.lines.forEach((l) => console.log(l));

  const gained: string[] = [];
  const lost: string[] = [];
  const thin: string[] = [];
  const unstable: string[] = [];

  for (const node of [...a.outcomes.keys()].sort()) {
    if (!b.outcomes.has(node)) continue;
    const oa = a.outcomes.get(node)!;
    const ob = b.outcomes.get(node)!;
    if (oa === ob) continue;

    // The norm is that of B's row, since B is the run being judged; an outcome means there is exactly one. Where the
    // two results do not share a condition, or it is not known whether they do, the line says so. That is about this
    // pair, and no statement on whether A is in the norm of B.
    const lt = lifetime(records, b.rows.find((r) => caseOf(r) === node)!);
    const pct = lt.total ? `${lt.passed}/${lt.total} ${Math.round(lt.rate * 100)}%` : "unknown, no comparable rows";
    const bFailedToRun = b.failedToRun.has(node);
    const why = bFailedToRun ? `${DIM} [session errored, not a bad answer]${RESET}` : "";
    const line = `${conditions.names.get(node)}  ${DIM}lifetime ${pct}${RESET}${why}${conditions.marks.get(node) ?? ""}`;

    const verdict = classifyFlip(ob, lt, bFailedToRun);
    if (verdict === "regressed") lost.push(`- ${line}`);
    else if (verdict === "improved") gained.push(`+ ${line}`);
    else (lt.total < MIN_LIFETIME ? thin : unstable).push(`${ob ? "+" : "-"} ${line}`);
  }

  console.log(`\n${GREEN}improved (fail→pass): ${gained.length}${RESET}`);
  gained.forEach((n) => console.log(`   ${n}`));
  console.log(`${RED}regressed (pass→fail): ${lost.length}${RESET}`);
  lost.forEach((n) => console.log(`   ${n}`));

  // Split unflagged flips by B's sample size. A marked session error stays visible in either group.
  if (thin.length) {
    console.log(
      `\n${DIM}not enough history: ${thin.length} — flipped, but fewer than ${MIN_LIFETIME} comparable scored rows are available` +
        ` for B, too few for the\n  lifetime rule to flag any flip. A line without a rate has no comparable row at all.${RESET}`,
    );
    thin.forEach((n) => console.log(`   ${DIM}${n}${RESET}`));
  }
  if (unstable.length) {
    console.log(
      `\n${DIM}within known variance: ${unstable.length} — flipped, and not flagged by the lifetime rule: more than` +
        ` ${Math.round(STABLE_LO * 100)}% of the comparable scored\n  rows ended as B did, or the line is marked as a session error,` +
        ` which says nothing about the quality of an answer.${RESET}`,
    );
    unstable.forEach((n) => console.log(`   ${DIM}${n}${RESET}`));
  }
  if (thin.length || unstable.length) {
    console.log(
      `\n${DIM}To check the current checkout, try \`pnpm eval:repeat <pattern> -n 5\`. Read its pass rate, its coverage and its` +
        ` status\n  together. Rows it adds can change how an earlier comparison is classified, and do not say why A and B differ.${RESET}`,
    );
  }
  // Where nothing is compared "no flips" would read like a result; the note above says what is the case.
  if (conditions.compared && !gained.length && !lost.length && !thin.length && !unstable.length) console.log("\n(no flips between these runs)");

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
