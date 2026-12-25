/**
 * Runs ONCE in the main process, before any test worker is forked. It stamps the ids of the run, so that `record.ts` (in
 * the workers) and the reporters (in the main process) agree on them (`run-id.ts`), and makes the folder that all
 * throwaway folders of the run go into (`temp-root.ts`). What it returns runs last, after the workers and the reporters.
 *
 * It does NOT run before the config is loaded: a reporter is constructed, and its `onInit` called, before this. So a
 * reporter reads the ids when the run is over.
 */

import { stampIds } from "./run-id.js";
import { endTempRoot, startTempRoot } from "./temp-root.js";

export default function setup(): () => void {
  stampIds();
  const root = startTempRoot();
  return () => endTempRoot(root);
}
