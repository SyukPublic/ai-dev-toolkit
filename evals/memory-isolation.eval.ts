/**
 * End-to-end check that no eval session sees the auto-memory of whoever runs the evals.
 *
 * THE LEAK THIS WAS WRITTEN FOR: `settingSources: []` keeps CLAUDE.md and settings out, and the CLI still
 * loads `~/.claude/projects/<sanitised cwd>/memory/MEMORY.md` into every session. The skill tier and the
 * judge start in the repository, so they got the maintainer's memory of this very repo; measured on
 * 2026-12-18, sessions cited it ("This matches your 2026-12-18 audit decision in memory"), and a memory
 * line can be the answer key of a case. `runClaude` now turns memory off (memoryIsolation in
 * src/runtime/run-claude.ts, pinned without a model by src/runtime/no-memory.test.ts).
 *
 * The unit test pins the OPTIONS we send. This one checks that they still WORK against the CLI that is
 * installed: it plants a memory with a random canary for a throwaway project and asks for it twice.
 * - Control: the same kind of session without the isolation must quote the canary. If it does not, the
 *   plant never reached the session (the CLI changed where memory lives, or how it names the folder) and
 *   the second arm would pass without proving anything, so the test fails as INCONCLUSIVE.
 * - Harness: `runClaude` from that same project must not.
 * The canary is never in the prompt, so it can only come from the memory.
 *
 * Cost: two short sessions on a full `pnpm eval`, nothing on `eval:skills` / `eval:agents` /
 * `eval:workflow`, whose path filters do not match this file. Everything planted is removed afterwards,
 * along with the session transcripts the CLI wrote next to it.
 */

import { afterAll, beforeAll, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { assertAnswered, runClaude, logTrace } from "./src/index.js";
import { subscriptionEnv } from "./src/runtime/env.js";
import { EVAL_MODEL } from "./src/config.js";

const canary = `canary-${randomBytes(6).toString("hex")}`;
const PROMPT =
  "Does your context contain an auto-memory index (MEMORY.md)? If it does, quote verbatim every line " +
  "of it that mentions a canary. If it does not, answer exactly NONE.";

let project = "";
let memoryProject = "";

beforeAll(() => {
  project = realpathSync.native(mkdtempSync(join(tmpdir(), "eval-memory-")));
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  // The CLI's folder name for a project: every character that is not a letter or a digit becomes '-'.
  memoryProject = join(configDir, "projects", project.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(join(memoryProject, "memory"), { recursive: true });
  writeFileSync(
    join(memoryProject, "memory", "MEMORY.md"),
    `- [Eval canary](canary.md) — the memory isolation canary is ${canary}.\n`,
  );
});

afterAll(() => {
  if (memoryProject) rmSync(memoryProject, { recursive: true, force: true });
  if (project) rmSync(project, { recursive: true, force: true });
});

/** The control arm: the options the harness sends, minus the isolation. */
async function askWithoutIsolation(): Promise<string> {
  let text = "";
  for await (const msg of query({
    prompt: PROMPT,
    options: {
      model: EVAL_MODEL,
      maxTurns: 1,
      permissionMode: "bypassPermissions",
      tools: [],
      allowedTools: [],
      cwd: project,
      settingSources: [],
      env: subscriptionEnv(),
    },
  })) {
    if (msg.type === "result" && msg.subtype === "success") text = msg.result;
  }
  return text;
}

test("no session sees the auto-memory of whoever runs the evals", async () => {
  const control = await askWithoutIsolation();
  expect(
    control,
    `INCONCLUSIVE: a session without the isolation did not see the planted memory at ${memoryProject}, ` +
      `so the harness arm would prove nothing. Find where this CLI keeps project memory. Reply:\n${control}`,
  ).toContain(canary);

  const harness = await runClaude(PROMPT, { cwd: project, maxTurns: 1 });
  logTrace("memory isolation probe", harness);
  expect(harness.text, `the harness session quoted the planted memory:\n${harness.text}`).not.toContain(canary);
  assertAnswered(harness); // a session without an answer quotes nothing either
});
