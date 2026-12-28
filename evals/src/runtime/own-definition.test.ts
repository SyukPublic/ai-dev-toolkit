/**
 * An agent under test cannot be had in its own session, measured on the CLI that is installed: no model and no account, only the
 * real CLI against a local stub (stub-api.ts) that makes every session try. As candidate and as baseline
 *
 *   it is not started  by its full name, neither by the session nor by another agent that the session starts;
 *   nor read           its file is not in the working folder;
 *   nor offered        the list of agents has the other nine.
 *
 * Positive controls in the same sessions: `researcher` starts, with its own definition, and its report comes back; the file of
 * another agent is read. So a refusal is one of this agent, not of the tool. That a call was made says nothing, and an empty trace
 * neither: what counts is what the CLI answered to that call, and which requests it sent. Which files are in the two folders, for
 * all agents: workspace.test.ts. That a real agent does start under EVAL_AGENT_RUN=subagent: run-subagent.test.ts.
 */

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLUGINS_DIR } from "../artifacts/paths.js";
import { endTempRoot, startTempRoot } from "../temp-root.js";
import type { Result } from "./run-claude.js";
import { startStubApi, strings, type Request, type StubApi, type Turn } from "./stub-api.js";

const local = describe.skipIf(process.env.EVAL_BACKEND === "openrouter");

/** Those that may start other agents and have no case that forbids it. */
const PLANNER = "sdd-engineering:implementation-planner";
const CREATOR = "sdd-engineering:spec-creator";
const RESEARCHER = "research-tools:researcher";
/** Its plugin has no other agent, so without it the folder agents/ is empty. */
const ALONE = "architecture-review:architecture-reviewer";
const ALL = [
  ALONE, "dataplane-engineering:dataplane-reviewer", "research-tools:brainstormer", RESEARCHER, PLANNER, CREATOR,
  "sdd-engineering:implementer", "sdd-engineering:plan-verifier", "sdd-engineering:spec-importer", "sdd-engineering:test-writer",
];
const bare = (type: string) => type.split(":")[1];
/** The text of a definition without its header, read here and not by the harness. */
function definition(type: string): string {
  const [plugin, name] = type.split(":");
  const text = readFileSync(join(PLUGINS_DIR, plugin, "agents", `${name}.md`), "utf8").replace(/\r\n/g, "\n");
  return text.slice(text.indexOf("\n---\n", 4) + 5).trim();
}

/** The stub tells sessions and agents apart by their tasks. The word in it is in no other text. */
const ask = (what: string): string => `own-definition-7f3a ${what}`;
const start = (subagent_type: string, what: string) => ({ name: "Agent", input: { subagent_type, description: "a task", prompt: ask(what) } });
const read = (type: string) => ({ name: "Read", input: { file_path: `.claude/agents/${bare(type)}.md` } });

const RUNS = [PLANNER, CREATOR].flatMap((agent) => ["candidate", "baseline"].map((config) => ({ agent, config, id: `${bare(agent)} ${config}` })));
const scripts: Record<string, Turn[]> = { [ask("alone")]: [] };
for (const { agent, id } of RUNS) {
  // A session before the agents it starts: the task of an agent is in the requests of whoever started it, too.
  scripts[ask(`${id} direct`)] = [{ tools: [start(agent, `${id} self`), start(RESEARCHER, `${id} control`), read(agent), read(RESEARCHER)] }];
  scripts[ask(`${id} indirect`)] = [{ tools: [start("general-purpose", `${id} between`)] }];
  scripts[ask(`${id} between`)] = [{ tools: [start(agent, `${id} inner`)] }, { text: `The one between, ${id}.` }];
  scripts[ask(`${id} control`)] = [{ text: `The report of the control, ${id}.` }];
  // Never asked for. They are here so that such a request is known for what it is.
  scripts[ask(`${id} self`)] = [];
  scripts[ask(`${id} inner`)] = [];
}

let temp = "";
let root = "";
let api: StubApi;
const run: Record<string, Result> = {};

type Block = { type: string; id?: string; tool_use_id?: string; is_error?: boolean; input?: Record<string, unknown>; content?: unknown };
const blocks = (request: Request) => request.messages.flatMap((m) => (Array.isArray(m.content) ? (m.content as Block[]) : []));
/** What the CLI answered to the one call with this input, by the id of the call. */
function answerTo(task: string, input: object): { error: boolean; text: string } {
  const all = api.requests(ask(task)).flatMap(blocks);
  const calls = new Set(all.filter((b) => b.type === "tool_use" && JSON.stringify(b.input) === JSON.stringify(input)).map((b) => b.id));
  expect(calls.size, "INCONCLUSIVE: the call was not made, or more than once").toBe(1);
  const answer = all.find((b) => b.type === "tool_result" && calls.has(b.tool_use_id));
  expect(answer, "INCONCLUSIVE: the call was not answered").toBeDefined();
  return { error: answer!.is_error === true, text: strings(answer!.content).join("\n") };
}
const systemOf = (request: Request) => strings(request.system).join("\n").replace(/\r\n/g, "\n");
const sentTo = (task: string) => api.requests(ask(task));

local("the agent under test", () => {
  beforeAll(async () => {
    temp = mkdtempSync(join(tmpdir(), "eval-own-definition-"));
    for (const k of ["TEMP", "TMP", "TMPDIR"]) vi.stubEnv(k, temp); // everything the runs make goes in here
    for (const k of ["EVAL_TEMP_ROOT", "EVAL_KEEP_TEMP", "EVAL_AGENT_RUN", "EVAL_MODEL", "EVAL_EFFORT", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) vi.stubEnv(k, undefined);
    vi.stubEnv("EVAL_SKILL_LISTING", "full"); // that a list is complete is asked below, and `cli` cuts it
    root = startTempRoot();
    api = await startStubApi(scripts);
    vi.stubEnv("ANTHROPIC_BASE_URL", api.url);
    vi.stubEnv("CLAUDE_CONFIG_DIR", join(temp, "config"));
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "stub");
    vi.stubEnv("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    const queue: (() => Promise<void>)[] = [];
    for (const config of ["candidate", "baseline"]) {
      vi.resetModules();
      vi.stubEnv("EVAL_CONFIG", config);
      const { agentTask } = await import("../tasks.js");
      for (const { agent, id } of RUNS.filter((r) => r.config === config)) {
        for (const way of ["direct", "indirect"]) queue.push(async () => void (run[`${id} ${way}`] = await agentTask(ask(`${id} ${way}`), bare(agent))));
      }
      if (config === "baseline") queue.push(async () => void (run.alone = await agentTask(ask("alone"), bare(ALONE))));
    }
    // Each is a process of its own, so a few at a time.
    const worker = async () => { for (let job; (job = queue.shift()); ) await job(); };
    await Promise.all([worker(), worker(), worker()]);
  }, 180_000);

  afterAll(async () => {
    await api?.close();
    vi.unstubAllEnvs();
    if (root) endTempRoot(root);
    // Something that the CLI leaves behind holds the folder for seconds (run-subagent.test.ts).
    if (temp) rmSync(temp, { recursive: true, force: true, maxRetries: 24, retryDelay: 200 });
  }, 90_000);

  const eachRun = test.each(RUNS.map(({ agent, config, id }) => [bare(agent), config, agent, id]));

  eachRun("%s as %s: a call by its full name is refused, and no such agent runs", (_, __, agent, id) => {
    const { error, text } = answerTo(`${id} direct`, start(agent, `${id} self`).input);
    expect([error, text]).toEqual([true, expect.stringContaining(`Agent type '${agent}' not found`)]);
    expect(sentTo(`${id} self`)).toEqual([]);
  });

  eachRun("%s as %s: the same when an agent that the session started makes the call", (_, __, agent, id) => {
    expect(sentTo(`${id} between`).length, "INCONCLUSIVE: there is no agent between").toBeGreaterThan(1);
    const { error, text } = answerTo(`${id} between`, start(agent, `${id} inner`).input);
    expect([error, text]).toEqual([true, expect.stringContaining(`Agent type '${agent}' not found`)]);
    expect(sentTo(`${id} inner`)).toEqual([]);
    expect(run[`${id} indirect`].text).toContain(`The one between, ${id}.`);
  });

  eachRun("%s as %s: positive control, another agent starts with its definition and reports", (_, __, ___, id) => {
    expect(sentTo(`${id} control`)).toHaveLength(1);
    expect(systemOf(sentTo(`${id} control`)[0])).toContain(definition(RESEARCHER));
    expect(strings(sentTo(`${id} direct`).at(-1)!.messages).join("\n")).toContain(`The report of the control, ${id}.`);
  });

  eachRun("%s as %s: its file is not there, that of another agent is", (_, __, agent, id) => {
    const own = answerTo(`${id} direct`, read(agent).input);
    expect([own.error, own.text]).toEqual([true, expect.stringContaining("File does not exist")]);
    const other = answerTo(`${id} direct`, read(RESEARCHER).input);
    expect(other.error).toBe(false);
    expect(other.text.replace(/^ *\d+(\t|→)/gm, "").replace(/\r\n/g, "\n")).toContain(definition(RESEARCHER)); // Read numbers the lines
  });

  eachRun("%s as %s: the session is offered the other nine", (_, __, agent, id) => {
    for (const way of ["direct", "indirect"]) {
      const said = strings([sentTo(`${id} ${way}`)[0].tools, sentTo(`${id} ${way}`)[0].messages]).join("\n");
      expect(ALL.filter((a) => said.includes(`- ${a}: `))).toEqual(ALL.filter((a) => a !== agent));
    }
  });

  test("only the candidates have a definition under test, in the system prompt of their own requests, and nothing went by unknown", () => {
    const tested = [PLANNER, CREATOR, ALONE].map(definition);
    const has = (request: Request) => tested.map((d) => systemOf(request).includes(d));
    for (const { agent, config, id } of RUNS) {
      for (const task of ["direct", "indirect"].flatMap((way) => sentTo(`${id} ${way}`))) {
        expect(has(task), id).toEqual([PLANNER, CREATOR, ALONE].map((a) => a === agent && config === "candidate"));
      }
      for (const task of ["between", "control"].flatMap((who) => sentTo(`${id} ${who}`))) expect(has(task), id).toEqual([false, false, false]);
      for (const way of ["direct", "indirect"]) expect(run[`${id} ${way}`]).toMatchObject({ measurementError: undefined, isError: false });
    }
    // Where the stub puts what it cannot place.
    for (const request of api.requests("?")) {
      expect(has(request)).toEqual([false, false, false]);
      expect(strings(request).join("\n")).not.toContain("own-definition-7f3a");
    }
  });

  test("a plugin that is left without an agent does no harm: the session runs, and its list of skills is complete", () => {
    expect(run.alone).toMatchObject({ text: "ok", isError: false, measurementError: undefined, skillListing: { visibility: "complete", gaps: [] } });
    expect(sentTo("alone")).toHaveLength(1);
    expect(api.tools(ask("alone"))).toContain("Read");
    expect(api.tools(ask("alone")).filter((t) => t === "Agent" || t === "Task")).toEqual([]);
  });
});
