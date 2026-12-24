/**
 * Runs ONCE in the main process, before any test worker is forked. Its whole job is to stamp the ids of the run, so
 * that `record.ts` (in the workers) and the reporters (in the main process) agree on them. See `run-id.ts`.
 *
 * It does NOT run before the config is loaded: a reporter is constructed, and its `onInit` called, before this. So a
 * reporter reads the ids when the run is over.
 */

import { stampIds } from "./run-id.js";

export default function setup(): void {
  stampIds();
}
