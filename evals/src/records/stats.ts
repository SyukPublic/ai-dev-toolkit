/**
 * Pure statistics over persisted records — no model, no I/O beyond reading records.jsonl.
 * The math lives here and is unit-tested in stats.test.ts; repeat/delta/benchmark only assemble
 * their own output shapes on top of these primitives.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RESULTS_DIR } from "../artifacts/paths.js";
import { FLAKY_LOW, FLAKY_HIGH, COST_REGRESSION_RATIO } from "../config.js";
import { EMPTY_FINAL, REFUSAL } from "../runtime/session-end.js";
import { isSkill, skillName } from "../runtime/skill-trace.js";

const RECORDS = join(RESULTS_DIR, "records.jsonl");
/** What listing-evidence.ts found about rows that could not check their own skill list. */
export const EVIDENCE_FILE = join(RESULTS_DIR, "skill-listing-evidence.json");

export interface Stats {
  mean: number;
  stddev: number;
  min: number;
  max: number;
  n: number;
}

/** Sample standard deviation (n−1). Empty → all zeros with n=0; consumers decide by `n`. */
export function calcStats(values: number[]): Stats {
  const n = values.length;
  if (n === 0) return { mean: 0, stddev: 0, min: 0, max: 0, n: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const stddev = n < 2 ? 0 : Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  return { mean, stddev, min, max, n };
}

export interface PracticeVerdict {
  practice: string;
  passed: boolean;
  evidence: string;
}

export interface EvalRecord {
  schema: number;
  /** The name of the run. A caller can give several vitest processes the same one with EVAL_RUN_ID. */
  run_id: string;
  /** The vitest process that wrote the row; never shared. Absent on rows before 2026-12-24. */
  invocation_id?: string;
  /** Whether that process also wrote history.jsonl. */
  history?: boolean;
  git_sha: string;
  dirty: boolean;
  config: string;
  /** Model under test, resolved per run. Absent on rows written before it was recorded. */
  model?: string;
  judge_model?: string;
  /** Reasoning effort requested; absent on rows taken before the knob existed (= SDK default). */
  effort?: string;
  /** What really ran, where the run left evidence of it. Absent on rows before 2026-12-24. */
  model_used?: string;
  effort_used?: string;
  cli_version?: string;
  /** A real agent started by the CLI (run-subagent.ts). Absent: the definition was injected, or another tier. */
  agent_run?: "subagent";
  agent_type?: string;
  agent_id?: string;
  declared_model?: string;
  declared_effort?: string;
  skills_preloaded?: string[];
  /**
   * EVAL_SKILL_REFS of the run, on every tier. Whether it changed what the session was given is another question, and
   * absent is neither value: see payload.ts.
   */
  skill_refs?: boolean;
  /** How many `references/*.md` the injected skill had, whatever the flag. Absent: no skill was injected, or not known. */
  skill_ref_files?: number;
  /** Hash of the plugins under test. */
  plugins_digest?: string;
  /** Absent: the session was given no skills, or the row is older than the field. */
  skill_source?: "project" | "plugins";
  skill_listing_mode?: "full" | "cli" | "unknown";
  skill_listing_visibility?: "complete" | "partial" | "unknown";
  /** Skills without a whole description in the session's list; present on a `partial` row. */
  skill_listing_gaps?: string[];
  /** The very list the session was shown (`listingId` in skill-listing.ts). */
  skill_listing_id?: string;
  session_id?: string;
  nodeid: string;
  label: string;
  outcome: boolean;
  /**
   * Activation metadata, written by the `kind: "activation"` branch of the case runner (absent on
   * every other kind, and on rows predating it). `outcome` already folds shouldActivate in, so
   * these exist to make the case *identifiable*, not to re-derive its pass/fail.
   */
  case_kind?: string;
  skill?: string;
  should_activate?: boolean;
  indicative?: boolean;
  activated?: boolean;
  /** Whether the tested skill's whole description was in the list; absent when that is not known. */
  skill_described?: boolean;
  score?: number;
  threshold?: number;
  practices: PracticeVerdict[];
  grounded?: number;
  /**
   * How the session ENDED, not a verdict — optional because rows written before it was persisted do
   * not carry it. `is_error: true` with `error_subtype: "error_max_turns"` is the normal, PASSING
   * ending for a negative activation case. Use these to tell a truncated or refused run from a genuine
   * content miss before diagnosing a red. The values are in runtime/session-end.ts.
   */
  is_error?: boolean;
  error_subtype?: string;
  /** The judge gave no verdict. Such a row is neither a pass nor a fail; see `isUnscored`. */
  judge_error?: string;
  /** The run measured nothing, and why. Neither a pass nor a fail either, and `trace` is false. */
  measurement_error?: string;
  /** Beside it, where a field of the answer named the API as the cause. No reader decides by it. */
  api_error?: { status?: number; kind?: string };
  /** Sessions the judge took. */
  judge_calls?: number;
  num_turns: number;
  metrics: { durationMs: number; inputTokens: number; outputTokens: number; toolCallCount: number };
  trace: {
    tools: string[];
    subagents: string[];
    reads: string[];
    skills_attempted?: string[];
    skills_loaded?: string[];
    skills_failed?: string[];
    skill_files_read?: string[];
    /** Rows before 2026-12-24 only: the names the Skill tool was CALLED with, refused calls included. */
    skills?: string[];
  } | false;
  output_file: string;
}

/**
 * A row whose judge failed, or whose run could not be measured. The first carries real metrics and a real output, but
 * nothing was measured about the content; the second (`measurement_error`: the API gave no answer, the session broke off,
 * no transcript that is surely the agent's, the time was up) says nothing about the agent at all. So every pass
 * rate leaves both out and reports them on their own. Counting a failed judge as a pass was the bug; counting it as a
 * fail would blame the artifact for the judge.
 *
 * Rows from before the field cannot be told apart reliably and stay as they were written (5 of 2600 in the
 * ledger where this was found): `outcome: true`, a `threshold`, no `score` and no `practices` is also what a
 * passing case with only a grounding gate looks like.
 */
export const isUnscored = (r: Pick<EvalRecord, "judge_error" | "measurement_error">): boolean =>
  r.judge_error !== undefined || r.measurement_error !== undefined;

/**
 * Which test a row is of: its nodeid, with the drive letter of an absolute Windows path in upper case. The letter is
 * written as the shell had it, and Windows does not tell `e:` from `E:`. Everything else stays word for word, and so
 * does the nodeid of the row. For matching the rows of a test, and for nothing else: one test does not mean that two
 * results compare (`relation`).
 */
export const testId = (nodeid: string): string => nodeid.replace(/^[a-z]:(?=[\\/])/, (drive) => drive.toUpperCase());

type ListingFields = Pick<
  EvalRecord,
  | "skill_source" | "skill_listing_mode" | "skill_listing_visibility" | "skill_listing_gaps" | "skill_listing_id"
  | "plugins_digest" | "case_kind" | "skill_described" | "session_id" | "agent_run" | "cli_version" | "model_used" | "effort_used"
> &
  Pick<EvalRecord, "nodeid">;

/** Without skills by design: there is no list that could differ, so any two such sessions compare. */
export const NO_SKILLS = "no-skills";
/** Nobody can say what the session was shown, so it compares with nothing, another such session included. */
export const UNRECORDED = "unrecorded";

/**
 * A row that names no source of skills is one of two things. The skill tier (`skill:<name>`) injects SKILL.md and has
 * never given a session the plugins' skills, and a row that names its session is of a harness that records the source
 * whenever there is one. Any other such row is from before the fields.
 */
const withoutSkills = (r: ListingFields): boolean =>
  r.session_id !== undefined || Boolean(r.nodeid.split(" > ")[1]?.startsWith("skill:"));

/**
 * What a session was given to choose its skills from. Two rows of one case with different values answer
 * different questions, so no rate pools them:
 *   no-skills                   a session without skills by design
 *   unrecorded                  an older row whose session nobody can vouch for
 *   project/complete#<id>       every description confirmed. The mode does not matter then: the session saw the same
 *   project/cli/partial#<id>    some descriptions missing under the CLI's own limit
 *   plugins/full/unknown        a complete list was asked for and could not be confirmed
 * `#<id>` is the list itself, so two partial lists with different descriptions missing are two environments, and a
 * change of the plugins that no list shows is none. An activation row adds whether the description under test was
 * there: `+target` or `-target`, the latter also when the revision has no such skill.
 *
 * A row of a real agent begins with how it ran, `subagent <CLI> <model> <effort> | `: another mode, model, effort or CLI
 * is another environment. The rows of the other modes stay as they were, so they go on comparing with older ones.
 *
 * An older row says only what its own transcript proves (listing-evidence.ts). It is never inferred from the model:
 * haiku-4-5 has had complete lists, and a sonnet on 200k tokens has incomplete ones.
 */
export function skillEnvironment(r: ListingFields): string {
  const agent = r.agent_run ? `${r.agent_run} ${r.cli_version ?? "?"} ${r.model_used ?? "?"} ${r.effort_used ?? "?"} | ` : "";
  if (!r.skill_source) return withoutSkills(r) ? agent + NO_SKILLS : UNRECORDED;
  const visibility = r.skill_listing_visibility ?? "unknown";
  const how = visibility === "complete" ? "complete" : `${r.skill_listing_mode ?? "unknown"}/${visibility}`;
  const target =
    r.case_kind !== "activation" || r.skill_described === undefined ? "" : r.skill_described ? "+target" : "-target";
  return `${agent}${r.skill_source}/${how}${listOf(r)}${target}`;
}

/** An environment without the part about the agent. */
export const skillsPart = (environment: string): string => environment.split(" | ").at(-1)!;

/** No skills by design, a real agent without the Skill tool included. */
export const isWithoutSkills = (environment: string): boolean => skillsPart(environment) === NO_SKILLS;

/** The list by its id. Without one: the same revision with the same descriptions missing had the same list. */
function listOf(r: ListingFields): string {
  if (r.skill_listing_id) return `#${r.skill_listing_id}`;
  if ((r.skill_listing_visibility ?? "unknown") === "unknown" || !r.plugins_digest) return "";
  const known = [r.plugins_digest, ...[...(r.skill_listing_gaps ?? [])].sort()];
  return `~${createHash("sha256").update(known.join("\n")).digest("hex").slice(0, 12)}`;
}

/** Every description confirmed, the one under test included. Only such rows say something about a description. */
export const isConfirmed = (environment: string): boolean =>
  /^\w+\/complete(?![\w/])/.test(skillsPart(environment)) && !environment.endsWith("-target");

/** An environment that can be compared: what was visible in its list is known, and so is which list it was. */
const KNOWN_LIST = /^(\w+)\/(?:(\w+)\/)?(complete|partial)([#~]\w+)([+-]target)?$/;

/**
 * What a difference between two results can mean, by the environments they come from:
 *   same        one known list, or no skills by design in either: the change under test, or chance
 *   other-list  both lists confirmed complete, but not the same text. For a before/after of the plugins that is part
 *               of the change; for candidate against baseline of one revision it is a fault
 *   different   anything else, also a string this version does not know. `unrecorded` and an unknown visibility land
 *               here even against themselves, with an id or a target or without
 */
export function relation(a: string, b: string): "same" | "other-list" | "different" {
  const known = (e: string) => KNOWN_LIST.test(skillsPart(e));
  if (a === b) return isWithoutSkills(a) || known(a) ? "same" : "different";
  if (![a, b].every((e) => isConfirmed(e) && known(e))) return "different";
  const kind = (e: string) => e.replace(/[#~]\w+/, "");
  return kind(a) === kind(b) ? "other-list" : "different";
}

/**
 * What is established about the skills of two sessions, by their environments and without the part about the agent. Not a
 * second rule of what compares: `same` is all that `relation` lets compare, another confirmed list included. The rest is told
 * apart for a reader. `different` needs a part that both name and that differs; anything else is `unknown`. Two ids made of
 * the revision (`~`) can stand for one list, so they prove no difference. Nor do the texts of two confirmed lists, here as in
 * `relation`. A complete list without the description under test (`-target`) is not confirmed, and there the texts count.
 */
export function skillsMatch(a: string, b: string): "same" | "different" | "unknown" {
  const [x, y] = [skillsPart(a), skillsPart(b)];
  if (relation(x, y) !== "different") return "same";
  if (x === UNRECORDED || y === UNRECORDED) return "unknown";
  if (x === NO_SKILLS || y === NO_SKILLS) return "different"; // the other names a source of skills
  const [p, q] = [KNOWN_LIST.exec(x), KNOWN_LIST.exec(y)];
  if (!p || !q) return "unknown";
  const named = (part?: string) => part !== undefined && part !== "unknown" && !part.startsWith("~");
  const texts = isConfirmed(x) && isConfirmed(y) ? 4 : 0;
  return p.some((part, i) => i > 0 && i !== texts && named(part) && named(q[i]) && part !== q[i]) ? "different" : "unknown";
}

/**
 * The rows of ONE series of a case that may share a rate: those of a single skill environment. A confirmed one wins
 * over an unconfirmed one, then the latest. The others are counted, so that a smaller denominator is never silent.
 * The rate of an unconfirmed environment describes that series; `relation` keeps it out of every comparison.
 */
export function comparable(rows: EvalRecord[]): { rows: EvalRecord[]; environment: string; leftOut: number } {
  const chosen = rows.filter((r) => isConfirmed(skillEnvironment(r))).at(-1) ?? rows.at(-1);
  const environment = chosen ? skillEnvironment(chosen) : UNRECORDED;
  const kept = rows.filter((r) => skillEnvironment(r) === environment);
  return { rows: kept, environment, leftOut: rows.length - kept.length };
}

/**
 * The rows written by the given vitest processes. By their id and never by their place in the file: another process
 * may append to it at the same time.
 */
export const writtenBy = (records: EvalRecord[], ...invocations: string[]): EvalRecord[] =>
  records.filter((r) => r.invocation_id !== undefined && invocations.includes(r.invocation_id));

/** What the transcript of a session proves about the list in it (`factsOf` in listing-evidence.ts). */
export interface ListingFacts {
  /** `complete` only for a list that is, word for word, one a session confirmed against its own revision. */
  visibility: "complete" | "partial" | "unknown";
  described: string[];
  gaps: string[];
}

export interface ListingEvidence {
  session: string;
  /** The id of the list in the transcript. */
  id: string;
  /** Absent for a row with a check of its own, which says all of this itself. */
  facts?: ListingFacts;
}

/**
 * A row that names its session is found by it, any other by its run and case. By the nodeid as it is stored and not by
 * `testId`: this is one row and its own evidence, which is filed under that text.
 */
export const evidenceKey = (r: Pick<EvalRecord, "run_id" | "nodeid" | "label" | "session_id">): string =>
  r.session_id ? `session|${r.session_id}` : [r.run_id, r.nodeid, r.label].join("|");

/**
 * Lay the evidence over a row. What a row says about itself always stands: one with a check of its own gets the id
 * of its list, if it was recorded before there were ids, and nothing else.
 */
export function withEvidence(r: EvalRecord, evidence: Record<string, ListingEvidence>): EvalRecord {
  const found = evidence[evidenceKey(r)];
  if (!found) return r;
  if (r.skill_source || r.session_id) {
    return r.skill_source && !r.skill_listing_id ? { ...r, skill_listing_id: found.id } : r;
  }
  if (!found.facts) return r;
  const { visibility, described, gaps } = found.facts;
  return {
    ...r,
    skill_source: "project", // the only way skills got into a session then
    skill_listing_mode: "unknown",
    skill_listing_visibility: visibility,
    skill_listing_id: found.id,
    ...(gaps.length ? { skill_listing_gaps: gaps } : {}),
    ...(r.skill ? { skill_described: described.some((s) => isSkill(s, r.skill!)) } : {}),
  };
}

/**
 * The rows of a ledger. A line counts once it is finished: on Linux a reader sees as much of the last one as another
 * process has written by then.
 */
export const ledgerRows = <T>(text: string): T[] =>
  text.split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l) as T);

export function loadRecords(): EvalRecord[] {
  if (!existsSync(RECORDS)) return [];
  const evidence = existsSync(EVIDENCE_FILE) ? JSON.parse(readFileSync(EVIDENCE_FILE, "utf8")) : {};
  return ledgerRows<EvalRecord>(readFileSync(RECORDS, "utf8")).map((r) => withEvidence(r, evidence));
}

export interface Series {
  passed: number;
  total: number;
  rate: number;
}

const series = (passed: number, total: number): Series => ({ passed, total, rate: total ? passed / total : 0 });

export interface NodeAggregate {
  nodeid: string;
  label: string;
  /** Over the scored rows only. */
  pass: Series;
  /** Rows without a verdict, in no rate. Where the judge failed they are in `metrics`; a run not measured is not. */
  unscored: number;
  /** The skill environment of the rows counted here, and how many rows of another one were left out. */
  environment: string;
  leftOut: number;
  /** Runs per skill in which it was loaded, refused, or had a file read. Says nothing about its guidance. */
  skillUse: Record<string, { loaded: number; failed: number; read: number }>;
  /** Per practice text → pass series across the runs. Empty for workflow (no judge). */
  practices: Record<string, Series>;
  metrics: {
    durationMs: Stats;
    inputTokens: Stats;
    outputTokens: Stats;
    numTurns: Stats;
    toolCallCount: Stats;
  };
}

/** Aggregate a flat record list into per-nodeid stats. Pass a single config's records. */
export function aggregate(records: EvalRecord[]): Record<string, NodeAggregate> {
  const byNode = new Map<string, EvalRecord[]>();
  for (const r of records) {
    const arr = byNode.get(r.nodeid) ?? [];
    arr.push(r);
    byNode.set(r.nodeid, arr);
  }

  const out: Record<string, NodeAggregate> = {};
  for (const [nodeid, all] of byNode) {
    // A run that measured nothing has no environment to compare: it counts as not scored, not as left out. When all are
    // like that, there are no rows to count and no environment.
    const { rows, environment, leftOut } = comparable(all.filter((r) => r.measurement_error === undefined));
    const scored = rows.filter((r) => !isUnscored(r));
    const passed = scored.filter((r) => r.outcome).length;

    // Per-practice: count only rows where that practice was actually judged.
    const pPassed = new Map<string, number>();
    const pTotal = new Map<string, number>();
    for (const r of rows) {
      for (const pv of r.practices) {
        pTotal.set(pv.practice, (pTotal.get(pv.practice) ?? 0) + 1);
        if (pv.passed) pPassed.set(pv.practice, (pPassed.get(pv.practice) ?? 0) + 1);
      }
    }
    const practices: Record<string, Series> = {};
    for (const [text, total] of pTotal) practices[text] = series(pPassed.get(text) ?? 0, total);

    out[nodeid] = {
      nodeid,
      label: (rows.at(-1) ?? all[0]).label,
      pass: series(passed, scored.length),
      unscored: all.length - leftOut - scored.length,
      environment,
      leftOut,
      skillUse: skillUse(rows),
      practices,
      metrics: {
        durationMs: calcStats(rows.map((r) => r.metrics?.durationMs ?? 0)),
        inputTokens: calcStats(rows.map((r) => r.metrics?.inputTokens ?? 0)),
        outputTokens: calcStats(rows.map((r) => r.metrics?.outputTokens ?? 0)),
        numTurns: calcStats(rows.map((r) => r.num_turns ?? 0)),
        toolCallCount: calcStats(rows.map((r) => r.metrics?.toolCallCount ?? 0)),
      },
    };
  }
  return out;
}

/** The last part of a skill's name or path, so `plugin:skill`, `skill` and a file of it land on one line. */
const bareSkill = (nameOrPath: string): string =>
  nameOrPath.match(/(?:^|\/)skills\/([^/]+)\//)?.[1] ?? skillName(nameOrPath).split(":").at(-1)!;

function skillUse(rows: EvalRecord[]): NodeAggregate["skillUse"] {
  const out: NodeAggregate["skillUse"] = {};
  const called = new Set(rows.flatMap(({ trace }) => (trace ? [...(trace.skills_loaded ?? []), ...(trace.skills_failed ?? [])] : [])).map(skillName));
  /** Skills of two plugins with one bare name are two skills, and each keeps its full one. */
  const lineOf = (nameOrPath: string): string => {
    const [bare, name] = [bareSkill(nameOrPath), skillName(nameOrPath)];
    const full = [...called].filter((c) => c !== bare && isSkill(c, bare));
    return full.length > 1 && full.includes(name) ? name : bare;
  };
  const count = (names: string[] | undefined, what: "loaded" | "failed" | "read") => {
    for (const s of new Set((names ?? []).map(lineOf))) (out[s] ??= { loaded: 0, failed: 0, read: 0 })[what]++;
  };
  for (const { trace } of rows) {
    if (!trace) continue;
    count(trace?.skills_loaded, "loaded");
    count(trace?.skills_failed, "failed");
    count(trace?.skill_files_read, "read");
  }
  return out;
}

/**
 * Whether the skill engaged in the session of this row, or undefined where nobody can say: the run was not measured, or
 * the model refused before the skill could have been used, or the session said and did nothing. The outcome of such a row is
 * FAIL by rule and not because of what the skill did, so nothing is worked out from it. What was seen before a refusal counts.
 *
 * A row from before the activation metadata has no `activated`. There `outcome === (activated === shouldActivate)`, so
 * the engagement is exact arithmetic, not an inference.
 */
export function engagedIn(r: EvalRecord, shouldActivate: boolean): boolean | undefined {
  if (isUnscored(r) || saidAndDidNothing(r)) return undefined;
  if (r.error_subtype === REFUSAL) return r.activated || undefined;
  return r.activated ?? r.outcome === shouldActivate;
}

/** The ends that a session without a word and without a tool call can have. */
const SILENT_ENDS = new Set<string | undefined>([EMPTY_FINAL, "max_output_tokens", "error_max_turns"]);
/**
 * An activation row of such a session. It has no `activated`, and with one of these ends that says so: until this rule came, a row
 * with the metadata lacked the field only after a refusal or without a measurement. `case_kind` alone does not tell it.
 */
const saidAndDidNothing = (r: EvalRecord): boolean => r.case_kind === "activation" && r.activated === undefined && SILENT_ENDS.has(r.error_subtype);

export interface ActivationAggregate {
  nodeid: string;
  label: string;
  skill: string;
  shouldActivate: boolean;
  indicative: boolean;
  /** How often the skill actually engaged — the raw fact, independent of what the case wanted. */
  engaged: Series;
  /** Rows in no rate because nobody can say whether it did (`engagedIn`): not measured, refused by the model first, or silent and idle. */
  unmeasured: number;
  refused: number;
  silent: number;
  /** Distinct models that produced these rows; >1 means the rate pools incomparable runs. */
  models: string[];
  /** The skill environment of the rows counted here, and how many rows of another one were left out. */
  environment: string;
  leftOut: number;
}

/**
 * Per-case activation stats over the rows that carry activation metadata. Keyed by `testId`, so a
 * case renamed mid-series splits into two entries rather than silently pooling.
 *
 * `engaged` counts engagement, NOT case pass: for a negative case a HIGH engaged rate is the
 * failure. Reporting the raw fact is deliberate — it is the number that distinguishes "engaged 4
 * times in 5" from "never engaged once", which a pass rate alone hides for a negative case and an
 * `indicative` flag hides for a positive one.
 */
export function activationSeries(records: EvalRecord[]): Record<string, ActivationAggregate> {
  const byNode = new Map<string, EvalRecord[]>();
  for (const r of records) {
    if (r.case_kind !== "activation") continue;
    const id = testId(r.nodeid);
    const arr = byNode.get(id) ?? [];
    arr.push(r);
    byNode.set(id, arr);
  }

  const out: Record<string, ActivationAggregate> = {};
  for (const [nodeid, all] of byNode) {
    const engaged = (r: EvalRecord) => engagedIn(r, r.should_activate ?? true);
    const lost = all.filter((r) => engaged(r) === undefined);
    // As in `aggregate`: a row that says nothing has no environment to compare.
    const { rows, environment, leftOut } = comparable(all.filter((r) => !lost.includes(r)));
    const last = rows.at(-1) ?? all[all.length - 1];
    out[nodeid] = {
      nodeid,
      label: last.label,
      skill: last.skill ?? "?",
      shouldActivate: last.should_activate ?? true,
      indicative: Boolean(last.indicative),
      engaged: series(rows.filter(engaged).length, rows.length),
      unmeasured: lost.filter(isUnscored).length,
      refused: lost.filter((r) => !isUnscored(r) && !saidAndDidNothing(r)).length,
      silent: lost.filter((r) => !isUnscored(r) && saidAndDidNothing(r)).length,
      models: [...new Set(rows.map((r) => r.model ?? "unknown"))].sort(),
      environment,
      leftOut,
    };
  }
  return out;
}

/**
 * Engagement per case, also from rows that predate the activation metadata, where it is recovered from `outcome`
 * (`engagedIn`). Rows of which nobody can say whether the skill engaged are not counted.
 *
 * Polarity is supplied per `testId` by the caller (from rows that DO carry metadata), which is what
 * keeps this honest — a nodeid whose polarity is unknown is skipped rather than assumed positive.
 * Without this, the historical rate would restart from zero on every existing records.jsonl and the
 * summary would report "1/1" for a case that has engaged once in twelve tries.
 *
 * `environment` keeps a case's history to the rows of the same skill environment. Exact arithmetic on a row whose
 * session never saw the description is still an exact answer to another question. A case whose own environment is
 * not known has no such history and is absent from the result.
 */
export function engagementByOutcome(
  records: EvalRecord[],
  polarity: Record<string, boolean>,
  environment?: Record<string, string>,
): Record<string, Series> {
  const engaged = new Map<string, number>();
  const total = new Map<string, number>();
  for (const r of records) {
    const id = testId(r.nodeid);
    const shouldActivate = polarity[id];
    if (shouldActivate === undefined) continue;
    const didEngage = engagedIn(r, shouldActivate);
    if (didEngage === undefined) continue;
    if (environment && relation(skillEnvironment(r), environment[id]) !== "same") continue;
    total.set(id, (total.get(id) ?? 0) + 1);
    if (didEngage) engaged.set(id, (engaged.get(id) ?? 0) + 1);
  }
  const out: Record<string, Series> = {};
  for (const [nodeid, n] of total) out[nodeid] = series(engaged.get(nodeid) ?? 0, n);
  return out;
}

/**
 * Indicative positive activation cases that have engaged ZERO times across their whole recorded
 * LIFETIME — the floor. Returned rather than thrown so the caller owns the exit code (a reporter
 * cannot set one; eval:repeat can).
 *
 * `scope` limits it to cases that ran in the current invocation (never fail on somebody's unrelated
 * old series); `lifetime` is what the verdict is computed from, and should be pre-filtered to one
 * model. Judging the lifetime rather than the current series is what makes the gate trustworthy in
 * both directions:
 *
 *   - A low-but-real rate stops being a false alarm. `onion-architecture` engages about 1 run in 17
 *     (its workspace CLAUDE.md routes most architectural questions away), so an all-zero series of 5
 *     is the EXPECTED outcome ~73% of the time. Failing on that would make the gate noise; its
 *     lifetime is non-zero, so it never breaches.
 *   - "Never once, ever" keeps failing, which is the claim worth gating on: run-plan's invalid case
 *     sat at a true 0/13 for the life of the repo because its prompt named a fixture that did not
 *     exist.
 *
 * The returned aggregate reports the LIFETIME series, so the printed `0/N` is the whole evidence
 * base and not just this run's slice.
 *
 * Only a case whose list was confirmed complete is judged, with the description under test in it, and only on rows
 * of that same list: "this description cannot win" says nothing about a session that was shown the name alone, or
 * about one that chose among other descriptions. So the floor starts anew when a description changes.
 */
export function activationFloorBreaches(
  scope: EvalRecord[],
  lifetime: EvalRecord[],
  minN: number,
): ActivationAggregate[] {
  return floorCases(scope, lifetime)
    .filter((a) => isConfirmed(a.environment))
    .filter((a) => a.engaged.total >= minN && a.engaged.passed === 0);
}

/** The cases of `scope` that have a floor, judged or not, each with its engagement over the `lifetime`. */
export function floorCases(scope: EvalRecord[], lifetime: EvalRecord[]): ActivationAggregate[] {
  const cases = activationSeries(scope);
  const polarity: Record<string, boolean> = {};
  const environment: Record<string, string> = {};
  for (const [id, a] of Object.entries(cases)) {
    polarity[id] = a.shouldActivate;
    environment[id] = a.environment;
  }
  const life = engagementByOutcome(lifetime, polarity, environment);

  return Object.values(cases)
    .filter((a) => a.shouldActivate && a.indicative)
    .map((a) => ({ ...a, engaged: life[a.nodeid] ?? a.engaged }));
}

/** Split a record list by its `config` tag. */
export function byConfig(records: EvalRecord[]): Record<string, EvalRecord[]> {
  const out: Record<string, EvalRecord[]> = {};
  for (const r of records) (out[r.config] ??= []).push(r);
  return out;
}

export type Flag =
  | "non_discriminating" | "always_failing" | "flaky" | "cost_regression" | "missing_data" | "not_comparable";

/**
 * Deterministic analyst flags for one candidate/baseline pair (a test or a practice). Empty
 * (n=0) and a measured zero are never conflated: n=0 → missing_data; n>0 rate 0 → always_failing.
 */
export function computeFlags(
  cand: Series | undefined,
  base: Series | undefined,
  opts: { candTokens?: number; baseTokens?: number } = {},
): Flag[] {
  const flags: Flag[] = [];
  const cn = cand?.total ?? 0;
  const bn = base?.total ?? 0;

  if (cn === 0 || bn === 0) flags.push("missing_data");

  const cr = cn ? cand!.rate : undefined;
  const br = bn ? base!.rate : undefined;
  if (cr !== undefined && br !== undefined) {
    if (cr === 1 && br === 1) flags.push("non_discriminating");
    if (cr === 0 && br === 0) flags.push("always_failing");
  }
  for (const r of [cr, br]) {
    if (r !== undefined && r > FLAKY_LOW && r < FLAKY_HIGH && !flags.includes("flaky")) flags.push("flaky");
  }
  const { candTokens, baseTokens } = opts;
  if (candTokens && baseTokens && candTokens > baseTokens * COST_REGRESSION_RATIO) flags.push("cost_regression");

  return flags;
}
