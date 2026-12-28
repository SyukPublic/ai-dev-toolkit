/**
 * What the tiers send to the SDK, without a session. The agent tier gives candidate and baseline the same
 * plugins the same way, each from the revision EVAL_PLUGINS_DIR names, and loads no settings in either. In neither is the
 * definition of the agent under test in the folders of the session (all ten agents and the refusals: workspace.test.ts).
 * Which tiers have a baseline, and what becomes of one that has none.
 * And what the row of a run says of the references of the skill it was given.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { WORKSPACE_TEMPLATE } from "./artifacts/paths.js";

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
    writeFileSync(join(plugin, "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: ${s} of ${name}\n---\n\n# ${s}\n\nSkill ${s} of ${name}.\n`);
  }
  return join(root, name);
}

/** Path → text of every file below a folder, under names that begin with `as`. */
const filesIn = (dir: string, as = ""): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => !e.isDirectory())
      .map((e) => join(e.parentPath, e.name))
      .map((path) => [as + relative(dir, path).replace(/\\/g, "/"), readFileSync(path, "utf8")]),
  );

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
  vi.stubEnv("EVAL_CONFIG", "candidate");
  vi.stubEnv("EVAL_AGENT_RUN", "injected");
  vi.stubEnv("EVAL_SKILL_LISTING", "full");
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

test.each([
  ["helper", "lead", "Helper of new."],
  ["lead", "helper", "Lead."], // may start other agents
])("%s: candidate and baseline differ in the injected definition and in nothing else", async (agent, other, definition) => {
  const plugins = revision("new", ["one", "two"]);
  const candidate = await agentOptions({ EVAL_PLUGINS_DIR: plugins, EVAL_CONFIG: "candidate" }, agent);
  const baseline = await agentOptions({ EVAL_PLUGINS_DIR: plugins, EVAL_CONFIG: "baseline" }, agent);
  expect(candidate.options.systemPrompt).toContain(definition);
  expect(baseline.options.systemPrompt).toBeUndefined();

  // Each side by itself against the files on disk. Held only against each other, both could lack the same thing, or have it.
  const plugin = filesIn(join(plugins, "demo"));
  expect(plugin[`agents/${agent}.md`]).toContain(definition);
  delete plugin[`agents/${agent}.md`];
  const workspace = {
    ...filesIn(WORKSPACE_TEMPLATE),
    ...filesIn(join(plugins, "demo", "skills"), ".claude/skills/"),
    [`.claude/agents/${other}.md`]: plugin[`agents/${other}.md`],
  };
  for (const [side, { options, loaded, result }] of Object.entries({ candidate, baseline })) {
    expect(options.plugins).toMatchObject([{ type: "local", skipMcpDiscovery: true }]);
    expect(options.plugins[0].path.startsWith(plugins)).toBe(false); // a throwaway copy, never the original
    expect(filesIn(options.plugins[0].path), side).toEqual(plugin);
    expect(filesIn(options.cwd), side).toEqual(workspace);
    expect(options.settingSources).toEqual([]);
    expect(loaded.skills.map((s) => s.name)).toEqual(["demo:one", "demo:two"]);
    // The mock writes no transcript, so the run has to say that nothing is confirmed.
    expect(result).toMatchObject({ skillSource: "plugins", skillListing: { mode: "full", visibility: "unknown" } });
  }
  // Paths apart, which are per process, and the hook, a function of each run: same tools, same limits, same settings. Of the
  // environment only what the harness sets for a session: the rest is inherited, and EVAL_CONFIG has to differ.
  const same = ({ systemPrompt, plugins: _p, cwd: _c, env, hooks, ...rest }: any) =>
    ({ ...rest, hooks: Object.keys(hooks), limit: env.SLASH_COMMAND_TOOL_CHAR_BUDGET, noMemory: env.CLAUDE_CODE_DISABLE_AUTO_MEMORY });
  expect(same(baseline.options)).toEqual(same(candidate.options));
  expect(same(baseline.options)).toMatchObject({ limit: "60000", noMemory: "1", settings: { autoMemoryEnabled: false } });
});

test("a real agent (EVAL_AGENT_RUN=subagent) has to be found by the CLI: its definition is in both folders", async () => {
  const plugins = revision("new", ["one"]);
  writeFileSync(join(plugins, "demo", "agents", "helper.md"), "---\nname: helper\nmodel: opus\ntools: Read, Skill\n---\n\nHelper.\n"); // a real one needs a model
  const { options } = await agentOptions({ EVAL_PLUGINS_DIR: plugins, EVAL_AGENT_RUN: "subagent" });
  const copy = options.plugins.find((p: { path: string }) => p.path.endsWith("demo")).path;
  expect(filesIn(copy)).toEqual(filesIn(join(plugins, "demo")));
  expect(filesIn(join(options.cwd, ".claude", "agents"))).toEqual(filesIn(join(plugins, "demo", "agents")));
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

describe("a baseline is a session without the definition, and only the skill and the agent tier have one", () => {
  const NO_TOOLS = "You have NO tools available in this session"; // the harness says it to every session without tools, whatever the configuration
  let plugins = "";
  beforeEach(() => void (plugins = revision("canary-7f3a", ["one"])));

  /** One session of a tier under this configuration: what reached the SDK, how often the workspace was asked for, and what came of it. */
  async function session(tier: string, EVAL_CONFIG: string | undefined, more: Record<string, string> = {}) {
    vi.resetModules();
    for (const [k, v] of Object.entries({ EVAL_QUIET: "1", EVAL_PLUGINS_DIR: plugins, EVAL_CONFIG, ...more })) vi.stubEnv(k, v);
    const workspace = vi.spyOn(await import("./workspace.js"), "evalWorkspace");
    const { skillTask, agentTask, workflowTask } = await import("./tasks.js");
    const { retrievalToolOptions } = await import("./config.js");
    query.mockClear();
    const task =
      tier === "skill" ? skillTask("prompt", "one")
      : tier === "agent" ? agentTask("prompt", "helper")
      : workflowTask("prompt", tier === "retrieval" ? retrievalToolOptions() : {});
    const ended = await task.then((result) => ({ result, error: undefined }), (error: Error) => ({ result: undefined, error }));
    const calls = query.mock.calls.map(([{ prompt, options }]) => {
      // Left out: paths, which are per process, and the hook, a function of each run.
      const { cwd: _c, plugins: _p, env: _e, hooks: _h, systemPrompt, ...rest } = options;
      return { system: (systemPrompt ?? "") as string, rest: { prompt, ...rest } };
    });
    return { ...ended, calls, workspaces: workspace.mock.calls.length };
  }

  test.each([
    ["skill", "Skill one of canary-7f3a.", true],
    ["agent", "Helper of canary-7f3a.", false],
  ])("%s: the definition is there as candidate and gone as baseline, and nothing else differs", async (tier, definition, directive) => {
    const [unset, candidate, baseline] = [await session(tier, undefined), await session(tier, "candidate"), await session(tier, "baseline")];
    const all = [unset, candidate, baseline];
    expect(all.map(({ calls }) => calls.length)).toEqual([1, 1, 1]);
    expect(all.map(({ calls }) => JSON.stringify(calls).includes(definition))).toEqual([true, true, false]);
    // So a system prompt of its own is no sign of a candidate, nor is its absence one of a baseline.
    expect(all.map(({ calls }) => calls[0].system.includes(NO_TOOLS))).toEqual([directive, directive, directive]);
    expect(baseline.calls[0].rest).toEqual(candidate.calls[0].rest);
    expect(unset.calls).toEqual(candidate.calls);
    expect(baseline.result).toMatchObject({ definitionLeftOut: true });
    for (const { result } of [unset, candidate]) expect(result).not.toHaveProperty("definitionLeftOut");
  });

  test("skill through OpenRouter: the same, by the real client against a local server", async () => {
    const asked: { messages: { role: string; content: string }[] }[] = [];
    const server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        asked.push(JSON.parse(raw));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }] }));
      });
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    try {
      const there = { EVAL_BACKEND: "openrouter", OPENROUTER_API_KEY: "stub", OPENROUTER_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      const [candidate, baseline] = [await session("skill", "candidate", there), await session("skill", "baseline", there)];
      expect([candidate.calls, baseline.calls, asked.length]).toEqual([[], [], 2]);
      const [[with_, ...rest], [without, ...same]] = asked.map(({ messages }) => messages);
      expect([with_, without].map(({ content }) => content.includes("Skill one of canary-7f3a."))).toEqual([true, false]);
      expect([with_, without].map(({ content }) => content.includes(NO_TOOLS))).toEqual([true, true]);
      expect(same).toEqual(rest);
      expect({ ...asked[1], messages: [] }).toEqual({ ...asked[0], messages: [] });
      expect(baseline.result).toMatchObject({ text: "ok", definitionLeftOut: true });
      expect(candidate.result).not.toHaveProperty("definitionLeftOut");
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });

  test.each(["retrieval", "workflow"])("%s: refused as baseline before anything happens, and otherwise a session that is none", async (tier) => {
    for (const config of [undefined, "candidate"]) {
      const { calls, result, workspaces } = await session(tier, config);
      expect([calls.length, workspaces]).toEqual([1, 1]);
      expect(result).not.toHaveProperty("definitionLeftOut");
    }
    const { calls, error, workspaces } = await session(tier, "baseline");
    expect([error ? "refused" : "started", calls.length, workspaces]).toEqual(["refused", 0, 0]);
    expect(error!.message).toMatch(/^EVAL_CONFIG=baseline: this session has no baseline, so it was not started\. .* Unset it, or select only tests that have one: -t "\^skill:" or -t "\^agent:"$/);
  });

  test.each(["skill", "agent", "retrieval", "workflow"])("eval:benchmark takes the %s tier exactly if a baseline of it starts", async (tier) => {
    const { calls } = await session(tier, "baseline");
    const { refusal } = await import("./records/benchmark.js");
    expect(refusal([{ name: `${tier}:x > case`, file: "x.eval.ts" }]) === undefined).toBe(calls.length === 1);
  });
});

describe("skill_ref_files on the row of a run", () => {
  /** One run under this environment: what the session was given, and the row in records.jsonl. */
  async function written(plugins: string, env: Record<string, string>, tier: "skill" | "agent" | "workflow" = "skill", name = "fastify-best-practices") {
    vi.resetModules();
    const results = mkdtempSync(join(root, "results-"));
    for (const [k, v] of Object.entries({ EVAL_QUIET: "1", EVAL_CONFIG: "candidate", EVAL_PLUGINS_DIR: plugins, EVAL_RESULTS_DIR: results, ...env })) vi.stubEnv(k, v);
    const { skillTask, agentTask, workflowTask } = await import("./tasks.js");
    const { record } = await import("./records/record.js");
    query.mockClear();
    const result = tier === "skill" ? await skillTask("prompt", name) : tier === "agent" ? await agentTask("prompt", "helper") : await workflowTask("prompt");
    record("case", { result });
    const rows = readFileSync(join(results, "records.jsonl"), "utf8").trim().split("\n");
    expect(rows).toHaveLength(1);
    return { prompt: query.mock.calls[0][0].options.systemPrompt as string | undefined, row: JSON.parse(rows[0]) };
  }
  /** The skill of a revision with these files. In this repository, at any commit, it has many more references. */
  const withFiles = (name: string, ...files: string[]) => {
    const plugins = revision(name, ["fastify-best-practices"]);
    for (const f of files) {
      const path = join(plugins, "demo", "skills", "fastify-best-practices", f);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `Text of ${f}.\n`);
    }
    return plugins;
  };

  test.each<[string, number, string[]]>([
    ["no folder", 0, []],
    ["nothing that the flag adds", 0, ["references/deep/a.md", "references/archive.md/a.md", "references/a.txt", "scripts/a.md"]],
    ["some that it does", 2, ["references/a.md", "references/b.md", "references/deep/c.md", "references/archive.md/e.md", "references/d.txt"]],
    ["a name that is the ending alone", 1, ["references/.md"]],
  ])("is the number in the plugins under test, with either value of the flag: %s", async (name, files, list) => {
    const plugins = withFiles(name.replaceAll(" ", "-"), ...list);
    const [on, off] = [await written(plugins, { EVAL_SKILL_REFS: "1" }), await written(plugins, { EVAL_SKILL_REFS: "0" })];
    expect([on.row, off.row]).toMatchObject([{ skill_refs: true, skill_ref_files: files }, { skill_refs: false, skill_ref_files: files }]);
    // The number is of what the session got with the flag, and would have got without it.
    expect(on.prompt!.match(/^## Reference: /gm) ?? []).toHaveLength(files);
    expect(off.prompt).toContain("# fastify-best-practices");
    expect(off.prompt).not.toContain("## Reference: ");
  });

  test("follows the files, not the commit", async () => {
    const plugins = withFiles("edited", "references/a.md");
    const before = await written(plugins, { EVAL_SKILL_REFS: "0" });
    writeFileSync(join(plugins, "demo", "skills", "fastify-best-practices", "references", "b.md"), "More.\n");
    const after = await written(plugins, { EVAL_SKILL_REFS: "0" });
    expect([before.row.skill_ref_files, after.row.skill_ref_files]).toEqual([1, 2]);
    expect(after.row.git_sha).toBe(before.row.git_sha);
  });

  test("is absent when the folder cannot be read, and not 0", async () => {
    const plugins = withFiles("unreadable", "references"); // a file of that name
    const { row, prompt } = await written(plugins, { EVAL_SKILL_REFS: "0" });
    expect(row).toMatchObject({ skill_refs: false });
    expect(row).not.toHaveProperty("skill_ref_files");
    expect(prompt).toContain("# fastify-best-practices");
    // With the flag that is a run without its material, which has always been an error.
    await expect(written(plugins, { EVAL_SKILL_REFS: "1" })).rejects.toThrow(/ENOTDIR/);
    expect(query).not.toHaveBeenCalled();
  });

  test("looks behind a link: a folder is not counted, and what is not there is not known", async () => {
    const plugins = withFiles("linked", "references/a.md", "elsewhere/b.md");
    const at = (name: string) => join(plugins, "demo", "skills", "fastify-best-practices", name);
    symlinkSync(at("elsewhere"), at("references/linked.md"), "junction"); // the one kind that Windows lets everybody make
    for (const EVAL_SKILL_REFS of ["0", "1"]) expect((await written(plugins, { EVAL_SKILL_REFS })).row.skill_ref_files).toBe(1);
    rmSync(at("elsewhere"), { recursive: true });
    const { row } = await written(plugins, { EVAL_SKILL_REFS: "0" });
    expect(row).toMatchObject({ skill_refs: false });
    expect(row).not.toHaveProperty("skill_ref_files");
    await expect(written(plugins, { EVAL_SKILL_REFS: "1" })).rejects.toThrow(/ENOENT/);
  });

  test("tells no folder and an empty one, which are 0, from a link that leads nowhere", async () => {
    const plugins = withFiles("folder", "elsewhere/a.md");
    const at = (name: string) => join(plugins, "demo", "skills", "fastify-best-practices", name);
    const both = async () => [await written(plugins, { EVAL_SKILL_REFS: "0" }), await written(plugins, { EVAL_SKILL_REFS: "1" })].map((r) => r.row.skill_ref_files);
    expect(await both()).toEqual([0, 0]);
    mkdirSync(at("references"));
    expect(await both()).toEqual([0, 0]);
    rmSync(at("references"), { recursive: true });

    symlinkSync(at("elsewhere"), at("references"), "junction");
    expect(await both()).toEqual([1, 1]); // through a link that leads somewhere, as ever
    expect((await written(plugins, { EVAL_SKILL_REFS: "1" })).prompt).toContain("Text of elsewhere/a.md.");
    rmSync(at("elsewhere"), { recursive: true });
    const { row, prompt } = await written(plugins, { EVAL_SKILL_REFS: "0" });
    expect(row).toMatchObject({ skill_refs: false });
    expect(row).not.toHaveProperty("skill_ref_files");
    expect(prompt).toContain("# fastify-best-practices");
    await expect(written(plugins, { EVAL_SKILL_REFS: "1" })).rejects.toThrow(/ENOENT/);
    expect(query).not.toHaveBeenCalled();
  });

  test("is absent where no skill was injected", async () => {
    const plugins = withFiles("injected-nowhere", "references/a.md");
    for (const EVAL_SKILL_REFS of ["0", "1"]) {
      const baseline = await written(plugins, { EVAL_SKILL_REFS, EVAL_CONFIG: "baseline" });
      expect(baseline.prompt).not.toContain("fastify-best-practices");
      for (const { row } of [baseline, await written(plugins, { EVAL_SKILL_REFS }, "agent"), await written(plugins, { EVAL_SKILL_REFS }, "workflow")]) {
        expect(row.skill_refs).toBe(EVAL_SKILL_REFS === "1");
        expect(row).not.toHaveProperty("skill_ref_files");
      }
    }
  });
});
