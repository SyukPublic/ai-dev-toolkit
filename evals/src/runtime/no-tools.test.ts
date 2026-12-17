/**
 * A session that is granted no tools must HAVE none. Pinned at the SDK boundary, because the failure is
 * silent: `allowedTools: []` looks like "no tools" and, under bypassPermissions, means all of them.
 */

import { beforeEach, expect, test, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));

import { runClaude } from "./run-claude.js";

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async function* () {
    yield { type: "result", subtype: "success", result: "ok", num_turns: 1 };
  });
});

const sentOptions = () => query.mock.calls[0][0].options;

test("no grant: the session starts without any tool (skill tier, LLM judge)", async () => {
  await runClaude("prompt");
  expect(sentOptions().tools).toEqual([]);
  query.mockClear();
  await runClaude("prompt", { allowedTools: [] });
  expect(sentOptions().tools).toEqual([]);
});

test("a grant leaves the tool set alone: the tool tiers guard it with disallowedTools", async () => {
  await runClaude("prompt", { allowedTools: ["Read", "Skill"], disallowedTools: ["Bash"] });
  expect(sentOptions()).not.toHaveProperty("tools");
  expect(sentOptions().disallowedTools).toEqual(["Bash"]);
});
