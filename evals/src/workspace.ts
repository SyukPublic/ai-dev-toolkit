/**
 * The assembled eval workspace — the KEY adaptation for running plugin assets as project assets.
 *
 * In production these plugins are installed via the marketplace and their skills/agents are
 * addressed with a namespace (`engineering-paved-path:security`). The Agent SDK, however, loads
 * on-disk project config from `<cwd>/.claude/` — so instead of installing plugins for every eval
 * run, we assemble a THROWAWAY project directory once per process:
 *
 *   <tmp>/marketplace-eval-ws-XXXX/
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
 * The workspace is read-mostly (workflowTask hard-blocks Write/Edit/Bash) and lives in the OS
 * temp dir — deleting it is always safe; it is rebuilt on the next run.
 *
 * The agent tier loads no project settings, so nothing in that `.claude/` is a skill to it: the Skill tool
 * answered `Unknown skill` to every plugin skill an agent asked for. `evalPlugins()` gives it the plugins the
 * way an installation does, from a throwaway copy and under their real names (`engineering-paved-path:security`).
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { SdkPluginConfig } from "@anthropic-ai/claude-agent-sdk";
import { QUIET } from "./config.js";
import { PLUGINS_DIR, WORKSPACE_TEMPLATE, listAgents, listSkills, pluginNames } from "./artifacts/paths.js";
import { expectedSkills, type ExpectedSkill } from "./runtime/skill-listing.js";

const workspaces = new Map<string, string>();

/** Assemble (once per process and host project) and return the absolute path of the eval workspace. */
export function evalWorkspace(hostProject: string = WORKSPACE_TEMPLATE): string {
  const assembled = workspaces.get(hostProject);
  if (assembled) return assembled;
  if (!existsSync(hostProject)) {
    throw new Error(`host project missing: ${hostProject}`);
  }

  const dir = mkdtempSync(join(tmpdir(), "marketplace-eval-ws-"));
  cpSync(hostProject, dir, { recursive: true });

  const skillsDir = join(dir, ".claude", "skills");
  const agentsDir = join(dir, ".claude", "agents");
  mkdirSync(skillsDir, { recursive: true });
  mkdirSync(agentsDir, { recursive: true });

  const skills = listSkills();
  const agents = listAgents();
  for (const s of skills) cpSync(s.dir, join(skillsDir, s.name), { recursive: true });
  for (const a of agents) cpSync(a.file, join(agentsDir, `${a.name}.md`));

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
}

let loadedPlugins: EvalPlugins | undefined;

/** Copy the plugins under test (once per process) for sessions that load them as plugins. */
export function evalPlugins(): EvalPlugins {
  if (loadedPlugins) return loadedPlugins;
  const root = mkdtempSync(join(tmpdir(), "marketplace-eval-plugins-"));
  cpSync(PLUGINS_DIR, root, { recursive: true });
  const names = pluginNames();
  if (names.length === 0) throw new Error(`no plugins in ${PLUGINS_DIR}`);
  loadedPlugins = {
    plugins: names.map((n) => ({ type: "local", path: join(root, n), skipMcpDiscovery: true })),
    skills: names.flatMap((n) => {
      const manifest = JSON.parse(readFileSync(join(root, n, ".claude-plugin", "plugin.json"), "utf8"));
      return expectedSkills(join(root, n, "skills"), `${manifest.name}:`);
    }),
  };
  return loadedPlugins;
}

let digest: string | undefined;

/** Which revision of the plugins a row was measured on: a hash of their files, so a dirty tree has one too. */
export function pluginsDigest(): string {
  if (digest) return digest;
  const hash = createHash("sha256");
  const files = readdirSync(PLUGINS_DIR, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .map((file) => ({ file, name: relative(PLUGINS_DIR, file).replace(/\\/g, "/") }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const { file, name } of files) hash.update(`${name}\0`).update(readFileSync(file)).update("\0");
  digest = hash.digest("hex").slice(0, 12);
  return digest;
}
