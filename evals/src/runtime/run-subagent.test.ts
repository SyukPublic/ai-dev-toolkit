/**
 * What a real agent of these plugins is given under EVAL_AGENT_RUN=subagent, measured on the CLI that is installed: no
 * model and no account, only the real CLI against a local stub (stub-api.ts) that records what it is sent.
 *
 *   every agent    its definition, model, effort and the whole text of each skill in `skills:` are in the request, the
 *                  task arrives word for word, and no tool that is blocked here is offered. The expectations come from
 *                  the files of the plugins and, for two agents, from a table written by hand.
 *   the shell      exports every variable that could decide the model or the effort, and decides nothing.
 *   the trace      a skill the agent loads, one it cannot load and a file it reads are told apart from the preloaded ones,
 *                  and what an agent that it started did is not its own.
 *   no measurement a refused request, a request without an answer and an agent that goes on for ever each end as
 *                  `measurement_error`; after the time limit no request follows. So does each part of the configuration
 *                  that is not what was asked for: the agent, its model, its effort, a skill of `skills:` or its text.
 *   a lost agent   one that the API refuses, started by the agent under test or by one of its agents, ends as
 *                  `measurement_error` too, but what the agent under test said and did stays.
 * NEGATIVE CONTROL: the default mode sends neither the declared model nor the skills, so the checks can tell the two.
 */

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { agentContent, declaredAgent, stripFrontmatter } from "../artifacts/load.js";
import { EVALS_DIR, PLUGINS_DIR, listAgents } from "../artifacts/paths.js";
import { MUTATING_TOOLS, SPAWN_TOOLS } from "../config.js";
import { endTempRoot, startTempRoot } from "../temp-root.js";
import type { Result } from "./run-claude.js";
import { LISTING_BUDGET_ENV } from "./skill-listing.js";
import { startStubApi, strings, type StubApi, type Turn } from "./stub-api.js";

const local = describe.skipIf(process.env.EVAL_BACKEND === "openrouter");

/** By hand, so that a mistake in reading the definitions cannot agree with itself. */
const BY_HAND: Record<string, { model: string; effort: string; preloaded: string[] }> = {
  implementer: {
    model: "claude-opus-5-6",
    effort: "high",
    preloaded: ["engineering-paved-path:onion-architecture", "engineering-paved-path:typescript-expert", "engineering-paved-path:security"],
  },
  "test-writer": { model: "claude-sonnet-5-6", effort: "medium", preloaded: ["engineering-paved-path:typescript-expert"] },
};
const HOSTILE = {
  CLAUDE_EFFORT: "low",
  CLAUDE_CODE_EFFORT_LEVEL: "low",
  ANTHROPIC_MODEL: "claude-haiku-4-5",
  CLAUDE_CODE_SUBAGENT_MODEL: "claude-haiku-4-5",
  ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-haiku-4-5",
  ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-haiku-4-5",
  [LISTING_BUDGET_ENV]: "1",
};
const MISSING = "no-such-plugin:no-such-skill";
const TIME_LIMIT_MS = 12_000; // they run beside the others, and a process can take six seconds to start

const ask = (session: string): string =>
  `stub task: ${session}\n\n  with "quotes", \`ticks\`, $HOME, $1, @CLAUDE.md, \\n, <tags>, a != b || !c\n\n\n---\nname: x\n---\n!and an end`;
const agents = listAgents().map((a) => a.name);
/** The tasks of all cases of the agent tier in one, so that a case with a text the CLI would change is found here. */
async function allTasks(): Promise<string> {
  const suites = listAgents().map(({ name, file }) =>
    join(EVALS_DIR, "plugins", relative(PLUGINS_DIR, dirname(file)), name, `${name}.cases.ts`));
  const loaded = await Promise.all(suites.map((suite) => import(pathToFileURL(suite).href)));
  return loaded.flatMap(({ cases }) => cases.map((c: { prompt: string }) => c.prompt)).join("\n\n=====\n\n").trim();
}
const starts = (subagent_type: string, name: string): Turn => ({ tools: [{ name: "Agent", input: { subagent_type, description: "child", prompt: ask(name) } }] });
const loads = (...skills: string[]) => skills.map((skill) => ({ name: "Skill", input: { skill } }));

let temp = "";
let root = "";
let everything = "";
let api: StubApi;
let tasks: typeof import("../tasks.js");
let workspace: typeof import("../workspace.js");
const run: Record<string, Result> = {};
/** Requests of a session that was stopped: when it came back, and two seconds later. */
const after: Record<string, [number, number]> = {};

/** Plugins under test whose agents cannot run as they are declared. */
function faultyPlugins(root: string): string {
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, "demo", path)), { recursive: true });
    writeFileSync(join(root, "demo", path), text);
  };
  write(".claude-plugin/plugin.json", '{ "name": "demo", "version": "1.0.0", "description": "d" }');
  write("skills/there/SKILL.md", "---\nname: there\ndescription: d\n---\n\nThe text under test.\n");
  const agent = (name: string, skills: string) =>
    `---\nname: ${name}\ndescription: d\nmodel: opus\neffort: high\ntools: Read, Skill\nskills: ${skills}\n---\n\nDefinition.\n`;
  write("agents/fine.md", agent("fine", "demo:there"));
  write("agents/missing.md", agent("missing", "demo:there, demo:gone"));
  write("agents/file-name.md", agent("another-name", "demo:there"));
  return root;
}

/** The harness, loaded afresh under this environment. */
async function harness(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return { tasks: await import("../tasks.js"), workspace: await import("../workspace.js") };
}

local("a real agent", () => {
  beforeAll(async () => {
    temp = mkdtempSync(join(tmpdir(), "eval-real-agent-"));
    const configDir = join(temp, "config");
    everything = await allTasks();
    for (const k of ["TEMP", "TMP", "TMPDIR"]) vi.stubEnv(k, temp); // everything the runs make goes in here
    for (const k of ["EVAL_TEMP_ROOT", "EVAL_KEEP_TEMP"]) vi.stubEnv(k, undefined);
    root = startTempRoot();
    const forEver: Turn[] = Array.from({ length: 1000 }, (_, i) => ({
      tools: [{ name: "Glob", input: { pattern: `*.none${i}` } }],
      afterMs: 50,
    }));
    api = await startStubApi({
      ...Object.fromEntries(agents.map((a) => [ask(a), []])),
      [ask("dynamic")]: [
        { tools: [...loads("cpp-engineering:cpp-style", "security", MISSING), { name: "Read", input: { file_path: "CLAUDE.md" } }] },
        { text: "The report." },
        { text: "never asked for" },
      ],
      [ask("parent")]: [
        starts("research-tools:researcher", "child"),
        { text: "The parent's report." },
      ],
      [ask("child")]: [{ tools: [{ name: "Glob", input: { pattern: "*.child" } }, { name: "Read", input: { file_path: "CLAUDE.md" } }] }, { text: "The child's report." }],
      [ask("lost parent")]: [starts("research-tools:researcher", "lost child"), { text: "The parent's report." }],
      [ask("lost child")]: [{ tools: [{ name: "Glob", input: { pattern: "*.child" } }] }, { status: 529 }],
      [ask("lost above")]: [starts("general-purpose", "lost between"), { text: "The report of the first." }],
      [ask("lost between")]: [starts("research-tools:researcher", "lost below"), { text: "The report of the second." }],
      [ask("lost below")]: [{ status: 529 }],
      [ask("parent of a refusal")]: [starts("research-tools:researcher", "refusal"), { text: "The parent's report." }],
      [ask("refusal")]: [{ text: "No.", stop: "refusal" }],
      [ask("overridden")]: [],
      [everything]: [],
      [ask("ordinary")]: [],
      [ask("blocks")]: [
        { blocks: [{ thinking: "hm" }, { text: "First." }, ...["*.a", "*.b"].map((pattern) => ({ name: "Glob", input: { pattern } })), { name: "Read", input: { file_path: 5 } }, ...loads("security", "/cpp-engineering:cpp-style")] },
        { blocks: [{ text: "One." }, { thinking: "hm" }, { text: "Two." }] },
      ],
      [ask("no words")]: [{ blocks: [{ text: "Said before." }, { name: "Glob", input: { pattern: "*.a" } }] }, ...Array(5).fill({ blocks: [{ thinking: "hm" }] })],
      [ask("refused")]: [{ tools: [{ name: "Glob", input: { pattern: "*.md" } }] }, { status: 400 }],
      [ask("no answer")]: [{ hang: true }],
      [ask("fine")]: [],
      [ask("skill missing")]: [],
      [ask("other agent")]: [],
      [ask("other model")]: [{ text: "ok", model: "claude-opus-4-6" }],
      [ask("other text")]: [],
      [ask("other effort")]: [],
      [ask("for ever")]: forEver,
    });
    vi.stubEnv("ANTHROPIC_API_KEY", undefined);
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", undefined);
    vi.stubEnv("EVAL_MODEL", undefined);
    vi.stubEnv("EVAL_EFFORT", undefined);
    const ordinary = await harness({
      ...HOSTILE,
      EVAL_AGENT_RUN: "injected",
      ANTHROPIC_BASE_URL: api.url,
      CLAUDE_CONFIG_DIR: configDir,
      CLAUDE_CODE_OAUTH_TOKEN: "stub",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      CLAUDE_CODE_MAX_RETRIES: "0", // a 529 is final at once
    });
    run.ordinary = await ordinary.tasks.agentTask(ask("ordinary"), "implementer");
    ({ tasks, workspace } = await harness({ EVAL_AGENT_RUN: "subagent" }));

    const real = (name: string, agent: string) => async () => void (run[name] = await tasks.agentTask(ask(name), agent));
    const queue = [
      ...agents.map((a) => real(a, a)),
      real("dynamic", "implementer"),
      real("parent", "brainstormer"),
      real("lost parent", "brainstormer"),
      real("lost above", "brainstormer"),
      real("parent of a refusal", "brainstormer"),
      real("refused", "implementer"),
      real("blocks", "implementer"),
      real("no words", "implementer"),
      async () => void (run.everything = await tasks.agentTask(everything, "implementer")),
    ];
    const faulty = await harness({ EVAL_PLUGINS_DIR: faultyPlugins(join(temp, "faulty")) });
    const wrong = async () => {
      const start = async (name: string, agent: string) => void (run[name] = await faulty.tasks.agentTask(ask(name), agent));
      await start("fine", "fine");
      await start("skill missing", "missing");
      await start("other agent", "file-name");
      await start("other model", "fine");
      const copy = join(faulty.workspace.evalPlugins().dirs.demo, "skills", "there", "SKILL.md");
      writeFileSync(copy, readFileSync(copy, "utf8").replace("under test", "of something else"));
      await start("other text", "fine");
    };
    vi.stubEnv("EVAL_PLUGINS_DIR", undefined);
    const limited = await harness({ EVAL_AGENT_TIME_LIMIT_MS: String(TIME_LIMIT_MS) });
    const stopped = async (name: string) => {
      run[name] = await limited.tasks.agentTask(ask(name), "implementer");
      const then = api.requests(ask(name)).length;
      await sleep(2_000);
      after[name] = [then, api.requests(ask(name)).length];
    };
    // Each is a process of its own, so a few at a time.
    const worker = async () => { for (let job; (job = queue.shift()); ) await job(); };
    await Promise.all([worker(), worker(), worker(), worker(), stopped("no answer"), stopped("for ever"), wrong()]);

    // Read when a run starts, so these two go last and one after the other.
    for (const [name, model, effort] of [["overridden", "claude-sonnet-5-6", "low"], ["other effort", "claude-opus-4-6", "xhigh"]]) {
      vi.stubEnv("EVAL_MODEL", model);
      vi.stubEnv("EVAL_EFFORT", effort);
      await real(name, "implementer")();
    }
  }, 180_000);

  afterAll(async () => {
    await api?.close();
    vi.unstubAllEnvs();
    // Something that the CLI leaves behind holds the folder for seconds, under load for tens: probably its `tasklist`, the search for an open editor.
    if (temp) rmSync(temp, { recursive: true, force: true, maxRetries: 24, retryDelay: 200 });
  }, 90_000);

  const first = (name: string) => api.requests(ask(name))[0];
  const systemOf = (name: string) => strings(first(name).system).join("\n");

  test.each(agents)("%s runs as it is declared", (name) => {
    const declared = declaredAgent(name);
    const result = run[name];
    expect(result.measurementError).toBeUndefined();
    expect(systemOf(name)).toContain(agentContent(name).trim());

    const model = { opus: "claude-opus-5-6", sonnet: "claude-sonnet-5-6" }[declared.model!]!;
    const effort = declared.effort ?? "medium";
    expect([first(name).model, first(name).output_config?.effort]).toEqual([model, effort]);
    expect(result).toMatchObject({ model, modelUsed: model, effort, effortUsed: effort, text: "ok", numTurns: 1, isError: false });
    expect(result.cliVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(result.agentRun).toMatchObject({ declared: { model: declared.model, effort: declared.effort }, preloaded: declared.skills });
    expect(result.agentRun!.type).toMatch(new RegExp(`^[a-z-]+:${name}$`));

    // The whole text of each skill, from the plugins under test and not from their copy; and of no other skill.
    const messages = strings(first(name).messages).map((s) => s.replace(/\r\n/g, "\n"));
    const loaded = messages.filter((s) => s.startsWith("Base directory for this skill: ") && !s.includes(ask(name)));
    expect(loaded).toHaveLength(declared.skills.length);
    for (const skill of declared.skills) {
      const [plugin, bare] = skill.split(":");
      const text = stripFrontmatter(readFileSync(join(PLUGINS_DIR, plugin, "skills", bare, "SKILL.md"), "utf8")).replace(/\r\n/g, "\n");
      const end = text.trim().split("${CLAUDE_SKILL_DIR}").at(-1)!;
      expect(loaded.filter((s) => s.trimEnd().endsWith(end) && s.includes(text.trim().split("${CLAUDE_SKILL_DIR}")[0])), skill).toHaveLength(1);
      expect(loaded.join("\n")).not.toContain("${CLAUDE_SKILL_DIR}");
    }
    if (BY_HAND[name]) expect({ model: result.modelUsed, effort: result.effortUsed, preloaded: result.agentRun!.preloaded }).toEqual(BY_HAND[name]);

    // A preloaded skill was never called, and needs no call.
    expect(result).toMatchObject({ skillsAttempted: [], skillsLoaded: [], skillsFailed: [], skillFilesRead: [], filesRead: [] });
  });

  test.each(agents)("%s gets the task word for word and only the tools it may have here", (name) => {
    expect(strings(first(name).messages).filter((s) => s.trimEnd().endsWith(`\n\n${ask(name)}`))).toHaveLength(1);
    const offered = api.tools(ask(name));
    const declared = readFileSync(listAgents().find((a) => a.name === name)!.file, "utf8").match(/^tools: (.+)$/m)![1].split(", ");
    expect(offered).toContain("Read");
    expect(offered.filter((t) => MUTATING_TOOLS.includes(t))).toEqual([]);
    expect([...offered].sort()).toEqual(declared.filter((t) => !MUTATING_TOOLS.includes(t)).sort());
    expect(offered.some((t) => SPAWN_TOOLS.has(t))).toBe(declared.includes("Agent"));
  });

  test("the task of every case of the agent tier arrives word for word, and one that would not is refused at once", async () => {
    expect(everything.split("\n\n=====\n\n").length).toBeGreaterThanOrEqual(agents.length);
    expect(run.everything.measurementError).toBeUndefined();
    expect(strings(api.requests(everything)[0].messages).some((s) => s.trimEnd().endsWith(everything))).toBe(true);
    const before = api.requests("?").length;
    for (const text of ["run !`ls`", "```!\nls\n```", "all $ARGUMENTS", "in ${CLAUDE_SKILL_DIR}/x"]) {
      await expect(tasks.agentTask(text, "implementer"), text).rejects.toThrow(/would not pass/);
    }
    expect(api.requests("?").length).toBe(before);
  });

  test("the skill list is complete, does not hold the skill that starts the agent, and is absent without the tool", () => {
    for (const name of agents) {
      const list = api.skillList(ask(name));
      if (!declaredAgent(name).skillTool) {
        expect([list, run[name].skillListing, run[name].skillSource], name).toEqual([undefined, undefined, undefined]);
        continue;
      }
      expect(run[name].skillListing, name).toMatchObject({ mode: "full", visibility: "complete", gaps: [] });
      expect(run[name].skillListing!.described).toEqual(workspace.evalPlugins().skills.map((s) => s.name));
      expect(list).not.toContain("eval-run");
    }
    expect(agents.filter((a) => !declaredAgent(a).skillTool)).toEqual(["researcher"]); // both branches were taken
  });

  test("no CLAUDE.md arrives, and no request came from anybody but the agents", () => {
    const line = readFileSync(join(workspace.evalWorkspace(), "CLAUDE.md"), "utf8").split("\n")[0].trim();
    for (const name of agents) expect(api.sent(ask(name)).some((s) => s.includes(line)), name).toBe(false);
    expect(api.requests("?").length).toBe(0);
  });

  test("what the agent did is told apart: loaded, refused, read, and the answer is the whole text", () => {
    expect(run.dynamic).toMatchObject({
      text: "The report.",
      toolsUsed: ["Skill", "Read"],
      skillsAttempted: ["cpp-engineering:cpp-style", "security", MISSING],
      skillsLoaded: ["cpp-engineering:cpp-style", "security"],
      skillsFailed: [MISSING],
      filesRead: ["CLAUDE.md"],
      numTurns: 2,
      metrics: { toolCallCount: 4, inputTokens: 2, outputTokens: 2 },
    });
    expect(run.dynamic.agentRun!.preloaded).toEqual(BY_HAND.implementer.preloaded);
  });

  test("messages of several blocks, calls beside each other and a call with nonsense in it are read as they are", () => {
    expect(api.requests(ask("blocks")).length).toBe(2);
    expect(run.blocks.measurementError).toBeUndefined();
    expect(run.blocks).toMatchObject({
      text: "First.\nOne.\nTwo.", // the CLI gives the caller "Two." alone
      toolsUsed: ["Glob", "Read", "Skill"],
      skillsLoaded: ["security", "/cpp-engineering:cpp-style"], // as the agent called them
      skillsFailed: [],
      filesRead: [],
      numTurns: 2,
      metrics: { toolCallCount: 5 },
    });
  });

  test("an agent whose last message has no words measures nothing, although the CLI calls it a success", () => {
    expect(api.requests(ask("no words")).length, "INCONCLUSIVE: the agent never got that far").toBeGreaterThanOrEqual(2);
    expect(run["no words"].measurementError).toBe("the agent ended without an answer in words");
    expect(run["no words"]).toMatchObject({ isError: true, text: "", toolsUsed: [] });
  });

  test("an agent that it started reports to it, and what that one did is not its own", () => {
    expect(api.requests(ask("child")).length, "INCONCLUSIVE: the child never ran").toBe(2);
    expect(first("child").model).toBe("claude-sonnet-5-6"); // its own declared one, pinned like any other
    expect(strings(api.requests(ask("parent"))[1].messages).some((s) => s.includes("The child's report."))).toBe(true);
    expect(run.parent).toMatchObject({
      text: "The parent's report.",
      toolsUsed: ["Agent"],
      subagents: ["research-tools:researcher"],
      filesRead: [],
      numTurns: 2,
      modelUsed: "claude-opus-5-6",
    });
  });

  // `asked`: the requests of each agent, so that it is known how far it got.
  test.each<[string, Record<string, number>, string, object | undefined, Partial<Result>]>([
    ["lost parent", { "lost parent": 2, "lost child": 2 }, "1 of 1 nested agents ended without a result: research-tools:researcher (server_error)", { kind: "server_error" }, { text: "The parent's report.", subagents: ["research-tools:researcher"] }],
    // The one between them ended well, and that does not make up for it.
    ["lost above", { "lost above": 2, "lost between": 2, "lost below": 1 }, "1 of 2 nested agents ended without a result: research-tools:researcher (server_error)", { kind: "server_error" }, { text: "The report of the first.", subagents: ["general-purpose"] }],
    // In this mode the agent's own message never arrives, so it cannot be told from a technical error.
    ["parent of a refusal", { "parent of a refusal": 2, refusal: 1 }, "1 of 1 nested agents ended without a result: research-tools:researcher (cause not confirmed: invalid_request)", undefined, { text: "The parent's report." }],
  ])("%s: an agent that it started was lost, so nothing was measured, and what it said and did stays", (name, asked, why, apiError, kept) => {
    expect(Object.fromEntries(Object.keys(asked).map((n) => [n, api.requests(ask(n)).length])), "INCONCLUSIVE").toEqual(asked);
    expect(run[name].measurementError).toBe(why);
    expect(run[name].apiError).toEqual(apiError);
    expect(run[name]).toMatchObject({ ...kept, isError: true, errorSubtype: "error", toolsUsed: ["Agent"], numTurns: 2, modelUsed: "claude-opus-5-6", metrics: { toolCallCount: 1, inputTokens: 2, outputTokens: 2 } });
    expect(run[name].agentRun!.preloaded).toEqual(run.parent.agentRun!.preloaded);
  });

  test("EVAL_MODEL and EVAL_EFFORT replace what is declared, and the result keeps both", () => {
    expect([first("overridden").model, first("overridden").output_config?.effort]).toEqual(["claude-sonnet-5-6", "low"]);
    expect(run.overridden.measurementError).toBeUndefined();
    expect(run.overridden).toMatchObject({
      agentRun: { declared: { model: "opus", effort: "high" } },
      model: "claude-sonnet-5-6", modelUsed: "claude-sonnet-5-6", effort: "low", effortUsed: "low",
    });
  });

  test("negative control: the default mode applies none of it", () => {
    const messages = strings(first("ordinary").messages);
    expect(first("ordinary").model).toBe("claude-haiku-4-5");
    expect(messages.filter((s) => s.startsWith("Base directory for this skill: "))).toEqual([]);
    expect(systemOf("ordinary")).toContain(agentContent("implementer").trim());
    expect(run.ordinary.agentRun).toBeUndefined();
    expect(run.ordinary.measurementError).toBeUndefined();
  });

  test("a refused request measures nothing", () => {
    expect(api.requests(ask("refused")).length).toBeGreaterThanOrEqual(2);
    expect(run.refused.measurementError).toMatch(/did not finish/);
    expect(run.refused).toMatchObject({ isError: true, toolsUsed: [] });
  });

  test.each<[string, RegExp]>([
    ["skill missing", /preloaded skills: demo:there; the definition declares demo:gone, demo:there/],
    ["other agent", /started|no agent/],
    ["other model", /answered by claude-opus-4-6, asked for claude-opus-5-6/],
    ["other text", /the preloaded demo:there is not the one of the plugins under test/],
    ["other effort", /ran with effort high, asked for xhigh/], // the CLI lowers it for this model and says nothing
  ])("%s: another configuration than the one asked for measures nothing", (name, why) => {
    expect(run.fine.measurementError, "INCONCLUSIVE: the plugins of this test never run").toBeUndefined();
    expect(run[name].measurementError).toMatch(why);
    expect(run[name]).toMatchObject({ isError: true, text: "", toolsUsed: [] });
  });

  test.each(["no answer", "for ever"])("%s: stopped by the clock, and nothing goes on afterwards", (name) => {
    expect(run[name].measurementError).toBe(`stopped after the time limit of ${TIME_LIMIT_MS / 1000} s`);
    expect(run[name]).toMatchObject({ isError: true, errorSubtype: "error_time_limit", text: "" });
    expect(run[name].metrics.durationMs).toBeLessThan(TIME_LIMIT_MS + 3_000);
    const [then, later] = after[name];
    expect(then).toBeGreaterThan(name === "for ever" ? 1 : 0);
    expect(later).toBe(then);
    expect(api.waiting()).toBe(0); // the process is gone, and its connections with it
  });

  // The CLI leaves the plugin that starts an agent as it is, so the end of a run can tell that a session wrote into it.
  test("no session changed anything in its folders; what this test changed is found", () => {
    const starters = readdirSync(root).filter((f) => /^marketplace-eval-agent-\w{6}$/.test(f));
    expect(starters).toHaveLength(Object.values(run).filter((r) => r.agentRun).length);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    endTempRoot(root);
    const [[said]] = warn.mock.calls;
    warn.mockRestore();
    expect(said).toMatch(/^  eval temp folder kept: .*\n    marketplace-eval-plugins-\w{6} is not as it was made: changed demo\/skills\/there\/SKILL\.md$/);
  });
});
