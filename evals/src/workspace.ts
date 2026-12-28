/**
 * The assembled eval workspace — the KEY adaptation for running plugin assets as project assets.
 *
 * In production these plugins are installed via the marketplace and their skills/agents are
 * addressed with a namespace (`engineering-paved-path:security`). The Agent SDK, however, loads
 * on-disk project config from `<cwd>/.claude/` — so instead of installing plugins for every eval
 * run, we assemble a THROWAWAY project directory, once per process, host project and agent that is left out of it:
 *
 *   <the run's temp folder>/marketplace-eval-ws-XXXX/
 *   ├── CLAUDE.md + docs/ + src/     ← copied from evals/workspace-template/ (a small, neutral
 *   │                                   host project with a "Read when" routing table and
 *   │                                   documented layer contracts the suites assert against)
 *   └── .claude/
 *       ├── skills/<name>/           ← copied from plugins/<plugin>/skills/<name>/
 *       └── agents/<name>.md         ← copied from plugins/<plugin>/agents/<name>.md, the agent under test excepted
 *
 * The tool tiers (agentTask, workflowTask) run with cwd = this workspace, so skills activate and
 * agents dispatch as PLAIN PROJECT assets (unnamespaced). That is a deliberate, documented
 * simplification: it measures the artifacts' behavior without requiring a `claude plugin install`
 * step per run. See evals/README.md.
 *
 * A case may name its own host project (`AgentCase.hostProject`) when it needs documents the
 * shared template should not carry, e.g. decision records: adding those to the template would change
 * what every other suite reads. It replaces the template, the plugins' payload stays the same.
 *
 * The workspace is read-mostly (workflowTask hard-blocks Write/Edit/Bash) and is rebuilt on the next
 * run. The run removes it when it ends, unless something in it has changed (temp-root.ts).
 *
 * The agent tier loads no project settings, so nothing in that `.claude/` is a skill to it: the Skill tool
 * answered `Unknown skill` to every plugin skill an agent asked for. `evalPlugins()` gives it the plugins the
 * way an installation does, from a throwaway copy and under their real names (`engineering-paved-path:security`).
 *
 * WITHOUT THE AGENT UNDER TEST. The agent tier injects its definition as the system prompt, or as a baseline leaves it out. A
 * session that finds the same agent in the catalogue of the plugins, or its file in the workspace, gets the definition another
 * way: a baseline would then measure the artifact it is meant to lack. So in that mode both copies are made without this one file,
 * for candidate and baseline alike. It is not copied, rather than deleted afterwards: through a link a deletion could hit the
 * source. Everything else is there. This is no sandbox: the internet and other folders of the machine are not covered.
 *
 * ONE STATE OF THE PLUGINS. The digest on the records is taken once per process, and a copy is made once, while the definition is
 * read from the source for each session. So the digest is taken before the first reading, a copy is compared with it when it is
 * made, and the definition each time (`confirmDefinition`): a session of the agent tier gets everything from the state of the
 * digest, or it is not started.
 */

import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { SdkPluginConfig } from "@anthropic-ai/claude-agent-sdk";
import { QUIET } from "./config.js";
import { PLUGINS_DIR, WORKSPACE_TEMPLATE, agentFile, listAgents, listSkills, pluginNames } from "./artifacts/paths.js";
import { expectedSkills, type ExpectedSkill } from "./runtime/skill-listing.js";
import { tempFolder } from "./temp-root.js";

/** The one file that a copy is made without: where it is, and its name in the plugins, `<plugin>/agents/<name>.md`. */
interface Definition {
  file: string;
  name: string;
}

/**
 * The definition of the agent under test. Every folder on the way to it has to be a real one and the file a regular one. What
 * `cpSync` does with a link depends on the platform and on the call: it fails, or copies what is behind it, or makes a link again,
 * behind which the file would stay in reach of the session. None of these leaves the file out.
 */
function definitionOf(agentName: string): Definition {
  const file = agentFile(agentName);
  const folders = [PLUGINS_DIR, dirname(dirname(file)), dirname(file)];
  const wrong = folders.find((folder) => !isRealFolder(folder)) ?? (lstatSync(file).isFile() ? undefined : file);
  if (wrong) throw new Error(`agent '${agentName}' cannot be left out of the copies: ${wrong} is a link, or not what it should be`);
  return { file, name: nameOf(file) };
}

/** As the digest calls a file of the plugins. */
const nameOf = (file: string): string => relative(PLUGINS_DIR, file).replace(/\\/g, "/");

const isRealFolder = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isThere = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/**
 * To be called before the definition of the agent under test is read for a session, whatever the mode. From here on the state of the
 * plugins is settled: a new copy is compared with it, the omitted file included, and so is the definition that was read
 * (`confirmDefinition`). So a session cannot get the text or the tools of one state and the digest of another. `without`: the agent,
 * if the copies are to be made without it.
 */
export function settleDefinition(without?: string): void {
  if (without !== undefined) definitionOf(without);
  pluginsDigest();
}

const CHANGED = "changed after the digest of the plugins was taken; run again";

/**
 * To be called after the definition was read for a session, whatever the mode: it still has to be the one of the digest, in the same
 * place and with the same bytes. A file that was not there then is refused like one that has changed: the agent is found by its name,
 * so it may have moved to another plugin. Without this a later session of the process, for which the copies are ready, would get the
 * text and the tools of another state. It asks for one file and not for all, because everything else a session gets is in its copies.
 *
 * What is behind a definition that is a link to a file is not in the digest. Only a real agent can have one (`definitionOf`), and all
 * that is asked of it is that it was a link then as well.
 */
export function confirmDefinition(agentName: string): void {
  const file = agentFile(agentName);
  const is = lstatSync(file).isSymbolicLink() ? LINK : sha256(readFileSync(file));
  if (settled.get(nameOf(file)) !== is) throw new Error(`${file} ${CHANGED}`);
}

/** The first link in a host project where the harness is going to write: the project itself, its `.claude/`, or anything below. */
function linkIn(hostProject: string): string | undefined {
  const below = (path: string): string | undefined => {
    const found = lstatSync(path, { throwIfNoEntry: false });
    if (found?.isSymbolicLink()) return path;
    if (!found?.isDirectory()) return undefined;
    for (const entry of readdirSync(path)) {
      const link = below(join(path, entry));
      if (link) return link;
    }
    return undefined;
  };
  return lstatSync(resolve(hostProject)).isSymbolicLink() ? hostProject : below(join(hostProject, ".claude"));
}

const workspaces = new Map<string, string>();

/**
 * Assemble (once per process, host project and agent left out) and return the absolute path of the eval workspace. `without`: the
 * agent under test, whose definition is not to be in it. All that can be refused is refused before anything is written.
 */
export function evalWorkspace(hostProject: string = WORKSPACE_TEMPLATE, without?: string): string {
  const key = JSON.stringify([hostProject, without]);
  const assembled = workspaces.get(key);
  if (assembled) return assembled;
  if (!existsSync(hostProject)) {
    throw new Error(`host project missing: ${hostProject}`);
  }
  // The skills and agents are written into the copy of its `.claude/`. A copied link would lead that to the source.
  const link = linkIn(hostProject);
  if (link) throw new Error(`host project ${hostProject}: ${link} is a link, and the harness would write through it`);
  const omitted = without === undefined ? undefined : definitionOf(without);
  if (omitted && isThere(join(hostProject, ".claude", "agents", `${without}.md`))) {
    // Neither taken out nor kept in silence: it may be what the case is about, and then the case has to change.
    throw new Error(`host project ${hostProject} has a definition of its own for the agent under test, .claude/agents/${without}.md; a case about '${without}' cannot bring one`);
  }

  pluginsDigest(); // before anything is read for the copy
  const skills = listSkills();
  const agents = listAgents().filter((a) => a.file !== omitted?.file);
  const dir = tempFolder("marketplace-eval-ws-", (dir) => {
    cpSync(hostProject, dir, { recursive: true });
    const skillsDir = join(dir, ".claude", "skills");
    const agentsDir = join(dir, ".claude", "agents");
    mkdirSync(skillsDir, { recursive: true });
    mkdirSync(agentsDir, { recursive: true });
    for (const s of skills) cpSync(s.dir, join(skillsDir, s.name), { recursive: true });
    for (const a of agents) cpSync(a.file, join(agentsDir, `${a.name}.md`));
    if (without !== undefined && isThere(join(agentsDir, `${without}.md`))) throw new Error(`the definition of '${without}' is in the workspace, where it must not be`);
    // Read from the source, perhaps long after the plugins were copied for this agent, and both copies have to be of one state.
    if (digestOf(PLUGINS_DIR) !== pluginsDigest()) throw new Error(`${PLUGINS_DIR} ${CHANGED}`);
  });

  if (!QUIET) {
    console.log(
      `  eval workspace: ${dir} (${skills.length} skills, ${agents.length} agents from plugins/)`,
    );
  }
  workspaces.set(key, dir);
  return dir;
}

/** The skills a session in this workspace is offered when it loads the project settings. */
export const workspaceSkills = (workspace: string): ExpectedSkill[] =>
  expectedSkills(join(workspace, ".claude", "skills"));

export interface EvalPlugins {
  /** For the SDK option `plugins`. */
  plugins: SdkPluginConfig[];
  /** Their skills under the full names, `<plugin>:<skill>`. */
  skills: ExpectedSkill[];
  /** Where the copy of a plugin is, by the name in its manifest. */
  dirs: Record<string, string>;
}

const loadedPlugins = new Map<string | undefined, EvalPlugins>();

/**
 * Copy the plugins under test (once per process and agent left out) for sessions that load them as plugins. `without`: the agent
 * under test, whose definition is not to be in the copy.
 */
export function evalPlugins(without?: string): EvalPlugins {
  const loaded = loadedPlugins.get(without);
  if (loaded) return loaded;
  const names = pluginNames();
  if (names.length === 0) throw new Error(`no plugins in ${PLUGINS_DIR}`);
  const omitted = without === undefined ? undefined : definitionOf(without);
  const root = tempFolder("marketplace-eval-plugins-", (root) => {
    cpSync(PLUGINS_DIR, root, { recursive: true, ...(omitted ? { filter: (from: string) => from !== omitted.file } : {}) });
    if (omitted && (isThere(join(root, omitted.name)) || !isRealFolder(dirname(join(root, omitted.name))))) {
      throw new Error(`${omitted.name} was not left out of the copy of the plugins as it should be`);
    }
    // The digest on the records is of the plugins under test; what the sessions load is this copy of them. With the omitted file
    // added it has to be the same, so exactly that one is missing, and it still is what it was when the digest was taken.
    if (digestOf(root, omitted) !== pluginsDigest()) throw new Error(`${PLUGINS_DIR} changed while it was copied; run again`);
  });
  const manifestName = (n: string): string =>
    JSON.parse(readFileSync(join(root, n, ".claude-plugin", "plugin.json"), "utf8")).name;
  const copied: EvalPlugins = {
    plugins: names.map((n) => ({ type: "local", path: join(root, n), skipMcpDiscovery: true })),
    skills: names.flatMap((n) => expectedSkills(join(root, n, "skills"), `${manifestName(n)}:`)),
    dirs: Object.fromEntries(names.map((n) => [manifestName(n), join(root, n)])),
  };
  loadedPlugins.set(without, copied);
  return copied;
}

/**
 * `<plugin>:<name>` of an agent, as an installation names it. It is asked for a real agent only, right after its model, effort and
 * skills were read (run-subagent.ts), which is the last reading of the definition. So that is confirmed here.
 */
export function agentType(agentName: string): string {
  const file = nameOf(agentFile(agentName));
  const root = Object.entries(evalPlugins().dirs).find(([, dir]) => basename(dir) === file.split("/")[0]);
  confirmDefinition(agentName);
  return `${root![0]}:${agentName}`;
}

let digest: string | undefined;
/** Name → SHA-256 of every file that is in the digest, and `LINK` for a link, which is not in it. Empty as long as there is no digest. */
let settled = new Map<string, string>();
const LINK = "a link";

/**
 * Which revision of the plugins a row was measured on: a hash of their files, so a dirty tree has one too. It is of the source, with
 * the definition of the agent under test, also where the session was given a copy without it. Taken once per process: a change of the
 * plugins after that is refused where it would reach a session of the agent tier or a new copy, and is not looked for elsewhere.
 */
export function pluginsDigest(): string {
  if (digest === undefined) {
    // Both or neither: what an attempt noted before it failed is not of the state that a later one finds.
    const noted = new Map<string, string>();
    digest = digestOf(PLUGINS_DIR, undefined, noted);
    settled = noted;
  }
  return digest;
}

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

/** `added`: a file from elsewhere that counts as if it were in the folder. `each`: is given what `settled` holds. */
function digestOf(dir: string, added?: Definition, each?: Map<string, string>): string {
  const hash = createHash("sha256");
  const files = added ? [added] : [];
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const file = join(e.parentPath, e.name);
    const name = relative(dir, file).replace(/\\/g, "/");
    if (e.isFile()) files.push({ file, name });
    else if (e.isSymbolicLink()) each?.set(name, LINK);
  }
  files.sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const { file, name } of files) {
    const data = readFileSync(file);
    hash.update(`${name}\0`).update(data).update("\0");
    each?.set(name, sha256(data));
  }
  return hash.digest("hex").slice(0, 12);
}
