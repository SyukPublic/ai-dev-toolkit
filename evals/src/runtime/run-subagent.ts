/**
 * Runs an agent the way a user's session does: the CLI starts it and applies what its definition declares, that is its
 * prompt, tools, model, effort and the skills in `skills:`. Nothing of that is imitated here.
 *
 * How: a skill with `context: fork` and `agent: <plugin>:<name>`, written for this run and called as a slash command.
 * The CLI then starts the agent with the text of the skill as its task, and no other model takes part. Measured on
 * 2026-12-24 (what each way sends, CLI 2.1.211 and 2.1.358): `claude -p --agent` and the SDK option `agent` apply
 * neither the declared effort nor `skills:`; the Agent tool does, but another session has to pass the task on.
 *
 * What was asked for is then confirmed per run: which agent it was, its model, effort and skills. So is that the run ended
 * well, by what the SDK, the hooks and the transcript say of one and the same session. A run where that fails, or whose
 * time was up, comes back with `measurementError`, and nobody may read anything out of it. A fault of this harness does
 * not: it is thrown. A run that is confirmed, but whose agent lost one that it started, has a `measurementError` as well and
 * keeps what the transcript says (nested-agents.ts).
 * Not reproduced: the project's CLAUDE.md, and edits and commands, which stay blocked (evals/README.md).
 */

import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  query, type HookInput, type Options, type SDKResultMessage, type SpawnedProcess, type StopFailureHookInput,
} from "@anthropic-ai/claude-agent-sdk";
import { declaredAgent, stripFrontmatter } from "../artifacts/load.js";
import { PLUGINS_DIR } from "../artifacts/paths.js";
import { AGENT_TIME_LIMIT_MS, EVAL_SKILL_LISTING, agentSettings } from "../config.js";
import { tempFolder } from "../temp-root.js";
import { agentType, evalPlugins } from "../workspace.js";
import { MeasurementError, readAgentTranscript, type AgentTranscript, type LoadedSkill } from "./agent-transcript.js";
import { NestedAgents } from "./nested-agents.js";
import { memoryIsolation, type AgentRun, type Result, type RunOptions } from "./run-claude.js";
import { checkListing, withListingBudget } from "./skill-listing.js";

/** The plugin and the skill that start the agent. The model never sees them: the skill is not in its list. */
const STARTER = { plugin: "eval-run", skill: "agent" };

/**
 * What the CLI replaces or runs in the text of a skill, so a task with it would reach the agent changed. (After the slash
 * command instead, as its arguments, every `!` behind a space would arrive as `\\!`, which a diff in C is full of.)
 */
const NOT_VERBATIM = /!`|```!|\$ARGUMENTS|\$\{CLAUDE_/;

function writeStarter(root: string, type: string, prompt: string): void {
  const dir = join(root, "skills", STARTER.skill);
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, ".claude-plugin"));
  writeFileSync(
    join(root, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: STARTER.plugin, version: "0.0.0", description: "Starts the agent under test." }),
  );
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: ${STARTER.skill}\ndescription: Starts the agent under test.\ncontext: fork\nagent: ${type}\n` +
      `disable-model-invocation: true\n---\n\n${prompt}\n`,
  );
}

/**
 * What the CLI has to put into the context for a skill: its body, with the placeholders for the two folders filled in.
 * The text is that of the plugins under test, not of the copy the CLI was given.
 */
function expectedSkill(name: string): LoadedSkill {
  const [plugin, skill] = name.split(":");
  const root = evalPlugins().dirs[plugin];
  const dir = join(root, "skills", skill);
  const posix = (path: string) => path.replace(/\\/g, "/");
  const text = stripFrontmatter(readFileSync(join(PLUGINS_DIR, basename(root), "skills", skill, "SKILL.md"), "utf8"))
    .replaceAll("${CLAUDE_SKILL_DIR}", posix(dir))
    .replaceAll("${CLAUDE_PLUGIN_ROOT}", posix(root));
  return { name, dir, text };
}

/** Every declared skill, once, from the folder of the plugins under test and with its whole text; and no other. */
function confirmPreload(declared: string[], found: LoadedSkill[]): string[] {
  const list = (skills: string[]) => [...skills].sort().join(", ") || "none";
  if (list(declared) !== list(found.map((s) => s.name))) {
    throw new MeasurementError(`preloaded skills: ${list(found.map((s) => s.name))}; the definition declares ${list(declared)}`);
  }
  for (const skill of found) {
    const expected = expectedSkill(skill.name);
    if (skill.dir !== expected.dir || skill.text.trim() !== expected.text.trim()) {
      throw new MeasurementError(`the preloaded ${skill.name} is not the one of the plugins under test`);
    }
  }
  return declared;
}

/** The API may name a model with its date: `claude-haiku-4-5` answers as `claude-haiku-4-5-20251001`. */
const isModel = (used: string, asked: string): boolean => used === asked || new RegExp(`^${asked}-\\d{8}$`).test(used);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Event<Name> = Extract<HookInput, { hook_event_name: Name }>;

/** The end of our agent, if the stream of the SDK and the hooks tell one story about it. */
function confirmEnd(
  type: string,
  sessions: Set<string>,
  starts: Event<"SubagentStart">[],
  stops: Event<"SubagentStop">[],
  ending: string,
): Event<"SubagentStop"> {
  // The first agent is ours, since the session has nothing else to start one with; the later ones are its own.
  const [own] = starts;
  if (!own) throw new MeasurementError(`the CLI started no agent: ${ending}`);
  if (own.agent_type !== type) throw new MeasurementError(`the CLI started ${own.agent_type}, not ${type}`);
  if (sessions.size !== 1 || [...starts, ...stops].some((e) => !sessions.has(e.session_id))) {
    throw new MeasurementError("the stream of the SDK and the events of the agents are not of one session");
  }
  if (new Set(starts.map((s) => s.agent_id)).size !== starts.length) {
    throw new MeasurementError("the CLI reported the start of one agent twice");
  }
  const stray = stops.find((e) => !starts.some((s) => s.agent_id === e.agent_id && s.agent_type === e.agent_type));
  if (stray) {
    throw new MeasurementError(`the CLI reported the end of an agent it had not started (${stray.agent_type} ${stray.agent_id})`);
  }
  const ends = stops.filter((e) => e.agent_id === own.agent_id);
  if (ends.length === 0) throw new MeasurementError(`the agent did not finish: ${ending}`);
  if (ends.length > 1) throw new MeasurementError(`the CLI reported the end of the agent ${ends.length} times`);
  return ends[0];
}

/** One result, a success, and no error: the end of the agent alone does not say that the run ended well. */
function confirmSuccess(results: SDKResultMessage[], thrown: string | undefined): void {
  if (thrown !== undefined) throw new MeasurementError(`the SDK ended with an error: ${thrown}`);
  if (results.length !== 1) throw new MeasurementError(`the SDK gave ${results.length || "no"} results at the end, not one`);
  const [end] = results;
  if (end.subtype !== "success" || end.is_error !== false) {
    const why = end.subtype === "success" ? end.result : (end.errors ?? []).join("; ");
    throw new MeasurementError(`the SDK did not end well: ${end.subtype}, is_error ${end.is_error}: ${why}`);
  }
}

export async function runSubagent(
  prompt: string,
  agentName: string,
  opts: Pick<RunOptions, "cwd" | "disallowedTools" | "skillListing"> & { cwd: string },
): Promise<Result> {
  const { skills: declaredSkills, skillTool, ...declared } = declaredAgent(agentName);
  const type = agentType(agentName);
  const asked = agentSettings(declared);
  const { plugins, skills } = evalPlugins();
  const listingMode = opts.skillListing?.mode ?? EVAL_SKILL_LISTING;

  const { settings, env: shell } = memoryIsolation();
  const env = { ...withListingBudget(shell as Record<string, string>, listingMode, opts.skillListing?.budget) };
  for (const name of asked.clear) delete env[name];
  // An agent that starts another waits for it. In the background, the default of CLI 2.1.211, it would end without what
  // the other found, and the session would ask a model of its own about that.
  Object.assign(env, asked.env, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" });

  const changed = prompt.match(NOT_VERBATIM);
  if (changed) throw new Error(`the CLI would not pass "${changed[0]}" of this task on as it is; word it differently`);
  const starter = tempFolder("marketplace-eval-agent-", (dir) => writeStarter(dir, type, prompt));
  const task = `Base directory for this skill: ${join(starter, "skills", STARTER.skill)}\n\n${prompt}`;

  let child: ChildProcess | undefined;
  let exited: Promise<unknown> = Promise.resolve();
  const starts: Event<"SubagentStart">[] = [];
  const stops: Event<"SubagentStop">[] = [];
  const nested = new NestedAgents();
  let reading: Promise<AgentTranscript | MeasurementError> | undefined;
  /**
   * Read here, while the CLI waits for the hook, and not after it is gone: it may end before it has written everything
   * (seen twice in some 200 runs, only the answer was in the file).
   */
  const stopped = async (input: HookInput) => {
    if (input.hook_event_name !== "SubagentStop") return {};
    stops.push(input);
    if (!reading && input.agent_id === starts[0]?.agent_id) {
      reading = readTranscript(input, task);
      await reading.catch(() => {}); // thrown below
    }
    return {};
  };
  const options: Options = {
    // The session itself asks no model anything; this is what an agent that declares neither would inherit.
    model: asked.model,
    effort: asked.effort,
    permissionMode: "bypassPermissions", // safe: disallowedTools reaches the agent
    disallowedTools: opts.disallowedTools,
    cwd: opts.cwd,
    settingSources: [],
    settings,
    env,
    plugins: [...plugins, { type: "local", path: starter, skipMcpDiscovery: true }],
    hooks: {
      SubagentStart: [{ hooks: [async (input) => (starts.push(input as Event<"SubagentStart">), {})] }],
      SubagentStop: [{ hooks: [stopped] }],
      StopFailure: [{ hooks: [async (input) => (nested.stopFailure(input as StopFailureHookInput), {})] }],
    },
    // Our own handle on the process: `abort()` lets the agent go on for up to seven seconds (37 more requests, measured).
    spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
      child = spawn(command, args, { cwd, env: env as NodeJS.ProcessEnv, signal, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      child.on("error", () => {}); // the stream ends with it, and that is reported
      exited = new Promise((done) => child!.once("close", done));
      return child as unknown as SpawnedProcess;
    },
  };

  const startedAt = Date.now();
  let timedOut = false;
  const sessions = new Set<string>();
  const results: SDKResultMessage[] = [];
  let thrown: string | undefined;
  let cliVersion: string | undefined;
  let ending = "";
  const agentRun: AgentRun = { type, declared };
  const result: Result = {
    text: "",
    toolsUsed: [],
    subagents: [],
    filesRead: [],
    skillsAttempted: [],
    skillsLoaded: [],
    skillsFailed: [],
    skillFilesRead: [],
    ...(skillTool ? { skillSource: "plugins" } : {}),
    numTurns: 0,
    isError: true,
    errorSubtype: "error",
    model: asked.model,
    effort: asked.effort,
    agentRun,
    metrics: { durationMs: 0, inputTokens: 0, outputTokens: 0, toolCallCount: 0 },
  };

  const timer = setTimeout(() => {
    timedOut = true;
    child?.kill("SIGKILL");
  }, AGENT_TIME_LIMIT_MS);
  try {
    for await (const msg of query({ prompt: `/${STARTER.plugin}:${STARTER.skill}`, options })) {
      if (msg.session_id) sessions.add(msg.session_id); // a user message may come without one
      nested.message(msg); // stores and nothing else: a fault in here would pass for one of the SDK
      if (msg.type === "system" && msg.subtype === "init") cliVersion = msg.claude_code_version;
      if (msg.type === "result") {
        results.push(msg);
        ending = msg.subtype === "success" ? msg.result : msg.subtype;
      }
    }
  } catch (e) {
    ending = thrown = String(e instanceof Error ? e.message : e);
  } finally {
    clearTimeout(timer);
    // Nothing of it may still work in the run's folders. The starter stays with them until the end of the run (temp-root.ts).
    await Promise.race([exited, wait(10_000)]);
  }
  result.metrics.durationMs = Date.now() - startedAt;
  Object.assign(result, { sessionId: [...sessions][0], cliVersion });
  agentRun.id = starts[0]?.agent_id;
  const transcript = await reading; // a fault of the harness in reading it is thrown here, however the run ended

  try {
    if (timedOut) {
      result.errorSubtype = "error_time_limit";
      throw new MeasurementError(`stopped after the time limit of ${AGENT_TIME_LIMIT_MS / 1000} s`);
    }
    const end = confirmEnd(type, sessions, starts, stops, ending);
    confirmSuccess(results, thrown);
    if (!transcript) throw new MeasurementError("the CLI reported the end of the agent before its start");
    if (transcript instanceof MeasurementError) throw transcript;
    result.effortUsed = end.effort?.level;
    result.modelUsed = transcript.models.join(", ");
    result.cliVersion ??= transcript.cliVersion;
    if (transcript.models.length !== 1 || !isModel(transcript.models[0], asked.model)) {
      throw new MeasurementError(`answered by ${result.modelUsed || "nobody"}, asked for ${asked.model}`);
    }
    if (result.effortUsed !== asked.effort) {
      throw new MeasurementError(`ran with effort ${result.effortUsed ?? "unknown"}, asked for ${asked.effort}`);
    }
    agentRun.preloaded = confirmPreload(declaredSkills, transcript.preloaded);
    if ((transcript.listing !== undefined) !== skillTool) {
      throw new MeasurementError(`the agent was ${skillTool ? "not " : ""}shown a skill list, and its tools say otherwise`);
    }
    const listing = skillTool ? { mode: listingMode, ...checkListing(transcript.listing, skills) } : undefined;

    // Last, and not thrown: the run is confirmed, so what the agent said, did and cost is known.
    const run = nested.endOf({}, end.agent_id);
    const { trace } = transcript;
    return {
      ...result,
      text: transcript.text,
      toolsUsed: [...new Set(trace.tools)],
      subagents: [...new Set(trace.subagents)],
      ...trace.skills.use(),
      filesRead: trace.reads,
      skillListing: listing,
      numTurns: transcript.numTurns,
      isError: run.subtype !== undefined,
      errorSubtype: run.subtype,
      measurementError: run.failure,
      apiError: run.api,
      metrics: {
        durationMs: result.metrics.durationMs,
        inputTokens: transcript.inputTokens,
        outputTokens: transcript.outputTokens,
        toolCallCount: trace.tools.length,
      },
    };
  } catch (e) {
    if (!(e instanceof MeasurementError)) throw e;
    return { ...result, measurementError: e.message };
  }
}

/**
 * The transcript of an agent that has ended, or why there is none to believe; any other error is a fault of the harness.
 * The CLI writes the lines a moment later than it says the agent is done, so what is not whole yet is read again.
 */
async function readTranscript(end: Event<"SubagentStop">, task: string): Promise<AgentTranscript | MeasurementError> {
  const { session_id: sessionId, agent_id: agentId, agent_transcript_path: file, last_assistant_message: answer } = end;
  // The CLI leaves the field out when the agent's last message has no text, and calls the run a success all the same.
  if (!answer?.trim()) return new MeasurementError("the agent ended without an answer in words");
  if (!file) return new MeasurementError("the CLI did not say where the agent's transcript is");
  for (let attempt = 1; ; attempt++) {
    try {
      return readAgentTranscript(readText(file), { sessionId, agentId, task, answer });
    } catch (e) {
      if (!(e instanceof MeasurementError)) throw e;
      if (attempt >= 20) return e;
      await wait(250);
    }
  }
}

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    const { code, syscall } = e as NodeJS.ErrnoException;
    if (!syscall) throw e; // not from the file system
    throw new MeasurementError(code === "ENOENT" ? `the agent left no transcript (${file})` : `the agent's transcript cannot be opened (${code}: ${file})`);
  }
}
