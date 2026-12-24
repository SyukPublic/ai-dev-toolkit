/**
 * Two ids for one vitest process, stamped once in the main process (global-setup.ts) and read by every writer.
 *
 *   run_id         what a run is CALLED. A caller may choose it with EVAL_RUN_ID and give several processes the same
 *                  one on purpose, so it can name a group and proves nothing about who wrote a row.
 *   invocation_id  WHICH process wrote a row. Always generated, never inherited, never shared. "My own rows" and "the
 *                  two ledgers of one run" are decided by it alone, whatever the ids look like.
 *
 * Without EVAL_RUN_ID the two are equal.
 *
 * Why it matters (measured 2026-12-24 on 1333 runs). The id used to be the time to the second: 8 ids were shared by
 * parallel processes, which mixed 87 rows and overwrote their reply files. And the history ledger read the id before
 * it was stamped and made up its own, mostly a second earlier, for 222 of 320 runs, so that a case recorded under the
 * other id looked like one without a record. Before that, every WORKER stamped an id, and one `pnpm eval` had several.
 */

import { randomBytes } from "node:crypto";

export const RUN_ID_ENV = "EVAL_RUN_ID";
export const INVOCATION_ID_ENV = "EVAL_INVOCATION_ID";
/** How `runVitestOnce` tells a child which invocation it is. The child takes it and removes it from its environment. */
export const HANDED_ID_ENV = "EVAL_HANDED_INVOCATION_ID";
/** Set by TrendReporter while it is in use: the run also writes history.jsonl. */
export const HISTORY_ENV = "EVAL_HISTORY";

/**
 * `20261224T125036-3f9a1c82d7e04b65`: the second it was made in, which sorts and which `runStart` reads, and 64 random
 * bits. Within one second the order means nothing.
 */
export function newRunId(date: Date = new Date()): string {
  return `${date.toISOString().replace(/[-:]/g, "").replace(/\..+/, "")}-${randomBytes(8).toString("hex")}`;
}

/** Stamp both ids. For the main process of a vitest run, before a worker is forked. */
export function stampIds(env: NodeJS.ProcessEnv = process.env): void {
  // Not `??=`: an id that is already there belongs to a vitest this one was started from.
  env[INVOCATION_ID_ENV] = env[HANDED_ID_ENV] || newRunId();
  delete env[HANDED_ID_ENV];
  env[RUN_ID_ENV] ||= env[INVOCATION_ID_ENV];
}

/**
 * The ids of this run. Outside a configured vitest run (a one-off script) the first call makes them up and they stay:
 * a missing id must never be the reason a session's measurement is lost.
 */
export const currentInvocationId = (): string => (process.env[INVOCATION_ID_ENV] ||= newRunId());
export const currentRunId = (): string => (process.env[RUN_ID_ENV] ||= currentInvocationId());
