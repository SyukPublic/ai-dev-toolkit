/**
 * Persist one eval run. Every case — passing OR failing — leaves a durable record: the verdict
 * with its per-practice evidence, the grounding result, resource metrics, the trace, git
 * provenance, and the configuration it ran under. The full model output is written alongside so
 * it can be re-read (or re-judged) later instead of being thrown away.
 *
 * `results/` is gitignored and append-only — deleting it is always safe.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { EVAL_CONFIG, EVAL_JUDGE_MODEL, EVAL_SKILL_REFS, IS_BASELINE } from "../config.js";
import { RESULTS_DIR } from "../artifacts/paths.js";
import { gitInfo } from "../git.js";
import { HISTORY_ENV, currentInvocationId, currentRunId } from "../run-id.js";
import { pluginsDigest } from "../workspace.js";
import type { Result } from "../runtime/run-claude.js";
import { REFUSAL } from "../runtime/session-end.js";
import type { Verdict } from "../scoring/llm-judge.js";

const RECORDS = join(RESULTS_DIR, "records.jsonl");
const OUTPUTS = join(RESULTS_DIR, "outputs");

// Read from the environment, where global-setup.ts stamps them in the main process before workers fork.
const RUN_ID = currentRunId();
const INVOCATION_ID = currentInvocationId();
const { sha: GIT_SHA, dirty: DIRTY } = gitInfo();

const slugify = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "case";

/**
 * Write a reply to a file nobody else has, and return its name. `wx` finds the name free and takes it in one step, also
 * against another process. A name can be taken by a case of the same name in another suite, by a longer one cut to the
 * same 80 characters, or by a run with the same EVAL_RUN_ID; that one keeps its file and this one gets `-2`, `-3`.
 * Which file is whose is in `output_file` of the record. Any other error ends the case and says what could not be written.
 */
export function writeReply(dir: string, slug: string, text: string): string {
  for (let n = 1; ; n++) {
    const name = `${slug}${n > 1 ? `-${n}` : ""}.md`;
    try {
      writeFileSync(join(dir, name), text, { flag: "wx" });
      return name;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw new Error(`the reply could not be written to ${join(dir, name)}, so the case has no record: ${(e as Error).message}`, { cause: e });
    }
  }
}

const currentTest = (label = "?"): string => {
  const state = expect.getState();
  return `${state.testPath ?? "?"} > ${state.currentTestName ?? label}`;
};

/**
 * Why nothing that a session did not do can speak for it, or undefined: it was not measured, or the model refused the
 * task. A check of the form "it did not …" holds for both, whatever would have come of an answer.
 */
export const faultOf = (r: Pick<Result, "measurementError" | "errorSubtype">): string | undefined =>
  r.measurementError !== undefined ? `not measured: ${r.measurementError}`
  : r.errorSubtype === REFUSAL ? "the model refused the task"
  : undefined;

/**
 * The same for every case that is not judged by its words. A session that neither said nor did anything had its chance to do the
 * wrong thing and passes each check of the form "it did not …", but shows nothing. A tool call is something: that a session
 * looked around and left the skill alone counts, also if it was cut before it said a word.
 */
export const faultOfTrace = (r: Pick<Result, "measurementError" | "errorSubtype" | "silent" | "metrics">): string | undefined =>
  faultOf(r) ?? (r.silent && r.metrics.toolCallCount === 0 ? "the session said nothing and did nothing" : undefined);

/** For a test that keeps no record. Ask it after the assertions: what a session was seen to do stays seen. */
export function assertAnswered(result: Parameters<typeof faultOfTrace>[0]): void {
  const fault = faultOfTrace(result);
  if (fault !== undefined) throw new Error(fault);
}

const owner = new AsyncLocalStorage<{ nodeid: string; fault?: string }>();
/**
 * Run the body of a test so that its records are filed under it. Vitest goes on when a test has timed out, and the
 * session of that test goes on too: asked at the end, vitest names the test that runs by then.
 *
 * And a test with a session that was not measured, that the model refused, or that said and did nothing fails, also where its own
 * assertions hold.
 */
export const ownRecords = (body: () => Promise<void>): Promise<void> => {
  const own: { nodeid: string; fault?: string } = { nodeid: currentTest() };
  return owner.run(own, async () => {
    await body();
    if (own.fault !== undefined) throw new Error(own.fault);
  });
};

/** The keys that `record()` refuses in `extra`, whatever their value, and why. Only of `extra` itself: its values are the caller's. */
const RESERVED = {
  config: '"config" belongs to the harness and cannot be passed in extra.',
  definitionLeftOut: '"definitionLeftOut" is internal to the harness and in no row, so it cannot be passed in extra. Pass the fields you need, not a whole result.',
  toJSON: 'a "toJSON" in extra would speak for the whole row, whose other fields would be lost. Pass the fields themselves.',
};

export interface RecordData {
  result: Result;
  verdict?: Verdict;
  grounded?: number;
  threshold?: number;
  /**
   * Explicit pass/fail when the case's assertion is not derivable from result/verdict alone —
   * e.g. a negative activation case legitimately runs to the turn cap (isError=true yet PASSING),
   * and an indicative positive miss can end cleanly (isError=false yet a MISS). Without this the
   * `!result.isError` fallback below mis-records exactly those workflow cases.
   */
  outcome?: boolean;
  /** Set when the case should have been judged and the judge gave no verdict (see JudgeError). */
  judgeError?: string;
  /** Sessions the judge took for this case. */
  judgeCalls?: number;
  /** More fields for the row, but for those that `record()` refuses. */
  extra?: Record<string, unknown> & { [key in keyof typeof RESERVED]?: never };
}

/**
 * Did the case pass? Never if nothing was measured, the model refused, or the session said and did nothing; else an explicit
 * caller verdict wins; else a missing verdict is never a pass; else a grounding gate failure short-circuits to false; else the
 * judge threshold; else "did the run itself succeed" (last-resort fallback, for a case that states no outcome and checks nothing).
 *
 * The third step is the one that was missing. A judge that failed left `verdict` undefined, so the row
 * fell through to `!result.isError` and was stored as a PASS with no practices, while vitest reported the
 * same case as failed. `eval:repeat` then printed 3/3 over practices judged twice.
 */
export function deriveOutcome(data: RecordData): boolean {
  const { result, verdict, grounded, threshold, judgeError } = data;
  if (faultOfTrace(result) !== undefined) return false;
  if (data.outcome !== undefined) return data.outcome;
  if (judgeError !== undefined) return false;
  if (grounded !== undefined && grounded < 1) return false;
  if (verdict && threshold !== undefined) return verdict.score >= threshold;
  return !result.isError;
}

/**
 * Append a record for the currently-running test. Call from a `finally` so it fires even when
 * the assertions that follow it throw — that is what keeps a failing configuration's series
 * from being silently empty.
 *
 * What it refuses leaves nothing: no row, no reply file, no word on the test it is of. That is an `extra` with a reserved key, and
 * a row that would say `baseline` of a session that was not started as one.
 */
export function record(label: string, data: RecordData): void {
  const { result, verdict, grounded, threshold, judgeError, judgeCalls, extra } = data;
  // By the key and not by its value: the type allows an explicit `undefined`, which would leave the row without its `config`.
  for (const [key, why] of Object.entries(RESERVED)) {
    if (Object.hasOwn(extra ?? {}, key)) throw new Error(`record(): ${why} Nothing was recorded.`);
  }
  if (IS_BASELINE && !result.definitionLeftOut) {
    throw new Error(
      "EVAL_CONFIG=baseline: the session of this record was not started as a baseline, so nothing was recorded. The session itself" +
        " has already run. Unset EVAL_CONFIG for this test.",
    );
  }
  const { agentRun, measurementError } = result;
  const measured = measurementError === undefined;
  const own = owner.getStore();
  const nodeid = own?.nodeid ?? currentTest(label);
  if (own) own.fault ??= faultOfTrace(result);

  const outcome = deriveOutcome(data);

  const outDir = join(OUTPUTS, RUN_ID);
  mkdirSync(outDir, { recursive: true });
  const outputFile = join("outputs", RUN_ID, writeReply(outDir, slugify(label), result.text));

  const row = {
    schema: 1,
    run_id: RUN_ID,
    // Which vitest process wrote the row. `run_id` can be shared on purpose, this cannot (src/run-id.ts).
    invocation_id: INVOCATION_ID,
    // Whether that process also writes history.jsonl. eval:repeat and eval:benchmark replace the reporters.
    history: process.env[HISTORY_ENV] === "1",
    git_sha: GIT_SHA,
    dirty: DIRTY,
    config: EVAL_CONFIG,
    // Which models produced this row. `model` is the resolved per-run value, so an
    // `EVAL_MODEL=... pnpm eval:repeat` probe stays distinguishable from the default series it
    // gets appended next to; `judge_model` is the config default, which is exact while
    // src/dsl/case.ts remains the only llmJudge caller (it passes no override).
    model: result.model,
    judge_model: EVAL_JUDGE_MODEL,
    // The reasoning effort ASKED for (absent = the SDK's default for that model, which is what every
    // row before this field was taken at). Same grouping hazard as `model` and `skill_refs`: an
    // `EVAL_EFFORT=xhigh` probe lands in this same append-only file, and a rate that pools two effort
    // levels is not a rate. Note the SDK silently downgrades an unsupported level, so this records the
    // request, not the confirmed setting.
    effort: result.effort,
    // What really ran, by the run's own evidence: the model on the answers, the effort the CLI reported after any
    // downgrade, the CLI. Absent where there was no evidence, and on every row before 2026-12-24.
    model_used: result.modelUsed,
    effort_used: result.effortUsed,
    cli_version: result.cliVersion,
    // Set on a row of a real agent; without it the agent tier injected the definition into a session. Such rows never
    // share a rate with the others (`skillEnvironment` in stats.ts).
    agent_run: agentRun ? "subagent" : undefined,
    agent_type: agentRun?.type,
    agent_id: agentRun?.id,
    declared_model: agentRun?.declared.model,
    declared_effort: agentRun?.declared.effort,
    // In the context from the start and confirmed against `plugins_digest`; such a skill needs no Skill call.
    skills_preloaded: agentRun?.preloaded,
    // EVAL_SKILL_REFS as it stood: whether the skill tier was to inject a skill's references/ beside its SKILL.md.
    // Recorded for the same reason `model` is — those are two different measurements for the skills
    // that ship a references/ directory (fastify injects 177,440 chars against SKILL.md's 4,574). It is written on
    // every row, also where it changes nothing: on a baseline, in the other tiers, for a skill without references. What it
    // meant for a row is for the reader to say (payload.ts). Rows from before the field have none, and that stands
    // for neither value: the references went in by default then, but not in one arm of the first A/B.
    skill_refs: EVAL_SKILL_REFS,
    // How many reference files the injected skill had, by the files the session was given and with either value of the
    // flag. 0: the flag could change nothing. Absent where no skill was injected, where they could not be counted, and
    // on rows from before the field.
    skill_ref_files: result.skillRefFiles,
    // Which revision of the plugins: `git_sha` names the harness, and EVAL_PLUGINS_DIR can point elsewhere.
    plugins_digest: pluginsDigest(),
    // How the plugins' skills reached the session, how much room their list was to get, and whether every
    // description was confirmed in the session's own transcript (src/runtime/skill-listing.ts). Absent on a
    // session that was given no skills, and on every row before 2026-12-24. The first compares with its like, the
    // second reads as unknown and compares with nothing; `session_id` and the tier tell them apart
    // (`skillEnvironment` in stats.ts).
    skill_source: result.skillSource,
    skill_listing_mode: result.skillListing?.mode,
    skill_listing_visibility: result.skillListing?.visibility,
    skill_listing_gaps: result.skillListing?.gaps.length ? result.skillListing.gaps : undefined,
    // The very list, as a hash of its text: `partial` alone does not say which descriptions were there.
    skill_listing_id: result.skillListing?.id,
    session_id: result.sessionId,
    nodeid,
    label,
    outcome,
    // HOW the session ended, which the row could not express before. `outcome` alone conflates a
    // content failure with a run that never produced content: a turn-cap end, a refusal by the model.
    // `runClaude` already classifies this (runtime/session-end.ts) and it was being thrown away,
    // so nothing downstream could tell a truncated answer from a bad one — the ledger had to be
    // cross-read against durations and tool counts by hand. Note `is_error: true` is NORMAL and
    // PASSING for a negative activation case, which is designed to run to the cap; it is a
    // description of the ending, not a verdict.
    is_error: result.isError,
    error_subtype: result.errorSubtype,
    // Present only when the judge gave no verdict. `outcome` is false then, but the row is not a red:
    // every rate leaves it out (`isUnscored` in stats.ts).
    judge_error: judgeError,
    // The same for a run that measured nothing, and why. What it cost is in `metrics`, what it said in `output_file`.
    measurement_error: measurementError,
    // Beside it, where a field of the answer names the API as the cause: HTTP status and kind, as far as they are known.
    api_error: result.apiError,
    judge_calls: judgeCalls,
    score: verdict?.score,
    threshold,
    practices: verdict?.results ?? [],
    grounded,
    num_turns: result.numTurns,
    metrics: result.metrics,
    // What a run did that could not be measured is not known, so its row has no lists: an empty one says "did not".
    trace: measured && {
      tools: result.toolsUsed,
      subagents: result.subagents,
      // Four facts, not one: a refused call is not a skill that was used, and neither is a file that was read.
      // Older rows have a single `skills`, which held the CALLS.
      skills_attempted: result.skillsAttempted,
      skills_loaded: result.skillsLoaded,
      skills_failed: result.skillsFailed,
      skill_files_read: result.skillFilesRead,
      reads: result.filesRead,
    },
    output_file: outputFile,
    ...extra,
  };

  mkdirSync(RESULTS_DIR, { recursive: true });
  appendFileSync(RECORDS, JSON.stringify(row) + "\n");
}
