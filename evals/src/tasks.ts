/**
 * The three ways to run a case. Each composes runtime + artifacts; nothing here talks to the
 * SDK directly.
 *
 *   skillTask / agentTask — inject the artifact's content as system prompt, load NO on-disk
 *     config → measures the artifact's CONTENT in isolation.
 *   workflowTask — load a real on-disk harness (settingSources:["project"]) → measures the
 *     SYSTEMIC effect: does a skill activate, does a subagent dispatch, does CLAUDE.md matter.
 *
 * The tool tiers run from the ASSEMBLED WORKSPACE (src/workspace.ts): a temp project whose
 * `.claude/skills` + `.claude/agents` are copied out of `plugins/*` — that is how plugin payloads
 * become loadable project assets without a plugin-install step.
 */

import { EVAL_AGENT_RUN, IS_BASELINE, MUTATING_TOOLS, SPAWN_TOOLS, WORKFLOW_ALLOWED_TOOLS, WORKFLOW_DISALLOWED_TOOLS } from "./config.js";
import { runClaude, type Result, type RunOptions } from "./runtime/run-claude.js";
import { runSubagent } from "./runtime/run-subagent.js";
import { runContent } from "./runtime/dispatch.js";
import { skillPayload, agentContent, agentTools } from "./artifacts/load.js";
import { confirmDefinition, evalPlugins, evalWorkspace, settleDefinition, workspaceSkills } from "./workspace.js";

/** `agentTask` makes the working folder itself, so a caller names a host project and never a folder. */
export type AgentOptions = Omit<RunOptions, "cwd"> & {
  cwd?: never;
  /** Absolute path of the project to run in, instead of `workspace-template/`. */
  hostProject?: string;
};

/** A session that would not run in the host project a case names must not run at all: it would be judged on another project. */
function refuseHostProject(opts: object): void {
  const { hostProject } = opts as { hostProject?: unknown };
  if (hostProject !== undefined) throw new Error(`only a case of the agent tier can name a hostProject, so the session was not started: ${hostProject}`);
}

/**
 * Run a prompt with a skill's content injected (the 'candidate' condition). Under
 * EVAL_CONFIG=baseline the artifact is NOT injected — that is the benchmark's without-skill
 * baseline, i.e. the raw model, used to measure the skill's lift.
 */
export async function skillTask(prompt: string, skillName: string, opts: RunOptions = {}): Promise<Result> {
  refuseHostProject(opts);
  if (IS_BASELINE) return { ...(await runContent(prompt, { ...opts, systemPrompt: undefined })), definitionLeftOut: true };
  const { text, referenceFiles } = skillPayload(skillName);
  return { ...(await runContent(prompt, { ...opts, systemPrompt: text })), skillRefFiles: referenceFiles };
}

/**
 * Run a prompt with a subagent's definition injected as the system prompt (baseline: none).
 *
 * A subagent is a TOOL-USING artifact — its whole method is "read the docs, grep the imports".
 * Running it content-only (no tools) both contradicts its own body ("you have Read/Glob/Grep")
 * and trips runClaude's "you have NO tools" directive, which makes a doc-grounded reviewer refuse
 * or downgrade every finding to `cannot-verify`. So we hand it exactly the tools it declares in
 * frontmatter and run it from the assembled workspace, where the documented contracts
 * (docs/architecture.md) and the paved-path skills it consults are on disk — the way production
 * does. Both conditions (candidate + baseline) get the same tools so the measured lift stays fair.
 *
 * And neither has the agent under test in the two copies made for the session: its definition is not in the plugins and not in the
 * workspace (src/workspace.ts), so the session cannot start it from there or read its file there. A baseline that could would be
 * judged on what the artifact wrote. Other agents, all skills and the delegation a case allows stay.
 *
 * The plugins are loaded as plugins, from a throwaway copy and in both conditions alike, so the Skill tool
 * knows `engineering-paved-path:security`, the name the definitions use, and `security`. The session still
 * loads no settings and no CLAUDE.md. Until 2026-12-24 it had no plugin skill at all and every call answered
 * `Unknown skill`; records made since carry `skill_source: "plugins"` and never pool with the older ones.
 *
 * All of this is the default mode. Under EVAL_AGENT_RUN=subagent the CLI starts the agent itself, with the model, effort
 * and `skills:` it declares, with the same tools blocked, from a workspace and with plugins that are complete, because it has to
 * find the agent there (src/runtime/run-subagent.ts). What either mode does not reproduce of a real run: evals/README.md,
 * "Agent tier and a real run".
 */
export async function agentTask(prompt: string, agentName: string, options: AgentOptions = {}): Promise<Result> {
  // The key and not its value: `cwd: undefined` would have led the session to the repository, where every definition is. And asked of
  // what the caller passed: the rest below has only the keys that can be enumerated.
  if ("cwd" in options) throw new Error("agentTask prepares the working folder itself; name a hostProject instead");
  const { hostProject, ...opts } = options;
  const without = EVAL_AGENT_RUN === "injected" ? agentName : undefined;
  settleDefinition(without); // before the definition is read, in either mode
  const systemPrompt = IS_BASELINE ? undefined : agentContent(agentName);
  const allowedTools = agentTools(agentName);
  const { plugins, skills } = evalPlugins(without);
  confirmDefinition(agentName); // after it was read: these copies may be older
  const cwd = evalWorkspace(hostProject, without);
  // Stripping mutating tools from the DECLARED list is not a guard on its own: bypassPermissions
  // ignores allowedTools (same reason workflowTask carries a blocklist). `implementer` declares
  // Write/Edit/Bash and its entire purpose is to use them, so without this an implementer eval
  // would run a real shell and write real files. Not overridable via opts — placed after the
  // spread deliberately.
  // The same goes for starting other agents, which the plugins now bring along: an `architecture-reviewer`
  // without `Agent` in its tools started a second architecture-reviewer, whose reads and skills then counted
  // as its own.
  const spawns = allowedTools.some((t) => SPAWN_TOOLS.has(t));
  // Union, not replacement: a caller may ADD restrictions but can never drop the mandatory ones.
  const disallowedTools = [...new Set([...MUTATING_TOOLS, ...(spawns ? [] : SPAWN_TOOLS), ...(opts.disallowedTools ?? [])])];
  if (EVAL_AGENT_RUN === "subagent") {
    // The CLI applies the rest, `opts.maxTurns` excepted: the clock takes its place (AGENT_TIME_LIMIT_MS).
    return runSubagent(prompt, agentName, { cwd, disallowedTools, skillListing: opts.skillListing });
  }
  const result = await runClaude(prompt, {
    allowedTools,
    ...opts,
    cwd,
    systemPrompt,
    plugins,
    skills: { source: "plugins", expected: skills },
    disallowedTools,
  });
  return IS_BASELINE ? { ...result, definitionLeftOut: true } : result;
}

/**
 * Run a prompt against the assembled on-disk harness (workspace CLAUDE.md + the plugins' skills
 * and agents loaded as project assets). Use for workflow-level evals: skill activation, subagent
 * dispatch, CLAUDE.md routing.
 *
 * It has no baseline: no definition is injected here, so EVAL_CONFIG=baseline has nothing to leave out, and the session would be
 * an ordinary one under a wrong name. So it is refused before anything else happens. A run without the project is the control of
 * a contrast case, which has nothing to do with that variable.
 *
 * Safety: keep allowedTools a read-only allow-list (no Bash/Write/Edit) — a fresh session
 * with bypassPermissions could otherwise take real actions.
 *
 * `disallowedTools` is the UNION of the mandatory blocklist and whatever the caller adds, because
 * an allow-list is inert under bypassPermissions: filtering a tool out of `allowedTools` does not
 * stop the model from using it. An activation case relies on this to actually block subagent
 * spawning — before the union it passed a filtered allow-list, the filter did nothing, and a
 * dispatched subagent's own preloaded skills showed up in the PARENT trace as a false activation.
 */
export async function workflowTask(prompt: string, opts: RunOptions = {}): Promise<Result> {
  if (IS_BASELINE) {
    throw new Error(
      "EVAL_CONFIG=baseline: this session has no baseline, so it was not started. It runs with the plugins on disk, and the variable" +
        ' takes none of them away. Unset it, or select only tests that have one: -t "^skill:" or -t "^agent:"',
    );
  }
  refuseHostProject(opts);
  const cwd = opts.cwd ?? evalWorkspace();
  return runClaude(prompt, {
    allowedTools: WORKFLOW_ALLOWED_TOOLS,
    ...opts,
    cwd,
    skills: { source: "project", expected: workspaceSkills(cwd) },
    disallowedTools: [...new Set([...WORKFLOW_DISALLOWED_TOOLS, ...(opts.disallowedTools ?? [])])],
    settingSources: ["project"],
  });
}
