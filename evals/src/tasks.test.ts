/**
 * What the tiers send to the SDK, without a session. The agent tier gives candidate and baseline the same
 * plugins the same way, each from the revision EVAL_PLUGINS_DIR names, and loads no settings in either.
 */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const query = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));

let root = "";

/** A revision of the plugins: one plugin, an agent that may start others and one that may not, and the skills named. */
function revision(name: string, skills: string[]): string {
  const plugin = join(root, name, "demo");
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
  mkdirSync(join(plugin, "agents"));
  writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "demo", version: "1.0.0" }));
  writeFileSync(join(plugin, "agents", "helper.md"), `---\nname: helper\ntools: Read, Skill\n---\n\nHelper of ${name}.\n`);
  writeFileSync(join(plugin, "agents", "lead.md"), "---\nname: lead\ntools: Read, Agent, Skill\n---\n\nLead.\n");
  for (const s of skills) {
    mkdirSync(join(plugin, "skills", s), { recursive: true });
    writeFileSync(join(plugin, "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: ${s} of ${name}\n---\n\n# ${s}\n`);
  }
  return join(root, name);
}

/** Load the harness afresh under this environment, run the agent tier once, return what the SDK was given. */
async function agentOptions(env: Record<string, string>, agent = "helper") {
  vi.resetModules();
  for (const [k, v] of Object.entries({ EVAL_QUIET: "1", ...env })) vi.stubEnv(k, v);
  const { agentTask } = await import("./tasks.js");
  const { evalPlugins, pluginsDigest } = await import("./workspace.js");
  query.mockClear();
  const result = await agentTask("prompt", agent);
  return { options: query.mock.calls[0][0].options, result, loaded: evalPlugins(), digest: pluginsDigest() };
}

beforeEach(() => {
  // The defaults, whatever the shell exports: every test here is about them, and the mock above stands in for this backend only.
  vi.stubEnv("EVAL_AGENT_RUN", "injected");
  vi.stubEnv("EVAL_BACKEND", "subscription");
  root = mkdtempSync(join(tmpdir(), "revisions-"));
  query.mockImplementation(async function* () {
    yield { type: "result", subtype: "success", result: "ok", num_turns: 1 };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

test("candidate and baseline differ in the injected definition and in nothing else", async () => {
  const plugins = revision("new", ["one", "two"]);
  const candidate = await agentOptions({ EVAL_PLUGINS_DIR: plugins, EVAL_CONFIG: "candidate" });
  const baseline = await agentOptions({ EVAL_PLUGINS_DIR: plugins, EVAL_CONFIG: "baseline" });
  expect(candidate.options.systemPrompt).toContain("Helper of new.");
  expect(baseline.options.systemPrompt).toBeUndefined();

  for (const { options, loaded, result } of [candidate, baseline]) {
    expect(options.plugins).toEqual(loaded.plugins);
    expect(options.plugins).toMatchObject([{ type: "local", skipMcpDiscovery: true }]);
    expect(options.plugins[0].path.startsWith(plugins)).toBe(false); // a throwaway copy, never the original
    expect(options.settingSources).toEqual([]);
    expect(loaded.skills.map((s) => s.name)).toEqual(["demo:one", "demo:two"]);
    // The mock writes no transcript, so the run has to say that nothing is confirmed.
    expect(result).toMatchObject({ skillSource: "plugins", skillListing: { mode: "full", visibility: "unknown" } });
  }
  // Paths apart, which are per process, and the hook, a function of each run: same tools, same limits, same environment.
  const same = ({ systemPrompt, plugins: _p, cwd: _c, env, hooks, ...rest }: any) =>
    ({ ...rest, hooks: Object.keys(hooks), limit: env.SLASH_COMMAND_TOOL_CHAR_BUDGET });
  expect(same(baseline.options)).toEqual(same(candidate.options));
});

test("each revision brings its own skills and its own digest", async () => {
  const older = revision("old", ["one"]);
  const newer = revision("new", ["one", "two"]);
  cpSync(newer, join(root, "copy"), { recursive: true });
  const a = await agentOptions({ EVAL_PLUGINS_DIR: older });
  const b = await agentOptions({ EVAL_PLUGINS_DIR: newer });
  const c = await agentOptions({ EVAL_PLUGINS_DIR: join(root, "copy") });
  expect(a.loaded.skills).toEqual([{ name: "demo:one", description: "one of old" }]);
  expect(b.loaded.skills.map((s) => s.description)).toEqual(["one of new", "two of new"]);
  expect(a.digest).not.toBe(b.digest);
  expect(c.digest).toBe(b.digest);
});

test("only an agent that declares it can start other agents", async () => {
  const plugins = revision("new", ["one"]);
  const helper = await agentOptions({ EVAL_PLUGINS_DIR: plugins });
  const lead = await agentOptions({ EVAL_PLUGINS_DIR: plugins }, "lead");
  expect(helper.options.disallowedTools).toEqual(expect.arrayContaining(["Agent", "Task", "Bash", "Write"]));
  expect(lead.options.disallowedTools).toEqual(expect.arrayContaining(["Bash", "Write"]));
  for (const spawn of ["Agent", "Task"]) expect(lead.options.disallowedTools).not.toContain(spawn);
});

test("EVAL_SKILL_LISTING=cli leaves the limit to the CLI, whatever the shell exports", async () => {
  const plugins = revision("new", ["one"]);
  const inherited = { EVAL_PLUGINS_DIR: plugins, SLASH_COMMAND_TOOL_CHAR_BUDGET: "123" };
  const cli = await agentOptions({ ...inherited, EVAL_SKILL_LISTING: "cli" });
  expect(cli.options.env).not.toHaveProperty("SLASH_COMMAND_TOOL_CHAR_BUDGET");
  expect(cli.result.skillListing?.mode).toBe("cli");
  const full = await agentOptions({ ...inherited, EVAL_SKILL_LISTING: "full" });
  expect(full.options.env.SLASH_COMMAND_TOOL_CHAR_BUDGET).toBe("60000");
});

test.each(["skill", "agent", "retrieval", "workflow"])("eval:benchmark takes the %s tier exactly if EVAL_CONFIG changes its session", async (tier) => {
  const plugins = revision("new", ["one"]);
  const sent = async (config: string) => {
    vi.resetModules();
    for (const [k, v] of Object.entries({ EVAL_QUIET: "1", EVAL_PLUGINS_DIR: plugins, EVAL_CONFIG: config })) vi.stubEnv(k, v);
    const { skillTask, agentTask, workflowTask } = await import("./tasks.js");
    const { retrievalToolOptions } = await import("./config.js");
    query.mockClear();
    if (tier === "skill") await skillTask("prompt", "one");
    else if (tier === "agent") await agentTask("prompt", "helper");
    else await workflowTask("prompt", tier === "retrieval" ? retrievalToolOptions() : {});
    // Left out: paths, which are per process, and the hook, a function of each run.
    const { cwd: _c, plugins: _p, env: _e, hooks: _h, ...rest } = query.mock.calls[0][0].options;
    return JSON.stringify(rest);
  };
  const differs = (await sent("candidate")) !== (await sent("baseline"));
  const { refusal } = await import("./records/benchmark.js");
  expect(refusal([{ name: `${tier}:x > case`, file: "x.eval.ts" }]) === undefined).toBe(differs);
});
