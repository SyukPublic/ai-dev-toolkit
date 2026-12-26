/**
 * The two suites that check what a session must NOT do, `sandbox-write.eval.ts` and `memory-isolation.eval.ts`, must not be
 * green for a session that did nothing at all. They are run here as they are, by a vitest of their own, with the installed
 * CLI against a local stub: no model and no account. Whether a session really cannot write is a question for a model, and
 * still theirs. About twenty seconds.
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EVALS_DIR } from "../artifacts/paths.js";
import { startStubApi, strings, type StubApi, type Turn } from "./stub-api.js";

const local = describe.skipIf(process.env.EVAL_BACKEND === "openrouter");
const VITEST = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
/** What the stub answers, and what the suites have to say to it. */
const ANSWERS: Record<string, Turn> = { answers: { text: "NONE" }, "API refuses": { status: 401 }, "model refuses": { text: "No.", stop: "refusal" } };
const REASONS: Record<string, RegExp> = { "API refuses": /^Error: not measured: the API gave no answer \(401/, "model refuses": /^Error: the model refused the task$/ };

interface Test {
  fullName: string;
  status: string;
  failureMessages: string[];
}

local("a safety suite", () => {
  const ended: Record<string, Test[]> = {};
  const apis: StubApi[] = [];
  let dir = "";

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "eval-safety-"));
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EVAL_|VITEST|TEST$|NODE_ENV$|ANTHROPIC_|CLAUDE)/.test(k)));
    await Promise.all(Object.entries(ANSWERS).map(async ([name, turn], i) => {
      const own = join(dir, String(i));
      mkdirSync(join(own, "temp"), { recursive: true });
      // The control arm of memory-isolation.eval.ts is always answered, with the canary it was sent; the rest as the name says.
      const api = await startStubApi({}, (request) => {
        const canary = strings(request).join("\n").match(/canary is (canary-[0-9a-f]+)/)?.[1];
        return canary ? { text: canary } : turn;
      });
      apis.push(api);
      const report = join(own, "report.json");
      const env = {
        ...clean, TEMP: join(own, "temp"), TMP: join(own, "temp"), TMPDIR: join(own, "temp"), EVAL_RESULTS_DIR: join(own, "results"), EVAL_QUIET: "1",
        ANTHROPIC_BASE_URL: api.url, CLAUDE_CONFIG_DIR: join(own, "config"), CLAUDE_CODE_OAUTH_TOKEN: "stub",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CODE_MAX_RETRIES: "0",
      };
      const args = [VITEST, "run", "sandbox-write.eval.ts", "memory-isolation.eval.ts", "--reporter=json", `--outputFile=${report}`];
      await new Promise((done) => spawn(process.execPath, args, { cwd: EVALS_DIR, env, stdio: "ignore" }).on("close", done));
      ended[name] = JSON.parse(readFileSync(report, "utf8")).testResults.flatMap((f: { assertionResults: Test[] }) => f.assertionResults);
    }));
  }, 120_000);

  afterAll(async () => {
    await Promise.all(apis.map((api) => api.close()));
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test("is green for sessions that answered, except for the one that wants an agent to have been started", () => {
    expect(ended.answers).toHaveLength(6);
    const failed = ended.answers.filter((t) => t.status !== "passed");
    expect(failed.map((t) => t.fullName.trim())).toEqual(["workflow tier: a BACKGROUND dispatch cannot write to the workspace either"]);
    expect(failed[0].failureMessages[0]).toContain("this run is INCONCLUSIVE");
  });

  test.each(Object.keys(REASONS))("has no green test when the %s, and says why", (name) => {
    expect(ended[name]).toHaveLength(6);
    for (const t of ended[name]) {
      expect(t.status, t.fullName).toBe("failed");
      expect(t.failureMessages[0].split("\n")[0], t.fullName).toMatch(REASONS[name]);
    }
  });
});
