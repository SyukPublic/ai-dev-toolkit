/**
 * The assembled eval workspace — the KEY adaptation for running plugin assets as project assets.
 *
 * In production these plugins are installed via the marketplace and their skills/agents are
 * addressed with a namespace (`engineering-paved-path:security`). The Agent SDK, however, loads
 * on-disk project config from `<cwd>/.claude/` — so instead of installing plugins for every eval
 * run, we assemble a THROWAWAY project directory once per process:
 *
 *   <the run's temp folder>/marketplace-eval-ws-XXXX/
 *   ├── CLAUDE.md + docs/ + src/     ← copied from evals/workspace-template/ (a small, neutral
 *   │                                   host project with a "Read when" routing table and
 *   │                                   documented layer contracts the suites assert against)
 *   └── .claude/
 *       ├── skills/<name>/           ← copied from plugins/<plugin>/skills/<name>/
 *       └── agents/<name>.md         ← copied from plugins/<plugin>/agents/<name>.md
 *
 * The tool tiers (agentTask, workflowTask) run with cwd = this workspace, so skills activate and
 * agents dispatch as PLAIN PROJECT assets (unnamespaced). That is a deliberate, documented
 * simplification: it measures the artifacts' behavior without requiring a `claude plugin install`
 * step per run. See evals/README.md.
 *
 * A case may name its own host project (`QualityCase.hostProject`) when it needs documents the
 * shared template should not carry, e.g. decision records: adding those to the template would change
 * what every other suite reads. It replaces the template, the plugins' payload stays the same.
 *
 * The workspace is read-mostly (workflowTask hard-blocks Write/Edit/Bash) and is rebuilt on the next
 * run. The run removes it when it ends, unless something in it has changed (temp-root.ts).
 *
 * The agent tier loads no project settings, so nothing in that `.claude/` is a skill to it: the Skill tool
 * answered `Unknown skill` to every plugin skill an agent asked for. `evalPlugins()` gives it the plugins the
 * way an installation does, from a throwaway copy and under their real names (`engineering-paved-path:security`).
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, join, relative } from "node:path";
import type { SdkPluginConfig } from "@anthropic-ai/claude-agent-sdk";
import { QUIET } from "./config.js";
import { PLUGINS_DIR, WORKSPACE_TEMPLATE, agentFile, listAgents, listSkills, pluginNames } from "./artifacts/paths.js";
import { expectedSkills, type ExpectedSkill } from "./runtime/skill-listing.js";
import { tempFolder } from "./temp-root.js";

const workspaces = new Map<string, string>();

/** Assemble (once per process and host project) and return the absolute path of the eval workspace. */
export function evalWorkspace(hostProject: string = WORKSPACE_TEMPLATE): string {
  const assembled = workspaces.get(hostProject);
  if (assembled) return assembled;
  if (!existsSync(hostProject)) {
    throw new Error(`host project missing: ${hostProject}`);
  }

  const skills = listSkills();
  const agents = listAgents();
  const dir = tempFolder("marketplace-eval-ws-", (dir) => {
    cpSync(hostProject, dir, { recursive: true });
    const skillsDir = join(dir, ".claude", "skills");
    const agentsDir = join(dir, ".claude", "agents");
    mkdirSync(skillsDir, { recursive: true });
    mkdirSync(agentsDir, { recursive: true });
    for (const s of skills) cpSync(s.dir, join(skillsDir, s.name), { recursive: true });
    for (const a of agents) cpSync(a.file, join(agentsDir, `${a.name}.md`));
  });

  if (!QUIET) {
    console.log(
      `  eval workspace: ${dir} (${skills.length} skills, ${agents.length} agents from plugins/)`,
    );
  }
  workspaces.set(hostProject, dir);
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

let loadedPlugins: EvalPlugins | undefined;

/** Copy the plugins under test (once per process) for sessions that load them as plugins. */
export function evalPlugins(): EvalPlugins {
  if (loadedPlugins) return loadedPlugins;
  const names = pluginNames();
  if (names.length === 0) throw new Error(`no plugins in ${PLUGINS_DIR}`);
  const root = tempFolder("marketplace-eval-plugins-", (root) => {
    cpSync(PLUGINS_DIR, root, { recursive: true });
    // The digest on the records is of the plugins under test; what the sessions load is this copy of them.
    if (digestOf(root) !== pluginsDigest()) throw new Error(`${PLUGINS_DIR} changed while it was copied; run again`);
  });
  const manifestName = (n: string): string =>
    JSON.parse(readFileSync(join(root, n, ".claude-plugin", "plugin.json"), "utf8")).name;
  loadedPlugins = {
    plugins: names.map((n) => ({ type: "local", path: join(root, n), skipMcpDiscovery: true })),
    skills: names.flatMap((n) => expectedSkills(join(root, n, "skills"), `${manifestName(n)}:`)),
    dirs: Object.fromEntries(names.map((n) => [manifestName(n), join(root, n)])),
  };
  return loadedPlugins;
}

/** `<plugin>:<name>` of an agent, as an installation names it. */
export function agentType(agentName: string): string {
  const file = relative(PLUGINS_DIR, agentFile(agentName)).replace(/\\/g, "/");
  const root = Object.entries(evalPlugins().dirs).find(([, dir]) => basename(dir) === file.split("/")[0]);
  return `${root![0]}:${agentName}`;
}

let digest: string | undefined;

/** Which revision of the plugins a row was measured on: a hash of their files, so a dirty tree has one too. */
export function pluginsDigest(): string {
  return (digest ??= digestOf(PLUGINS_DIR));
}

function digestOf(dir: string): string {
  const hash = createHash("sha256");
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .map((file) => ({ file, name: relative(dir, file).replace(/\\/g, "/") }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const { file, name } of files) hash.update(`${name}\0`).update(readFileSync(file)).update("\0");
  return hash.digest("hex").slice(0, 12);
}
