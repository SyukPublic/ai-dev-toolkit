/**
 * Pins the tool blocklist, and what a real agent is run with. Free — no model, no session.
 *
 * It exists because the blocklist is a DENYLIST OF NAMES and its failure mode is silence: a tool
 * that runs commands but is not named here is simply allowed, and nothing anywhere says so. That
 * is not hypothetical — `Bash` was blocked while `Monitor` (a `command` runner "in the same shell
 * environment as Bash") was not, and a workflow-tier session used it to write eleven real files
 * into the assembled workspace.
 *
 * So the assertions below are deliberately about CATEGORIES rather than about a snapshot of the
 * array: every tool that can run a command, write a file, or reach outside the process must be
 * blocked in BOTH tiers, and the two tiers must not drift apart.
 */

import { test, expect } from "vitest";
import { MUTATING_TOOLS, WORKFLOW_ALLOWED_TOOLS, WORKFLOW_DISALLOWED_TOOLS, agentSettings, parseAgentRun } from "./config.js";

const EXECUTES = ["Bash", "PowerShell", "Monitor"];
const WRITES = ["Write", "Edit", "MultiEdit", "NotebookEdit"];
const ESCAPES = ["Artifact", "SendMessage", "Workflow", "RemoteTrigger", "CronCreate"];

test("every tool that runs a command is blocked in both tiers", () => {
  for (const tool of EXECUTES) {
    expect(WORKFLOW_DISALLOWED_TOOLS, `workflow tier allows ${tool}`).toContain(tool);
    expect(MUTATING_TOOLS, `agent tier allows ${tool}`).toContain(tool);
  }
});

test("every tool that writes a file is blocked in both tiers", () => {
  for (const tool of WRITES) {
    expect(WORKFLOW_DISALLOWED_TOOLS, `workflow tier allows ${tool}`).toContain(tool);
    expect(MUTATING_TOOLS, `agent tier allows ${tool}`).toContain(tool);
  }
});

test("every tool that reaches outside the process is blocked in both tiers", () => {
  for (const tool of ESCAPES) {
    expect(WORKFLOW_DISALLOWED_TOOLS, `workflow tier allows ${tool}`).toContain(tool);
    expect(MUTATING_TOOLS, `agent tier allows ${tool}`).toContain(tool);
  }
});

test("the two tiers block the same set — neither may drift", () => {
  expect([...WORKFLOW_DISALLOWED_TOOLS].sort()).toEqual([...MUTATING_TOOLS].sort());
});

test("the workflow allow-list never names a blocked tool", () => {
  // The allow-list is inert under bypassPermissions, so this cannot protect anything on its own —
  // but an allow-list contradicting the blocklist is a statement of intent that has gone wrong.
  for (const tool of WORKFLOW_ALLOWED_TOOLS) {
    expect(WORKFLOW_DISALLOWED_TOOLS, `${tool} is both allowed and blocked`).not.toContain(tool);
  }
});

test("researcher's method survives the blocklist — WebSearch and WebFetch stay available", () => {
  // The one place over-blocking would silently destroy a suite instead of protecting it.
  for (const tool of ["WebSearch", "WebFetch"]) {
    expect(MUTATING_TOOLS, `agent tier blocks ${tool}`).not.toContain(tool);
    expect(WORKFLOW_DISALLOWED_TOOLS, `workflow tier blocks ${tool}`).not.toContain(tool);
  }
});

test("EVAL_AGENT_RUN: the default is the old mode, and what cannot be a real agent is refused", () => {
  expect([undefined, "", "injected", "subagent"].map((v) => parseAgentRun({ EVAL_AGENT_RUN: v }))).toEqual([
    "injected", "injected", "injected", "subagent",
  ]);
  expect(() => parseAgentRun({ EVAL_AGENT_RUN: "real" })).toThrow(/"injected" or "subagent", not "real"/);
  expect(() => parseAgentRun({ EVAL_AGENT_RUN: "subagent", EVAL_CONFIG: "baseline" })).toThrow(/no baseline/);
  expect(() => parseAgentRun({ EVAL_AGENT_RUN: "subagent", EVAL_BACKEND: "openrouter" })).toThrow(/openrouter/);
  expect(parseAgentRun({ EVAL_CONFIG: "baseline" })).toBe("injected");
});

test("a real agent runs as it declares, under a full model ID, unless told otherwise", () => {
  const settings = (declared: object, override = {}) => {
    const { model, effort, env } = agentSettings(declared, override);
    return [model, effort, env.ANTHROPIC_DEFAULT_OPUS_MODEL, env.ANTHROPIC_DEFAULT_SONNET_MODEL, env.CLAUDE_CODE_EFFORT_LEVEL];
  };
  const [opus, sonnet] = ["claude-opus-5-6", "claude-sonnet-5-6"];
  expect(settings({ model: "opus", effort: "xhigh" })).toEqual([opus, "xhigh", opus, sonnet, undefined]);
  expect(settings({ model: "sonnet" })).toEqual([sonnet, "medium", opus, sonnet, undefined]);
  expect(settings({ model: "claude-y", effort: "low" })).toEqual(["claude-y", "low", opus, sonnet, undefined]);
  expect(settings({ model: "opus", effort: "xhigh" }, { model: "claude-y", effort: "low" })).toEqual(["claude-y", "low", "claude-y", sonnet, "low"]);

  // Each of these would spend a session on something nobody could tell from what was asked for.
  expect(() => settings({ model: "haiku" })).toThrow(/no full ID/);
  expect(() => settings({})).toThrow(/no full ID/);
  expect(() => settings({ model: "claude-y" }, { model: "claude-z" })).toThrow(/cannot replace/);
  expect(() => settings({ model: "opus", effort: "high" }, { model: "claude-haiku-4-5" })).toThrow(/no effort setting/);
});
