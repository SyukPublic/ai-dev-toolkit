/**
 * What the skills of a session really are, measured on the CLI that is installed: no model and no account, only
 * the real CLI against a local stub (stub-api.ts) that records what it is sent. About ten seconds.
 *
 *   list       in `full` every skill the session was given is listed with its whole description, although the
 *              shell that runs this exports a useless limit. NEGATIVE CONTROL: with a limit made too small on
 *              purpose the same check has to find the gaps, or it proves nothing. `cli` is measured beside them and
 *              printed; that the CLI cuts by itself is a finding of today, not something that may fail a test.
 *   agent tier a plugin skill loads by its full and by its bare name, a missing one is a failure and not a use, and
 *              nothing of the user's or the workspace's configuration comes along. Each planted canary is first
 *              shown to arrive where that configuration IS loaded. An agent that may not start others is not
 *              offered the tool.
 */

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listSkills } from "../artifacts/paths.js";
import { SPAWN_TOOLS } from "../config.js";
import { agentTask, workflowTask } from "../tasks.js";
import { evalPlugins, evalWorkspace, workspaceSkills } from "../workspace.js";
import { runClaude, type Result } from "./run-claude.js";
import { LISTING_BUDGET_ENV, checkListing } from "./skill-listing.js";
import { skillEngaged } from "./skill-trace.js";
import { startStubApi, type StubApi } from "./stub-api.js";

// Before the imports below are loaded, and config.ts with them: the workflow tier refuses EVAL_CONFIG=baseline, which the shell may export.
vi.hoisted(() => void delete process.env.EVAL_CONFIG);

// Under openrouter env.ts points every session at that service, so there is no stub to talk to.
const local = describe.skipIf(process.env.EVAL_BACKEND === "openrouter");

const MODEL = "claude-haiku-4-5"; // 200k tokens on every account: the case where the CLI's own limit bites
const MISSING = "no-such-plugin:no-such-skill";
const USER_CANARY = "user-instructions-canary-7f3a";
/** The stub tells the sessions apart by their prompts. */
const ask = (session: string): string => `stub session: ${session}`;
const savedEnv = { ...process.env };
let configDir = "";
let api: StubApi;
const run: Record<string, Result> = {};

local("the skills of a real session", () => {
  // The names are taken from the plugins under test, whatever they are.
  let full = "";
  let bare = "";
  let readable = "";

  beforeAll(async () => {
    // Here and not in the body of the suite, which also runs when the file is only loaded, as `vitest list` does.
    const [first, other, third] = evalPlugins().skills.map((s) => s.name);
    full = first;
    bare = other.split(":")[1];
    readable = `${evalWorkspace()}/.claude/skills/${third.split(":")[1]}/SKILL.md`;
    configDir = mkdtempSync(join(tmpdir(), "eval-config-"));
    writeFileSync(join(configDir, "CLAUDE.md"), `${USER_CANARY}\n`);
    mkdirSync(join(configDir, "skills", "planted-user-skill"), { recursive: true });
    writeFileSync(
      join(configDir, "skills", "planted-user-skill", "SKILL.md"),
      "---\nname: planted-user-skill\ndescription: A skill of the user who runs the evals.\n---\n\nPlanted.\n",
    );
    api = await startStubApi({
      [ask("full")]: [],
      [ask("too small")]: [],
      [ask("cli")]: [],
      [ask("user")]: [],
      [ask("stop")]: [{ tools: [{ name: "Skill", input: { skill: bare } }] }],
      [ask("agent")]: [
        {
          tools: [
            { name: "Skill", input: { skill: full } },
            { name: "Skill", input: { skill: bare } },
            { name: "Skill", input: { skill: MISSING } },
            { name: "Read", input: { file_path: readable } },
            { name: "Read", input: { file_path: `${evalWorkspace()}/.claude/skills/no-such-skill/SKILL.md` } },
          ],
        },
      ],
    });
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete process.env[k];
    Object.assign(process.env, {
      ANTHROPIC_BASE_URL: api.url,
      CLAUDE_CONFIG_DIR: configDir,
      CLAUDE_CODE_OAUTH_TOKEN: "stub",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      [LISTING_BUDGET_ENV]: "1", // what the shell exports must not decide
    });
    const base = { model: MODEL, maxTurns: 3 };
    const sessions = {
      full: workflowTask(ask("full"), { ...base, skillListing: { mode: "full" } }),
      "too small": workflowTask(ask("too small"), { ...base, skillListing: { mode: "full", budget: 1000 } }),
      cli: workflowTask(ask("cli"), { ...base, skillListing: { mode: "cli" } }),
      user: runClaude(ask("user"), { ...base, allowedTools: ["Read", "Skill"], cwd: evalWorkspace(), settingSources: ["user"] }),
      stop: workflowTask(ask("stop"), { ...base, skillListing: { mode: "full" }, stopWhen: (p) => skillEngaged(p, bare) }),
      agent: agentTask(ask("agent"), "implementer", { ...base, skillListing: { mode: "full" } }),
    };
    for (const [name, session] of Object.entries(sessions)) run[name] = await session;
  }, 120_000);

  afterAll(async () => {
    await api?.close();
    for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
    Object.assign(process.env, savedEnv);
    if (configDir) rmSync(configDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  /** The verdict of the harness, which reads the transcript, against the request the CLI really sent. */
  const agreesWithTheRequest = (name: string, expected = workspaceSkills(evalWorkspace())) => {
    const { mode: _, ...check } = run[name].skillListing!;
    expect(check).toEqual(checkListing(api.skillList(ask(name)), expected));
  };

  test("full: every skill the session was given is listed with its whole description", () => {
    expect(workspaceSkills(evalWorkspace()).length).toBe(listSkills().length);
    expect(run.full.skillListing).toMatchObject({ mode: "full", visibility: "complete", gaps: [] });
    agreesWithTheRequest("full");
  });

  test("negative control: a limit made too small is noticed", () => {
    expect(run["too small"].skillListing?.visibility).toBe("partial");
    expect(run["too small"].skillListing?.gaps.length).toBeGreaterThan(0);
    agreesWithTheRequest("too small");
  });

  test("cli: the CLI's own limit is measured, whatever it turns out to be", () => {
    const { visibility, gaps } = run.cli.skillListing!;
    console.log(`  the CLI's own limit on ${MODEL}: ${visibility}, ${gaps.length} of ${listSkills().length} descriptions missing`);
    expect(["complete", "partial"]).toContain(visibility); // measured, not unknown
    agreesWithTheRequest("cli");
  });

  test("the id names the list: one for two sessions shown the same, another where descriptions are missing", () => {
    expect(run.stop.skillListing?.id).toBe(run.full.skillListing!.id);
    const others = ["too small", "agent"].map((name) => run[name].skillListing!.id);
    expect(new Set([run.full.skillListing!.id, ...others]).size).toBe(3);
  });

  test("a session stopped at the first skill has the skill loaded and its list confirmed", () => {
    expect(run.stop.skillsLoaded).toEqual([bare]);
    expect(run.stop.skillListing?.visibility).toBe("complete");
    expect(run.stop.isError).toBe(false);
  });

  test("agent tier: the full and the bare name load, and the text of the skill arrives", () => {
    expect(run.agent.skillsLoaded).toEqual([full, bare]);
    const [plugin, skill] = full.split(":");
    const body = readFileSync(join(evalPlugins().plugins.find((p) => p.path.endsWith(plugin))!.path, "skills", skill, "SKILL.md"), "utf8");
    const heading = body.match(/^# .+$/m)![0];
    expect(api.sent(ask("agent")).some((s) => s.includes(heading))).toBe(true);
    expect(run.agent.skillSource).toBe("plugins");
    expect(run.agent.skillListing).toMatchObject({ mode: "full", visibility: "complete", gaps: [] });
    agreesWithTheRequest("agent", evalPlugins().skills);
  });

  test("agent tier: a missing skill is a failed call, a file is a read, and neither is a loaded skill", () => {
    expect(run.agent.skillsAttempted).toEqual([full, bare, MISSING]);
    expect(run.agent.skillsFailed).toEqual([MISSING]);
    expect(api.sent(ask("agent")).some((s) => s.includes(`Unknown skill: ${MISSING}`))).toBe(true);
    expect(skillEngaged(run.agent, "no-such-skill")).toBe(false); // the read of its file failed as well
    expect(run.agent.skillFilesRead).toEqual([readable.replace(/\\/g, "/")]);
  });

  test("agent tier: an agent that does not declare it cannot start another agent", () => {
    const spawns = (name: string) => api.tools(ask(name)).filter((t) => SPAWN_TOOLS.has(t));
    expect(spawns("full"), "INCONCLUSIVE: no session is offered such a tool").not.toEqual([]);
    expect(api.tools(ask("agent"))).toContain("Skill");
    expect(spawns("agent")).toEqual([]);
  });

  test("agent tier: no CLAUDE.md, no skill and no setting of the user or the workspace", () => {
    const has = (name: string, text: string) => api.sent(ask(name)).some((s) => s.includes(text));
    const workspaceLine = readFileSync(join(evalWorkspace(), "CLAUDE.md"), "utf8").split("\n")[0].trim();
    expect(workspaceLine.length).toBeGreaterThan(5);
    // Controls: each of the three does arrive in a session that loads it.
    expect(has("user", USER_CANARY), "INCONCLUSIVE: the planted user CLAUDE.md never loads").toBe(true);
    expect(has("user", "planted-user-skill"), "INCONCLUSIVE: the planted user skill never loads").toBe(true);
    expect(has("full", workspaceLine), "INCONCLUSIVE: the workspace CLAUDE.md never loads").toBe(true);
    for (const text of [USER_CANARY, "planted-user-skill", workspaceLine]) expect(has("agent", text), text).toBe(false);
  });
});
