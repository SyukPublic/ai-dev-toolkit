/**
 * Why a case of a run has no score. Two ledgers answer together: records.jsonl has what was measured, history.jsonl
 * what vitest saw. What they can prove is that a case FAILED WITHOUT A RECORD: the test had said that it leaves one,
 * vitest saw it fail, and the same process (`invocation_id`, see run-id.ts) saved none. They do not prove at which step:
 * the session may have died, and just as well a finished verdict may not have been written. Everything else is named
 * for what it is, or reported as not known.
 */

import path from "node:path";
import { EVALS_DIR } from "../artifacts/paths.js";
import { isUnscored, type EvalRecord } from "./stats.js";

/** One line of results/history.jsonl. */
export interface HistoryRow {
  run_id: string;
  /** Absent on older rows. Their run_id may not be the one the records of the same run carry. */
  invocation_id?: string;
  git_sha: string;
  /** File, suites and name of the test, the file relative to `evals/`. Older rows leave out the suites. */
  nodeid: string;
  outcome: "pass" | "fail" | "skip" | "todo" | "none";
  /** The test announced that it ends with record() (`recordedTest`). */
  leaves_record?: true;
}

export interface Unscored {
  /** Failed, was to leave a record, and left none. Not known at which step, so it may have been scored. */
  failed: string[];
  /** Recorded, but without a verdict: the judge gave none, or the run could not be measured. */
  judge: string[];
  /** Skipped or to do, on purpose. */
  skipped: string[];
  /** Without a record, and the reason is not proven: what is known → the cases. */
  unclear: Record<string, string[]>;
  /** What the ledgers cannot say of the run, or of a process in it. */
  unknown: string[];
}

const fileOf = (nodeid: string): string => nodeid.split(" > ")[0];
const isEval = (h: HistoryRow): boolean => fileOf(h.nodeid).endsWith(".eval.ts");
const isSkipped = ({ outcome }: HistoryRow): boolean => outcome === "skip" || outcome === "todo";
/**
 * One name of a test for both ledgers: its file relative to `evals/`, with forward slashes, then its suites and its own
 * name word for word, where a backslash is a character like any other. Each ledger has its own way to write the file,
 * and a file not written that way, or not under this `evals/`, has no such name: undefined. Guessing takes one file for
 * another, or finds none and calls a recorded case lost.
 *
 * A record has the absolute path, as the system it was written on has it. `E:/x` is a relative name to Linux, and to
 * Windows `/x` is on whatever drive is the current one, so a ledger of the other system is recognised by its form.
 */
export function recordKey(nodeid: string, evalsDir = EVALS_DIR, p: typeof path.posix = path): string | undefined {
  const [file, ...names] = nodeid.split(" > ");
  if (!(p.sep === "\\" ? /^([a-z]:[\\/]|[\\/]{2})/i : /^\/(?!\/)/).test(file)) return undefined;
  const parts = p.relative(evalsDir, file).split(p.sep);
  return parts[0] === ".." || p.isAbsolute(parts.join(p.sep)) ? undefined : [parts.join("/"), ...names].join(" > ");
}

/**
 * The history has the path relative to `evals/` in its plain form on every system: names with one forward slash between
 * them. For a file in its root vitest writes no other, so any other is refused and not made plain: `d/..` leads elsewhere
 * when `d` is a link, and `E:x` depends on the current folder of that drive.
 */
export function historyKey(nodeid: string): string | undefined {
  const file = fileOf(nodeid);
  const plain = !/\\|^[a-z]:/i.test(file) && file.split("/").every((name) => name !== "" && name !== "." && name !== "..");
  return plain ? nodeid : undefined;
}

/**
 * What in the paths of one process speaks against matching its two ledgers, or undefined. `history` is all it wrote, for
 * vitest names every file it ran: a record of a file that is not there shows that the ledgers name files differently, as
 * they do when vitest ran with another root than `evals/`.
 *
 * That none is missing does not prove the same root. From `evals/plugins` the history has `plugins/p/x.eval.ts` for
 * `evals/plugins/plugins/p/x.eval.ts`, and a record of `evals/plugins/p/x.eval.ts` is taken for one of that file.
 */
function mismatch(own: EvalRecord[], history: HistoryRow[], keyOf: (nodeid: string) => string | undefined): string | undefined {
  const odd = history.find((h) => isEval(h) && !historyKey(h.nodeid));
  if (odd) return `has "${fileOf(odd.nodeid)}" in its history, which is not a plain path relative to evals/`;
  const files = new Set(history.map((h) => fileOf(h.nodeid)));
  for (const { nodeid } of own) {
    const key = keyOf(nodeid);
    if (!key) return `has a record of "${fileOf(nodeid)}", which is not a path in this evals/ (perhaps of another checkout or another system)`;
    if (!files.has(fileOf(key))) {
      return `has a record of "${fileOf(key)}", which is not in its history (perhaps vitest ran with another root than evals/, or the ledgers do not belong together)`;
    }
  }
  return undefined;
}

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) out.set(key(x), [...(out.get(key(x)) ?? []), x]);
  return out;
}

const REASONS = {
  silent: "failed and left no record; the test does not say that it leaves one",
  passed: "passed, was to leave a record and left none",
  none: "has no result in vitest: a hook before it failed, its file did not load, or the run was stopped",
};

/** `rows` and `history` are those of one run. */
export function unscored(rows: EvalRecord[], history: HistoryRow[], keyOf = (nodeid: string) => recordKey(nodeid)): Unscored {
  const out: Unscored = { failed: [], judge: rows.filter(isUnscored).map((r) => r.nodeid), skipped: [], unclear: {}, unknown: [] };
  const evals = history.filter(isEval);
  const unclear = (why: string, nodeid: string) => (out.unclear[why] ??= []).push(nodeid);

  if ([...rows, ...evals].some((x) => !x.invocation_id)) {
    out.unknown.push("older rows: their two ledgers are not known to share the run id");
  }
  const invocations = new Set([...rows, ...evals].flatMap((x) => x.invocation_id ?? []));
  for (const id of invocations) {
    const own = rows.filter((r) => r.invocation_id === id);
    const seen = evals.filter((h) => h.invocation_id === id);
    if (!seen.length) {
      out.unknown.push(
        own.some((r) => r.history)
          ? `${id} has no history although it was to write one: vitest did not get to the end of the run, or not yet`
          : `${id} ran without the history reporter (eval:repeat, eval:benchmark, or --reporter)`,
      );
      continue;
    }
    const why = mismatch(own, history.filter((h) => h.invocation_id === id), keyOf);
    if (why) {
      out.unknown.push(`${id} ${why}: its two ledgers are not matched`);
      // What one ledger says by itself still holds: the judge's failures above, and here what vitest was told to skip.
      out.skipped.push(...seen.filter(isSkipped).map((h) => h.nodeid));
      continue;
    }
    const keys = own.map((r) => keyOf(r.nodeid));
    for (const [key, tests] of groupBy(seen, (h) => historyKey(h.nodeid)!)) {
      const [{ nodeid }] = tests;
      const recorded = keys.filter((k) => k === key).length;
      if (recorded >= tests.length) continue;
      if (recorded) {
        unclear(`${tests.length} tests have this name and ${recorded} left a record: not known which`, nodeid);
        continue;
      }
      for (const test of tests) {
        const { outcome, leaves_record } = test;
        if (isSkipped(test)) out.skipped.push(nodeid);
        else if (outcome === "none") unclear(REASONS.none, nodeid);
        else if (outcome === "fail") leaves_record ? out.failed.push(nodeid) : unclear(REASONS.silent, nodeid);
        else if (leaves_record) unclear(REASONS.passed, nodeid);
        // A test that passed and never spoke of a record has none by design (sandbox-write.eval.ts).
      }
    }
  }
  return out;
}
