/**
 * No session may see the auto-memory of whoever runs the evals. Pinned at the SDK boundary, because the
 * failure is silent: `settingSources: []` looks like "nothing from disk", and the CLI still loads
 * `~/.claude/projects/<cwd>/memory/MEMORY.md` into the context. memory-isolation.eval.ts checks the
 * same thing end to end against a planted memory.
 */

import { afterEach, beforeEach, expect, test, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));

import { runClaude } from "./run-claude.js";

const savedKey = process.env.ANTHROPIC_API_KEY;

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async function* () {
    yield { type: "result", subtype: "success", result: "ok", num_turns: 1 };
  });
});

afterEach(() => {
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

const sentOptions = () => query.mock.calls[0][0].options;

const expectMemoryOff = () => {
  expect(sentOptions().settings).toMatchObject({ autoMemoryEnabled: false });
  expect(sentOptions().env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
};

test("the skill tier and the judge: no tools, started in the repo, memory off", async () => {
  await runClaude("prompt");
  expectMemoryOff();
});

test("the tool tiers: a grant, a workspace cwd and on-disk project settings do not bring memory back", async () => {
  await runClaude("prompt", {
    allowedTools: ["Read", "Skill"],
    disallowedTools: ["Bash"],
    cwd: "/tmp/eval-workspace",
    settingSources: ["project"],
  });
  expectMemoryOff();
});

// Under EVAL_BACKEND=openrouter the key is blanked on purpose (env.ts), so this one is about the default.
test.skipIf(process.env.EVAL_BACKEND === "openrouter")(
  "memory isolation keeps the subscription environment: no API key reaches the child",
  async () => {
    process.env.ANTHROPIC_API_KEY = "sk-test-not-a-key";
    await runClaude("prompt");
    expect(sentOptions().env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expectMemoryOff();
  },
);
