/**
 * The history ledger: one line per eval test, with its vitest state, in results/history.jsonl. `eval:compare` is its
 * only reader. Nothing here calls a model.
 *
 * What it stores is the VITEST STATE, which is not the measured outcome: an `indicative` activation miss is a vitest
 * `pass` (deliberately non-blocking) while its record is `outcome: false`. Outcomes are read from records.jsonl. This
 * ledger's value is what the other one cannot say: that a case ran, or was to run, and left no record.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { RESULTS_DIR } from "./artifacts/paths.js";
import type { HistoryRow } from "./records/unscored.js";
import { HISTORY_ENV, currentInvocationId, currentRunId } from "./run-id.js";

function gitSha(): string {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim();
    return dirty ? `${sha}-dirty` : sha;
  } catch {
    return "unknown";
  }
}

export interface TaskLike {
  name?: string;
  mode?: string;
  result?: { state?: string; errors?: unknown[] };
  meta?: { leavesRecord?: boolean };
  tasks?: TaskLike[];
}

/**
 * What became of every test of a run. Leaf tests only: a `describe` block has a state too, and suite names in the
 * ledger once read as cases that never ran.
 *
 * Vitest says "skipped" of three things, and only one is meant here. With `-t` it marks every test that does not match:
 * left out. When a hook before the tests fails it marks all of them: they were to run and have no result. What is left
 * was skipped on purpose.
 */
export function historyRows(files: TaskLike[], pattern?: RegExp): Pick<HistoryRow, "nodeid" | "outcome" | "leaves_record">[] {
  const rows: ReturnType<typeof historyRows> = [];
  const walk = (task: TaskLike, file: string, suites: string[], broken: boolean): void => {
    const names = [...suites, task.name ?? "?"];
    if (task.tasks) return task.tasks.forEach((t) => walk(t, file, names, broken || Boolean(task.result?.errors?.length)));
    const state = task.result?.state;
    const skipped = state === "skip" || state === "todo" ? state : task.mode === "skip" || task.mode === "todo" ? task.mode : undefined;
    if (skipped && pattern && !names.join(" ").match(pattern)) return;
    rows.push({
      nodeid: [file, ...names].join(" > "),
      // "none": it was to run and has no result, because a hook before it failed or the run was stopped.
      outcome: skipped && broken ? "none" : skipped ?? (state === "pass" || state === "fail" ? state : "none"),
      ...(task.meta?.leavesRecord ? { leaves_record: true as const } : {}),
    });
  };
  for (const f of files) {
    const file = f.name ?? "?";
    if (!f.tasks?.length && f.result?.state === "fail") rows.push({ nodeid: file, outcome: "none" }); // did not load
    f.tasks?.forEach((t) => walk(t, file, [], Boolean(f.result?.errors?.length)));
  }
  return rows;
}

export default class TrendReporter {
  private sha = gitSha();
  private pattern?: RegExp;

  /** Before the workers are forked, so every record can say whether this ledger is written as well. */
  onInit(ctx?: { config?: { testNamePattern?: RegExp } }): void {
    this.pattern = ctx?.config?.testNamePattern;
    process.env[HISTORY_ENV] = "1";
  }

  onFinished(files: TaskLike[] = []): void {
    // The ids are read here and not on construction, which is before they are stamped (global-setup.ts).
    const ids = { run_id: currentRunId(), invocation_id: currentInvocationId() };
    const rows: HistoryRow[] = historyRows(files, this.pattern).map((row) => ({ ...ids, git_sha: this.sha, ...row }));
    if (!rows.length) return;
    mkdirSync(RESULTS_DIR, { recursive: true });
    appendFileSync(join(RESULTS_DIR, "history.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  }
}
