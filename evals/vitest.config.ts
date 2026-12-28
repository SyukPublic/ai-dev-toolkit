import { defineConfig } from "vitest/config";
import DefaultReporter from "./src/default-reporter.js";
import TrendReporter from "./src/trend-reporter.js";
import ActivationReporter from "./src/activation-reporter.js";

export default defineConfig({
  test: {
    // Stamps the ids of the run once in the main process before workers fork, so records.jsonl and
    // history.jsonl carry the same ones. See src/run-id.ts.
    globalSetup: ["./src/global-setup.ts"],
    // *.eval.ts = model-backed evals; src/**/*.test.ts = the pure stats unit tests.
    include: ["**/*.eval.ts", "src/**/*.test.ts"],
    // *-fixture: suites that src/ledgers.test.ts, src/temp-root.test.ts, src/vitest-list.test.ts and src/workspace.test.ts run in
    // processes of their own.
    exclude: ["**/node_modules/**", "workspace-template/**", "src/ledger-fixture/**", "src/temp-fixture/**", "src/list-fixture/**", "src/host-fixture/**"],
    // Real Claude sessions (and a subagent dispatch) are slow — give them room. 480s, not 240s:
    // a dispatch case runs a FULL nested architecture-reviewer session inside the main one, and
    // with a mandatory Gate verdict + full evidence-gathering that nested session alone can run
    // 60–130s+, which pushes a full `pnpm eval` run past a 240s ceiling (timeout, not a content
    // failure).
    //
    // Raised 480s -> 900s: a timeout is not a result, it is a LOST ROW. Measured on sonnet,
    // implementation-planner's control case ("plans against an approved spec") writes a full
    // development plan — phases, traceability matrix, per-phase disjoint scope — and runs up to
    // 540s. At 480s two of five runs recorded nothing at all, which reads in the summary as a
    // failing case rather than as missing data. The ceiling has to clear the slowest legitimate
    // case, not the median one.
    testTimeout: 900_000,
    hookTimeout: 480_000,
    // One session per test; a few files can run concurrently. Keep it modest to stay cheap.
    fileParallelism: true,
    // DefaultReporter is Vitest's own, made safe for `vitest list` (see the file for when it can go). TrendReporter writes
    // the history ledger; ActivationReporter prints the activation summary (read-only over records.jsonl). Neither of
    // the two calls a model, and neither can fail a run.
    reporters: [new DefaultReporter(), new TrendReporter(), new ActivationReporter()],
  },
});
