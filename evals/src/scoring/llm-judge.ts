/**
 * LLM Message Pattern judge, on the subscription. Binary PASS/FAIL per practice, PASS only with
 * a verbatim evidence quote. The judge defaults to a stronger family than the task to soften
 * single-model self-preference; the structural mitigations (blind + binary + verbatim) do the
 * rest, since on a shared subscription the families overlap.
 */

import { EVAL_JUDGE_MODEL } from "../config.js";
import { runContent } from "../runtime/dispatch.js";
import { REFUSAL } from "../runtime/session-end.js";

const JUDGE_RUBRIC =
  "You are a strict, blind evaluator. Given an OUTPUT and a list of PRACTICES, judge each " +
  "practice independently.\n" +
  "Rules: (1) exactly PASS or FAIL per practice, no scales. (2) PASS only when a direct " +
  "verbatim quote from the OUTPUT is evidence the practice was met — a keyword is not " +
  "evidence. (3) Reply with ONLY minified JSON:\n" +
  '{"results":[{"practice":"<text>","passed":true,"evidence":"<verbatim quote>"}]}';

export interface Verdict {
  results: { practice: string; passed: boolean; evidence: string }[];
  passed: number;
  total: number;
  score: number;
  /** Sessions the judge took: 2 when the first reply could not be read. */
  calls: number;
}

/**
 * The judge gave no verdict: its reply could not be read. That says nothing about the output under
 * judgement, so the row is neither a pass nor a fail (`judge_error` in record.ts, `isUnscored` in
 * stats.ts).
 *
 * The one cause reproduced so far: a complete verdict whose JSON lacks its last `}`. Judging the five
 * recorded outputs that had lost their verdict ten times each, 6 of 50 replies were unreadable, all on one
 * output; 0 of 50 since the judge session really has no tools (see `noToolsOption`). Why the other four
 * rows lost theirs is unknown, which is why the message keeps the beginning and the end of the reply.
 */
export class JudgeError extends Error {
  override name = "JudgeError";
}

const JUDGE_ATTEMPTS = 2;

interface JudgeRow {
  practice?: unknown;
  passed?: unknown;
  evidence?: unknown;
}

/** The beginning and the end of a reply, for the message of an error. */
const shown = (text: string): string => (text.length > 400 ? `${text.slice(0, 200)} [...] ${text.slice(-200)}` : text);

function parseVerdict(text: string): JudgeRow[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const fail = (why: string) => new JudgeError(`${why}: ${shown(text)}`);
  if (start === -1 || end === -1 || end < start) throw fail("judge returned no JSON");
  let obj: { results?: unknown };
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    throw fail(`judge returned unreadable JSON (${(e as Error).message})`);
  }
  if (!Array.isArray(obj.results)) throw fail("judge JSON missing results[]");
  return obj.results;
}

/**
 * Bind each judge row to the practice it actually judged, and return the CALLER's practice string
 * rather than the judge's echo of it.
 *
 * The rubric asks the judge to echo the practice text back, but the PRACTICES block is numbered,
 * and the judge sometimes echoes the number instead ("1", "2", …). Records key per-practice stats
 * on this string, so a numeric echo silently forks one practice into two separate rows across
 * runs — `eval:repeat` then reports n/2 twice instead of n once, understating the sample without
 * any visible error (observed in run 20260802T194843).
 *
 * Binding order per row: exact practice text, then the 1-based list number, then the first still
 * unfilled slot in order. A practice the judge never returned counts as FAIL — silently dropping
 * it would divide by a smaller total and inflate the score.
 */
export function bindPractices(rows: JudgeRow[], practices: string[]): Verdict["results"] {
  const indexByText = new Map(practices.map((p, i) => [p.trim(), i]));
  const bound: (JudgeRow | undefined)[] = practices.map(() => undefined);
  const unbound: JudgeRow[] = [];

  for (const row of rows) {
    const echo = String(row.practice ?? "").trim();
    let idx = indexByText.get(echo);
    if (idx === undefined) {
      const asNumber = /^(\d+)[.)]?$/.exec(echo);
      if (asNumber) {
        const i = Number(asNumber[1]) - 1;
        if (i >= 0 && i < practices.length) idx = i;
      }
    }
    if (idx === undefined || bound[idx] !== undefined) unbound.push(row);
    else bound[idx] = row;
  }

  for (let i = 0, u = 0; i < bound.length && u < unbound.length; i++) {
    if (bound[i] === undefined) bound[i] = unbound[u++];
  }

  return practices.map((practice, i) => ({
    practice,
    passed: bound[i]?.passed === true,
    evidence: String(bound[i]?.evidence ?? ""),
  }));
}

/** Judge an output against a list of practices. Model defaults to the stronger judge family. */
export async function llmJudge(output: string, practices: string[], model = EVAL_JUDGE_MODEL): Promise<Verdict> {
  const listed = practices.map((p, i) => `${i + 1}. ${p}`).join("\n");
  const prompt = `${JUDGE_RUBRIC}\n\n## PRACTICES\n${listed}\n\n## OUTPUT\n${output}\n\nReturn the JSON now.`;
  // maxTurns 3, not 1: with no tools the judge normally answers in ONE turn, but the SDK
  // occasionally burns the first turn (empty/continuation output), and a cap of 1 then dies as
  // "Reached maximum number of turns (1)" — a transient that has hit twice in a single full run
  // (see evals/INSIGHTS.md 2026-07-09/11). Extra turns only ever run in exactly those cases, and
  // an in-session continuation is cheaper than an external retry (the prompt embeds the whole
  // OUTPUT under judgement). allowedTools stays [], which gives the session no tools at all.
  const ask = async () => {
    const { text, errorSubtype, measurementError } = await runContent(prompt, { allowedTools: [], maxTurns: 3, model });
    if (measurementError !== undefined) {
      const why = `the judge gave no answer: ${measurementError}`;
      throw text ? new JudgeError(why) : new Error(why); // one that broke off without a word is not asked again
    }
    // Before the text is read: what a judge wrote before it refused can look like a whole verdict, and is none.
    if (errorSubtype === REFUSAL) throw new JudgeError(`the judge refused: ${shown(text) || "without a word"}`);
    try {
      return parseVerdict(text);
    } catch (e) {
      // The limit is the reason then. The CLI's own sentence on it, which used to stand in the text, no longer does.
      if (e instanceof JudgeError && errorSubtype !== undefined) e.message += ` (${errorSubtype})`;
      throw e;
    }
  };
  // Only a reply WITHOUT a verdict is asked again (unreadable, refused, broken off half-way), never an unwelcome one: a retry that
  // could see the verdict would pick the better of two.
  let rows: JudgeRow[] | undefined;
  let calls = 0;
  while (rows === undefined) {
    calls++;
    try {
      rows = await ask();
    } catch (e) {
      if (e instanceof Error) Object.assign(e, { calls }); // a session that failed was one as well
      if (!(e instanceof JudgeError) || calls >= JUDGE_ATTEMPTS) throw e;
    }
  }
  const results = bindPractices(rows, practices);
  const total = results.length || 1;
  const passed = results.filter((r) => r.passed).length;
  return { results, passed, total, score: passed / total, calls };
}
