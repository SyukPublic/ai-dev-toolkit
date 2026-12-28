/**
 * The two folders a session of the agent tier works with (workspace.ts): the plugins and the workspace, each without the definition
 * of the agent under test and with everything else, and no session at all where that cannot be had.
 *
 * No model and no CLI: the SDK is a mock, and the folders are the ones IT was given, not those of another call of the harness. What
 * has to be in them is worked out here, from the files on disk and a table written by hand. That the CLI then finds no such
 * agent: runtime/own-definition.test.ts.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { EVALS_DIR, PLUGINS_DIR, WORKSPACE_TEMPLATE } from "./artifacts/paths.js";
import { endTempRoot, startTempRoot } from "./temp-root.js";

const query = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));

/** By hand: a mistake in finding the agents must not agree with itself. */
const AGENTS = [
  ["architecture-review", "architecture-reviewer"],
  ["dataplane-engineering", "dataplane-reviewer"],
  ["research-tools", "brainstormer"],
  ["research-tools", "researcher"],
  ["sdd-engineering", "implementation-planner"],
  ["sdd-engineering", "implementer"],
  ["sdd-engineering", "plan-verifier"],
  ["sdd-engineering", "spec-creator"],
  ["sdd-engineering", "spec-importer"],
  ["sdd-engineering", "test-writer"],
];

/** Name → SHA-256 of every file below a folder. A link is told by where it leads; files behind one to a folder are listed as well. */
type Files = Record<string, string>;
function filesIn(dir: string): Files {
  const out: Files = {};
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (e.isDirectory()) continue;
    const path = join(e.parentPath, e.name);
    out[relative(dir, path).replace(/\\/g, "/")] = e.isSymbolicLink() ? `link to ${readlinkSync(path)}` : createHash("sha256").update(readFileSync(path)).digest("hex");
  }
  return out;
}
const foldersIn = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
/** The files without exactly one of them, which has to be there: "nothing is missing" must not pass for "it is left out". */
function less(files: Files, name: string): Files {
  if (!(name in files)) throw new Error(`INCONCLUSIVE: there is no ${name} to leave out`);
  return Object.fromEntries(Object.entries(files).filter(([n]) => n !== name));
}
/** What a workspace holds: the host project, and the skills and agents of the plugins in its `.claude/`. */
function assembled(host: string, plugins: Files): Files {
  const payload = Object.entries(plugins).flatMap(([name, hash]) => {
    const [, kind, rest] = /^[^/]+\/(skills\/|agents\/(?=[^/]+\.md$))(.+)$/.exec(name) ?? [];
    return kind ? [[`.claude/${kind}${rest}`, hash]] : [];
  });
  return { ...filesIn(host), ...Object.fromEntries(payload) };
}

/** Everything of a test: the sources it may change, and beside them the temp folder where the harness makes its copies. */
let base = "";
let sources = "";
let temp = "";
const at = (...path: string[]) => join(sources, ...path);
function write(path: string, text: string): void {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
}
/** The one kind that Windows lets everybody make. Elsewhere it is a symbolic link. */
const link = (target: string, path: string) => symlinkSync(at(target), at(path), "junction");
/** A folder or a file gives way to a link to it, and comes back. */
const behindALink = (path: string) => {
  mkdirSync(at("elsewhere"), { recursive: true });
  renameSync(at(path), at("elsewhere", "real"));
  link("elsewhere/real", path);
  return () => {
    rmSync(at(path)); // the link alone
    renameSync(at("elsewhere", "real"), at(path));
  };
};

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "eval-copies-"));
  sources = join(base, "sources");
  temp = join(base, "temp");
  for (const [plugin, agent] of [["demo", "helper"], ["demo", "lead"], ["other", "third"]]) {
    write(`plugins/${plugin}/.claude-plugin/plugin.json`, JSON.stringify({ name: plugin, version: "1.0.0" }));
    write(`plugins/${plugin}/agents/${agent}.md`, `---\nname: ${agent}\ntools: Read, Skill${agent === "lead" ? ", Agent" : ""}\n---\n\nThe definition of ${agent}.\n`);
  }
  write("plugins/demo/skills/one/SKILL.md", "---\nname: one\ndescription: d\n---\n\nSkill one.\n");
  write("plugins/demo/skills/one/references/more.md", "More.\n");
  write("host/CLAUDE.md", "The host project.\n");
  write("host/docs/decisions.md", "Its decisions.\n");
  write("host/.claude/notes.md", "Its own notes.\n");
  write("host/.claude/agents/theirs.md", "An agent of its own.\n");

  mkdirSync(temp);
  for (const k of ["TEMP", "TMP", "TMPDIR"]) vi.stubEnv(k, temp);
  for (const k of ["EVAL_TEMP_ROOT", "EVAL_KEEP_TEMP", "EVAL_CONFIG", "EVAL_AGENT_RUN"]) vi.stubEnv(k, undefined);
  vi.stubEnv("EVAL_BACKEND", "subscription"); // the mock stands in for this one only
  vi.stubEnv("EVAL_QUIET", "1");
  query.mockReset();
  query.mockImplementation(async function* () {
    yield { type: "result", subtype: "success", result: "ok", num_turns: 1 };
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** The harness, loaded afresh under this environment and with a temp root of its own, which it takes for the one of its run. */
async function harness(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const root = startTempRoot();
  return { root, load: await import("./artifacts/load.js"), tasks: await import("./tasks.js"), workspace: await import("./workspace.js") };
}
type Harness = Awaited<ReturnType<typeof harness>>;
const artificial = () => harness({ EVAL_PLUGINS_DIR: at("plugins") });

/** The folders that the last session was given. */
function given(): { plugins: string; workspace: string } {
  const { plugins, cwd } = query.mock.calls.at(-1)![0].options;
  const roots = new Set<string>(plugins.map((p: { path: string }) => dirname(p.path)));
  expect(roots.size).toBe(1);
  const [root] = roots;
  expect(plugins.map((p: { path: string }) => basename(p.path)).sort()).toEqual(foldersIn(root));
  return { plugins: root, workspace: cwd };
}

describe("the plugins of this repository", () => {
  test("have the ten agents of the table", () => {
    const found = foldersIn(PLUGINS_DIR).flatMap((plugin) => {
      const dir = join(PLUGINS_DIR, plugin, "agents");
      return existsSync(dir) ? readdirSync(dir).map((f) => [plugin, f.replace(/\.md$/, "")]) : [];
    });
    expect(found.sort()).toEqual(AGENTS);
  });

  test("as a baseline each agent finds everything in both folders but its own definition, and so they were recorded", async () => {
    const { root, tasks } = await harness({ EVAL_CONFIG: "baseline" });
    const plugins = filesIn(PLUGINS_DIR);
    const agentsFor: Record<string, string[]> = {};
    for (const [plugin, agent] of AGENTS) {
      await tasks.agentTask("prompt", agent);
      const has = given();
      const files = less(plugins, `${plugin}/agents/${agent}.md`);
      for (const [dir, expected] of [[has.plugins, files], [has.workspace, assembled(WORKSPACE_TEMPLATE, files)]] as const) {
        const found = filesIn(dir);
        expect(found, `${basename(dir)} for ${agent}`).toEqual(expected);
        // The record is made when a copy is finished, and at the end the copy is compared with it: nothing is taken out later.
        const { entries } = JSON.parse(readFileSync(`${dir}.json`, "utf8")) as { entries: Files };
        expect(Object.fromEntries(Object.entries(entries).filter(([name]) => !name.endsWith("/")))).toEqual(expected);
      }
      agentsFor[agent] = foldersIn(has.plugins).flatMap((p) => (existsSync(join(has.plugins, p, "agents")) ? readdirSync(join(has.plugins, p, "agents")) : []));
    }
    // By name, whatever the comparison above makes of it: another agent of the same plugin stays.
    for (const [agent, other] of [["implementation-planner", "spec-creator"], ["spec-creator", "implementation-planner"]]) {
      expect(agentsFor[agent].filter((f) => [`${agent}.md`, `${other}.md`].includes(f))).toEqual([`${other}.md`]);
    }

    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    endTempRoot(root);
    expect([existsSync(root), said.mock.calls]).toEqual([false, []]);
  }, 120_000);

  test("every case with a host project of its own gets that project, and not the definition of its agent", async () => {
    const { tasks } = await harness();
    const plugins = filesIn(PLUGINS_DIR);
    const hosts = new Set<string>();
    const pairs = new Set<string>();
    const compared = new Map<string, string>(); // a copy of the plugins → the agent it was compared for
    let cases = 0;
    for (const [plugin, agent] of AGENTS) {
      const suite = join(EVALS_DIR, "plugins", plugin, "agents", agent, `${agent}.cases.ts`);
      for (const { hostProject } of (await import(pathToFileURL(suite).href)).cases as { hostProject?: string }[]) {
        if (!hostProject) continue;
        cases++;
        if (pairs.has(agent + hostProject)) continue;
        pairs.add(agent + hostProject);
        hosts.add(hostProject);
        await tasks.agentTask("prompt", agent, { hostProject });
        const has = given();
        const files = less(plugins, `${plugin}/agents/${agent}.md`);
        expect(filesIn(has.workspace), `${agent} in ${hostProject}`).toEqual(assembled(hostProject, files));
        if (compared.get(has.plugins) !== agent) expect(filesIn(has.plugins), `the plugins for ${agent} in ${hostProject}`).toEqual(files);
        compared.set(has.plugins, agent);
      }
    }
    expect([cases, hosts.size]).toEqual([20, 8]);
    for (const host of [...hosts, WORKSPACE_TEMPLATE]) expect(existsSync(join(host, ".claude"))).toBe(false);
  }, 120_000);
});

test("copies are shared by the agent that is left out, and workspaces by the host project as well", async () => {
  const { tasks, workspace } = await artificial();
  const T = undefined;
  const H = at("host");
  const complete = (host?: string) => ({ plugins: dirname(workspace.evalPlugins().plugins[0].path), workspace: workspace.evalWorkspace(host) });
  const agent = async (name: string, hostProject?: string) => (await tasks.agentTask("prompt", name, { hostProject }), given());
  const calls: [string, { plugins: string; workspace: string }, string | undefined, string | undefined][] = [
    ["P0 W0", complete(), undefined, T],
    ["PA WA", await agent("helper"), "helper", T],
    ["PB WB", await agent("lead"), "lead", T],
    ["PA WA", await agent("helper"), "helper", T],
    ["PA WHA", await agent("helper", H), "helper", H],
    ["PB WHB", await agent("lead", H), "lead", H],
    ["P0 W0", complete(), undefined, T],
  ];
  // The sign of a path is the one it got when it was first seen, so the same sign is the same path and another one another path.
  const signs = new Map<string, string>();
  for (const [expected, has] of calls) {
    const [p, w] = expected.split(" ");
    if (!signs.has(has.plugins)) signs.set(has.plugins, p);
    if (!signs.has(has.workspace)) signs.set(has.workspace, w);
  }
  expect(calls.map(([, has]) => `${signs.get(has.plugins)} ${signs.get(has.workspace)}`)).toEqual(calls.map(([expected]) => expected));
  expect([...signs.values()].sort()).toEqual(["P0", "PA", "PB", "W0", "WA", "WB", "WHA", "WHB"]);

  const all = filesIn(at("plugins"));
  for (const [sign, has, name, host] of calls) {
    const files = name ? less(all, `demo/agents/${name}.md`) : all;
    expect(filesIn(has.plugins), sign).toEqual(files);
    expect(filesIn(has.workspace), sign).toEqual(assembled(host ?? WORKSPACE_TEMPLATE, files));
  }
});

describe("refused before a session, with the sources as they were and nothing unfinished kept", () => {
  /** Copies that were begun and never finished: a finished one has its record beside it. */
  const unfinished = (root: string) => readdirSync(root).filter((f) => f !== "run.json" && !f.endsWith(".json") && !existsSync(join(root, `${f}.json`)));

  /**
   * The call fails for this reason; then the cause is taken away, and the same call in the same process has to work. So the
   * failure left nothing behind that a later session would be given.
   */
  async function refused(h: Harness, call: () => unknown, why: RegExp, repair: () => void) {
    const before = filesIn(sources);
    const error = await (async () => call())().then(() => undefined, (e: Error) => e);
    expect(filesIn(sources), "a source was changed").toEqual(before);
    expect(error?.message ?? "it was not refused").toMatch(why);
    expect(query).not.toHaveBeenCalled();
    expect(unfinished(h.root)).toEqual([]);
    repair();
    await call();
  }
  /** After the repair: the session was given both folders, whole and without the definition. */
  function right(agent = "helper", host?: string) {
    expect(query).toHaveBeenCalledTimes(1);
    const files = less(filesIn(at("plugins")), `demo/agents/${agent}.md`);
    expect(filesIn(given().plugins)).toEqual(files);
    expect(filesIn(given().workspace)).toEqual(assembled(host ?? WORKSPACE_TEMPLATE, files));
  }

  test.each([
    // On Windows a junction, behind which nobody could read a file. It is `lstat` that is asked, as for a link to a file.
    ["the file itself", "plugins/demo/agents/helper.md"],
    ["the folder agents/ of the plugin", "plugins/demo/agents"],
    ["the folder of the plugin", "plugins/demo"],
    ["the folder of all plugins", "plugins"],
  ])("a link in the way of the definition: %s", async (_, path) => {
    const repair = behindALink(path);
    const h = await artificial();
    await refused(h, () => h.tasks.agentTask("prompt", "helper"), /^agent 'helper' cannot be left out of the copies: .* is a link, or not what it should be$/, repair);
    right();
  });

  test("another file of the plugins changes after their digest was taken", async () => {
    const h = await artificial();
    const file = at("plugins/demo/skills/one/SKILL.md");
    const was = readFileSync(file);
    h.workspace.pluginsDigest();
    writeFileSync(file, "Something else.\n");
    await refused(h, () => h.tasks.agentTask("prompt", "helper"), /changed while it was copied; run again$/, () => writeFileSync(file, was));
    right();
  });

  test.each(["candidate", "baseline"])("%s: only the definition changes, after it was read for the session and before the copy is made", async (EVAL_CONFIG) => {
    const h = await harness({ EVAL_PLUGINS_DIR: at("plugins"), EVAL_CONFIG });
    const file = at("plugins/demo/agents/helper.md");
    const was = readFileSync(file);
    const before = filesIn(sources);
    const { agentTools } = h.load; // the last thing that is read of it
    const reads = vi.spyOn(h.load, "agentTools").mockImplementationOnce((name) => {
      const tools = agentTools(name);
      writeFileSync(file, `${was}Another state.\n`);
      return tools;
    });
    const error = await h.tasks.agentTask("prompt", "helper").then(() => undefined, (e: Error) => e);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(filesIn(sources), "INCONCLUSIVE: it did not change").not.toEqual(before);
    expect(error?.message ?? "it was not refused").toMatch(/changed while it was copied; run again$/);
    expect(query).not.toHaveBeenCalled();
    expect(unfinished(h.root)).toEqual([]);
    writeFileSync(file, was);
    await h.tasks.agentTask("prompt", "helper");
    right();
  });

  describe.each<[string, (h: Harness, agent: string) => unknown]>([
    ["agentTask", (h, agent) => h.tasks.agentTask("prompt", agent)],
    ["evalPlugins", (h, agent) => h.workspace.evalPlugins(agent)],
    ["evalWorkspace", (h, agent) => h.workspace.evalWorkspace(undefined, agent)],
  ])("a name, asked of %s", (_, call) => {
    test("that no plugin has", async () => {
      const h = await artificial();
      await refused(h, () => call(h, "absent"), /^agent 'absent' not found in any plugin/, () => write("plugins/demo/agents/absent.md", "---\nname: absent\ntools: Read\n---\n\nNew.\n"));
    });
    test("that two plugins have", async () => {
      write("plugins/other/agents/helper.md", "Another one.\n");
      const h = await artificial();
      await refused(h, () => call(h, "helper"), /^agent 'helper' is ambiguous — shipped by plugins: demo, other\./, () => rmSync(at("plugins/other/agents/helper.md")));
    });
  });

  test.each<[string, (h: Harness) => object]>([
    ["a complete workspace", (h) => ({ cwd: h.workspace.evalWorkspace() })],
    ["undefined", () => ({ cwd: undefined })],
    ["a complete workspace, under a key that a spread does not see", (h) => Object.defineProperty({}, "cwd", { value: h.workspace.evalWorkspace(), enumerable: false })],
  ])("a working folder from the caller: %s", async (_, made) => {
    const h = await artificial();
    let opts = made(h);
    await refused(h, () => h.tasks.agentTask("prompt", "helper", opts), /^agentTask prepares the working folder itself; name a hostProject instead$/, () => (opts = {}));
    right();
  });

  test("a host project with a definition of its own for the agent under test, and only for that one", async () => {
    write("host/.claude/agents/helper.md", "The helper of the host project.\n");
    const h = await artificial();
    const hostProject = at("host");
    await h.tasks.agentTask("prompt", "lead", { hostProject });
    // As ever for the others: in the copy the plugins win, and the source is not touched.
    expect(filesIn(given().workspace)).toEqual(assembled(hostProject, less(filesIn(at("plugins")), "demo/agents/lead.md")));
    query.mockClear();
    await refused(h, () => h.tasks.agentTask("prompt", "helper", { hostProject }), /^host project .*host has a definition of its own for the agent under test, \.claude\/agents\/helper\.md;/, () =>
      rmSync(at("host/.claude/agents/helper.md")));
    right("helper", hostProject);
  });

  test.each([
    ["the project itself", "host"],
    ["its .claude/", "host/.claude"],
    ["its .claude/agents/", "host/.claude/agents"],
  ])("a host project with a link where the harness writes: %s", async (_, path) => {
    const repair = behindALink(path);
    const h = await artificial();
    await refused(h, () => h.tasks.agentTask("prompt", "helper", { hostProject: at("host") }), /^host project .* is a link, and the harness would write through it$/, repair);
    right("helper", at("host"));
  });

  test("the same without an agent to leave out, as for every other mode", async () => {
    write("elsewhere/skills/one/SKILL.md", "A file of somebody else.\n");
    link("elsewhere/skills", "host/.claude/skills");
    const h = await artificial();
    await refused(h, () => h.workspace.evalWorkspace(at("host")), /\.claude.skills is a link, and the harness would write through it$/, () => rmSync(at("host/.claude/skills")));
    expect(filesIn(h.workspace.evalWorkspace(at("host")))).toEqual(assembled(at("host"), filesIn(at("plugins"))));
    expect(readFileSync(at("elsewhere/skills/one/SKILL.md"), "utf8")).toBe("A file of somebody else.\n");
  });

  test("a workspace alone, as the workflow tier has it: the plugins change after they were listed for it", async () => {
    const h = await artificial();
    const file = at("plugins/demo/skills/one/SKILL.md");
    const was = readFileSync(file);
    const paths = await import("./artifacts/paths.js");
    const { listAgents } = paths;
    const listed = vi.spyOn(paths, "listAgents").mockImplementationOnce(() => {
      writeFileSync(file, "Something else.\n");
      return listAgents();
    });
    expect(() => h.workspace.evalWorkspace()).toThrow(/plugins changed after the digest of the plugins was taken; run again$/);
    expect(listed).toHaveBeenCalledTimes(1);
    expect(unfinished(h.root)).toEqual([]);
    writeFileSync(file, was);
    expect(filesIn(h.workspace.evalWorkspace())).toEqual(assembled(WORKSPACE_TEMPLATE, filesIn(at("plugins"))));
  });

  /** The first session of a process has its copies, and then the plugins change. The modules are not loaded again in between. */
  describe.each(["candidate", "baseline"])("a later session of the same process, %s", (EVAL_CONFIG) => {
    const own = "plugins/demo/agents/lead.md";
    const other = "plugins/demo/agents/helper.md";
    const sent = () => query.mock.calls.at(-1)![0].options;
    const load = () => harness({ EVAL_PLUGINS_DIR: at("plugins"), EVAL_CONFIG });
    async function first(loaded?: Harness) {
      const h = loaded ?? (await load());
      await h.tasks.agentTask("prompt", "lead", { hostProject: at("host") });
      right("lead", at("host"));
      const [folders, { systemPrompt, allowedTools }, digest] = [given(), sent(), h.workspace.pluginsDigest()];
      expect([systemPrompt, allowedTools]).toEqual([EVAL_CONFIG === "candidate" ? "The definition of lead.\n" : undefined, ["Read", "Skill", "Agent"]]);
      const copies = () => [filesIn(folders.plugins), filesIn(folders.workspace)];
      const made = copies();
      /** The same session again: from the same two folders, which are as they were made, with the same text, tools and digest. */
      const asBefore = () => {
        expect(given()).toEqual(folders);
        expect(copies()).toEqual(made);
        expect(sent()).toMatchObject({ allowedTools });
        expect(sent().systemPrompt).toBe(systemPrompt);
        expect(h.workspace.pluginsDigest()).toBe(digest);
      };
      const session = (host = "host") => h.tasks.agentTask("prompt", "lead", { hostProject: at(host) });
      await session();
      expect(query).toHaveBeenCalledTimes(2);
      asBefore();
      query.mockClear();
      /** The way back, for `refused`: up to here the copies are untouched. */
      const back = (path: string, was: Buffer) => () => {
        expect(copies()).toEqual(made);
        writeFileSync(at(path), was);
      };
      return { h, session, folders, asBefore, back };
    }

    test("the definition of the agent under test has another text and other tools", async () => {
      const { h, session, asBefore, back } = await first();
      const was = readFileSync(at(own));
      write(own, "---\nname: lead\ntools: Read\n---\n\nAnother definition.\n");
      await refused(h, session, /lead\.md changed after the digest of the plugins was taken; run again$/, back(own, was));
      expect(query).toHaveBeenCalledTimes(1);
      asBefore();
    });

    test("the definition has moved to another plugin, and there it has another text and other tools", async () => {
      const { h, session, asBefore, back } = await first();
      const there = "plugins/other/agents/lead.md";
      const was = readFileSync(at(own));
      rmSync(at(own));
      write(there, "---\nname: lead\ntools: Read\n---\n\nAnother definition.\n");
      await refused(h, session, /other.agents.lead\.md changed after the digest of the plugins was taken; run again$/, () => {
        rmSync(at(there));
        back(own, was)();
      });
      expect(query).toHaveBeenCalledTimes(1);
      asBefore();
    });

    test("a first attempt to take the digest failed, and later the definition is back where that attempt read it", async () => {
      const there = "plugins/other/agents/lead.md";
      const late = at("plugins/other/agents/third.md"); // the digest reads it after `there`
      const was = readFileSync(at(own));
      const move = () => {
        rmSync(at(own));
        write(there, "---\nname: lead\ntools: Read\n---\n\nAnother definition.\n");
      };
      // There is no easy way to an unreadable file on Windows, so the harness gets an `fs` that fails at this one, once.
      const failure = Object.assign(new Error(`EACCES: permission denied, open '${late}'`), { code: "EACCES" });
      const reads: unknown[] = [];
      vi.doMock("node:fs", async (original) => {
        const fs = await original<typeof import("node:fs")>();
        const readFileSync = (...args: Parameters<typeof fs.readFileSync>) => {
          const fails = args[0] === late && !reads.includes(late);
          reads.push(args[0]);
          if (fails) throw failure;
          return fs.readFileSync(...args);
        };
        return { ...fs, readFileSync };
      });
      const loaded = await load().finally(() => vi.doUnmock("node:fs"));

      move();
      const error = await loaded.tasks.agentTask("prompt", "lead", { hostProject: at("host") }).then(() => undefined, (e: Error) => e);
      expect(error).toBe(failure);
      expect(reads.slice(-2), "INCONCLUSIVE: the definition was not read before the failure").toEqual([at(there), late]);
      expect(query).not.toHaveBeenCalled();
      expect(unfinished(loaded.root)).toEqual([]);

      rmSync(at(there));
      writeFileSync(at(own), was);
      const { h, session, asBefore, back } = await first(loaded);
      move();
      await refused(h, session, /other.agents.lead\.md changed after the digest of the plugins was taken; run again$/, () => {
        rmSync(at(there));
        back(own, was)();
      });
      expect(query).toHaveBeenCalledTimes(1);
      asBefore();
    });

    test("another agent has changed: no new workspace beside the older plugins, and the ready pair is still of one state", async () => {
      const { h, session, folders, asBefore, back } = await first();
      write("host2/CLAUDE.md", "Another host project.\n");
      const was = readFileSync(at(other));
      write(other, `${was}Another state.\n`);
      await session();
      asBefore();
      query.mockClear();
      await refused(h, () => session("host2"), /plugins changed after the digest of the plugins was taken; run again$/, back(other, was));
      right("lead", at("host2"));
      expect(given().plugins).toBe(folders.plugins);
      expect(given().workspace).not.toBe(folders.workspace);
      await session();
      asBefore();
    });
  });

  test("the same for a real agent (EVAL_AGENT_RUN=subagent), whose copies are complete", async () => {
    const own = "plugins/demo/agents/helper.md";
    write(own, "---\nname: helper\nmodel: opus\ntools: Read\n---\n\nThe definition of helper.\n"); // a real one needs a model
    const h = await harness({ EVAL_PLUGINS_DIR: at("plugins"), EVAL_AGENT_RUN: "subagent" });
    const session = (hostProject?: string) => h.tasks.agentTask("prompt", "helper", { hostProject });
    await session();
    expect(query).toHaveBeenCalledTimes(1);
    for (const [path, host, why] of [
      [own, undefined, /helper\.md changed after the digest of the plugins was taken; run again$/],
      ["plugins/demo/agents/lead.md", at("host"), /plugins changed after the digest of the plugins was taken; run again$/],
    ] as const) {
      query.mockClear();
      const was = readFileSync(at(path));
      write(path, `${was}Another state.\n`);
      await refused(h, () => session(host), why, () => writeFileSync(at(path), was));
      expect(query).toHaveBeenCalledTimes(1);
      expect(filesIn(join(query.mock.calls[0][0].options.cwd, ".claude/agents"))).toMatchObject(Object.fromEntries(["helper", "lead", "third"].map((a) => [`${a}.md`, expect.any(String)])));
    }
  });

  /** It reads the definition twice: `agentTask` the tools, and `runSubagent` the model, the effort and the skills. */
  describe("a real agent, and its definition changes once while a session is prepared", () => {
    const own = "plugins/demo/agents/lead.md";
    const state = (model: string, tools: string) => `---\nname: lead\nmodel: ${model}\ntools: ${tools}\n---\n\nThe definition of lead.\n`;
    const [before, after] = [state("opus", "Read, Agent"), state("sonnet", "Read")];
    async function started() {
      write(own, before);
      const h = await harness({ EVAL_PLUGINS_DIR: at("plugins"), EVAL_AGENT_RUN: "subagent" });
      return { h, session: () => h.tasks.agentTask("prompt", "lead").then(() => undefined, (e: Error) => e) };
    }
    /** What the SDK was given is of the first state, all of it. */
    function asDeclared() {
      expect(query).toHaveBeenCalledTimes(1);
      const { model, disallowedTools, plugins, cwd } = query.mock.calls[0][0].options;
      expect(model).toMatch(/^claude-opus-/);
      expect(disallowedTools).not.toContain("Agent");
      const files = filesIn(at("plugins"));
      expect(filesIn(dirname(plugins[0].path))).toEqual(files);
      expect(filesIn(cwd)).toEqual(assembled(WORKSPACE_TEMPLATE, files));
    }

    test("in the first session of a process, after its tools were read", async () => {
      const { h, session } = await started();
      const { agentTools } = h.load;
      const reads = vi.spyOn(h.load, "agentTools").mockImplementationOnce((name) => {
        const tools = agentTools(name);
        write(own, after);
        return tools;
      });
      expect((await session())?.message ?? "it was not refused").toMatch(/plugins changed while it was copied; run again$/);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(readFileSync(at(own), "utf8")).toBe(after);
      expect(query).not.toHaveBeenCalled();
      expect(unfinished(h.root)).toEqual([]);
      write(own, before);
      expect(await session()).toBeUndefined();
      asDeclared();
    });

    test("in a later session, before the model is read", async () => {
      const { h, session } = await started();
      expect(await session()).toBeUndefined();
      asDeclared();
      query.mockClear();
      const { declaredAgent } = h.load;
      const reads = vi.spyOn(h.load, "declaredAgent").mockImplementationOnce((name) => {
        write(own, after);
        return declaredAgent(name);
      });
      expect((await session())?.message ?? "it was not refused").toMatch(/lead\.md changed after the digest of the plugins was taken; run again$/);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(query).not.toHaveBeenCalled();
      write(own, before);
      expect(await session()).toBeUndefined();
      asDeclared();
    });
  });

  /** A link in the place of the file as above, so nobody can read it on Windows, and this asks `confirmDefinition` alone. */
  test("a definition that is a link is confirmed only if it was one when the digest was taken", async () => {
    const changed = /changed after the digest of the plugins was taken; run again$/;
    const back = behindALink("plugins/demo/agents/helper.md");
    const linked = (await artificial()).workspace;
    linked.pluginsDigest();
    expect(() => linked.confirmDefinition("helper")).not.toThrow();
    back();
    expect(() => linked.confirmDefinition("helper")).toThrow(changed);

    const { workspace } = await artificial();
    workspace.pluginsDigest();
    const again = behindALink("plugins/demo/agents/helper.md");
    expect(() => workspace.confirmDefinition("helper")).toThrow(changed);
    renameSync(at("plugins/demo/agents/helper.md"), at("plugins/other/agents/helper.md")); // the link, not what is behind it
    expect(() => workspace.confirmDefinition("helper")).toThrow(changed);
    renameSync(at("plugins/other/agents/helper.md"), at("plugins/demo/agents/helper.md"));
    again();
    expect(() => workspace.confirmDefinition("helper")).not.toThrow();
  });
});

test("through the runners: an agent case runs in its host project without the definition, a skill and a retrieval case with one do not run", async () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EVAL_|VITEST|TEST$|NODE_ENV$)/.test(k)));
  const vitest = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
  const report = join(base, "report.json");
  const args = [vitest, "run", "--config", "src/host-fixture/vitest.config.ts", "--reporter=json", `--outputFile=${report}`];
  const results = join(base, "results");
  const out = join(base, "out");
  mkdirSync(out);
  const child = spawn(process.execPath, args, {
    cwd: EVALS_DIR,
    env: { ...env, EVAL_PLUGINS_DIR: at("plugins"), EVAL_RESULTS_DIR: results, FIXTURE_HOST: at("host"), FIXTURE_OUT: out },
    stdio: "ignore",
  });
  const code = await new Promise((done) => child.on("close", done));

  const { testResults } = JSON.parse(readFileSync(report, "utf8")) as { testResults: { assertionResults: { fullName: string; status: string; failureMessages: string[] }[] }[] };
  const ended = testResults.flatMap((f) => f.assertionResults).map((t) => [t.fullName, t.status, t.failureMessages.join().split("\n")[0]]);
  const refusal = `Error: only a case of the agent tier can name a hostProject, so the session was not started: ${at("host")}`;
  expect(ended).toEqual([
    ["agent:helper in its host project", "passed", ""],
    ["skill:one in its host project", "failed", refusal],
    ["retrieval:one in its host project", "failed", refusal],
  ]);
  expect(code).toBe(1);
  expect(readdirSync(out)).toEqual(["agent"]); // the only session there was
  const files = less(filesIn(at("plugins")), "demo/agents/helper.md");
  expect(filesIn(join(out, "agent", "plugins"))).toEqual(files);
  expect(filesIn(join(out, "agent", "workspace"))).toEqual(assembled(at("host"), files));
  expect(readFileSync(join(results, "records.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).outcome)).toEqual([true]);
}, 60_000);
