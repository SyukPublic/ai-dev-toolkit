/**
 * The headless turn-loop driver. Runs one Claude Agent SDK session on the subscription and
 * extracts what the session ACTUALLY did (tools, subagents, skills, reads) — not its prose.
 */

import { query, type Options, type SDKMessage, type SdkPluginConfig, type StopFailureHookInput } from "@anthropic-ai/claude-agent-sdk";
import { EVAL_EFFORT, EVAL_MODEL, EVAL_SKILL_LISTING, MAX_TURNS } from "../config.js";
import { REPO_ROOT } from "../artifacts/paths.js";
import { subscriptionEnv } from "./env.js";
import {
  confirmListing,
  withListingBudget,
  type ExpectedSkill,
  type ListingCheck,
  type SkillListingMode,
} from "./skill-listing.js";
import { NestedAgents } from "./nested-agents.js";
import { EMPTY_FINAL, REFUSAL, endingOf, namedIfBlank, type ApiError, type SessionEnd } from "./session-end.js";
import { SessionTrace } from "./session-trace.js";
import type { SkillUse } from "./skill-trace.js";

export interface Metrics {
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  /** Total tool_use blocks seen (NOT deduplicated — a measure of work done). */
  toolCallCount: number;
}

/** How the plugins' skills got into a session: as project files, or as installed plugins. */
export type SkillSource = "project" | "plugins";

/** What a session did about skills (attempted, loaded, failed, files read) comes from SkillUse. */
export interface Result extends SkillUse {
  text: string;
  toolsUsed: string[];
  subagents: string[];
  /** Every path given to Read, whether or not the read succeeded. */
  filesRead: string[];
  numTurns: number;
  isError: boolean;
  /**
   * How it ended when not normally (session-end.ts): `error_max_turns`, `max_output_tokens` and `refusal` leave something to
   * judge, and so does `empty_final_message`, which is no error. Any other comes with `measurementError`.
   */
  errorSubtype?: string;
  /**
   * The session wrote no word itself: neither what an agent of it said nor what the CLI wrote counts. Absent for a real agent
   * (run-subagent.ts), where such an end is a `measurementError`. Like the two below it is in no row.
   */
  silent?: boolean;
  /** The whole last message of a session that ended normally, without its thinking. Blank if it held no word, whatever was said before it. */
  lastMessage?: string;
  /** What the CLI wrote itself and `text` therefore leaves out. */
  notices?: string[];
  /**
   * The model this run ACTUALLY used — the resolved `opts.model ?? EVAL_MODEL`, not the config
   * default. `results/records.jsonl` is append-only and accumulates runs across models (an
   * `EVAL_MODEL=... pnpm eval:repeat` probe lands in the same file as the default series), so
   * without this a row cannot be attributed after the fact and mixed series silently pool.
   */
  model: string;
  /**
   * The reasoning effort this run ACTUALLY requested — `opts.effort ?? EVAL_EFFORT`, or undefined
   * for the SDK default. Recorded for the same reason `model` is, and with one extra caveat: the
   * SDK silently downgrades a level the model does not support, so this is what was ASKED for.
   */
  effort?: string;
  /**
   * The skills this session was given, and how much of their descriptions it was shown. Both are absent when it
   * was given none (the skill tier, the judge, the control arm of a contrast case).
   */
  skillSource?: SkillSource;
  skillListing?: ListingCheck & { mode: SkillListingMode };
  /** Set by the skill tier when it injected a skill: how many reference files that skill has (SkillPayload). */
  skillRefFiles?: number;
  /**
   * The session was started as a baseline: `skillTask` or `agentTask` took the branch that leaves the definition of its artifact
   * out of the system prompt, as EVAL_CONFIG=baseline asks. Nobody else sets it, and `record()` takes no baseline row without it.
   * It is in no row. That in the injected mode of the agent tier the two copies are without the definition as well is the work of
   * workspace.ts, for candidate and baseline alike.
   */
  definitionLeftOut?: true;
  /** The CLI's id of the session, which names its transcript. */
  sessionId?: string;
  cliVersion?: string;
  /** The model that answered, by the answers themselves; several names are joined. Absent when nothing answered. */
  modelUsed?: string;
  /** The effort the CLI reported for the run, after any silent downgrade. Absent when it reported none. */
  effortUsed?: string;
  /** Set when a real agent was run (run-subagent.ts), not its definition injected into a session. */
  agentRun?: AgentRun;
  /**
   * Why this run measured nothing: the API gave no answer, the session broke off or ended in a way nobody knows, or an agent
   * that it started was lost (nested-agents.ts). For a real agent also: its transcript is missing or not surely its own, the
   * configuration could not be confirmed, or the time was up. Empty lists above then mean "not known" and never "did not".
   */
  measurementError?: string;
  /** Beside `measurementError`, where a field names the API as the cause. */
  apiError?: ApiError;
  metrics: Metrics;
}

export interface AgentRun {
  /** `<plugin>:<name>`. */
  type: string;
  /** The CLI's id of the agent, which names its transcript. */
  id?: string;
  /** What the definition declares; an absent value is not declared. */
  declared: { model?: string; effort?: string };
  /** The skills whose text was in the context from the start, each confirmed against the revision under test. */
  preloaded?: string[];
}

export interface RunOptions {
  systemPrompt?: string;
  allowedTools?: string[];
  maxTurns?: number;
  cwd?: string;
  model?: string;
  /** Reasoning effort override; falls back to EVAL_EFFORT, then to the SDK default for the model. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** ["project"] loads on-disk CLAUDE.md + skills/agents; default [] keeps the run isolated. */
  settingSources?: Array<"user" | "project" | "local">;
  /** Tools hard-blocked even under bypassPermissions (mutation guard for the workflow tier). */
  disallowedTools?: string[];
  /** Plugins to load as an installation does, under their namespaces (the agent tier; see evalPlugins). */
  plugins?: SdkPluginConfig[];
  /** The skills this session loads, and from where. Without it nothing is said about the skill list. */
  skills?: { source: SkillSource; expected: ExpectedSkill[] };
  /** Overrides EVAL_SKILL_LISTING; `budget` replaces the limit of `full`, so a test can make it too small. */
  skillListing?: { mode?: SkillListingMode; budget?: number };
  /**
   * Early-stop hook. Called after every tool_use, and again once a skill call or the read of a skill's file is
   * answered, with the trace collected SO FAR; return true to end the session immediately. Lets a
   * dispatch/trace case stop the moment its evidence is in (e.g. the subagent was launched) instead of
   * waiting for a heavy nested subagent to finish.
   * On an early stop the run is NOT an error and metrics reflect only what ran before the stop.
   */
  stopWhen?: (partial: Pick<Result, "subagents" | "filesRead" | "toolsUsed"> & SkillUse) => boolean;
}

/**
 * Assemble the judged artifact from a session: the WHOLE transcript, not just the SDK's final text.
 *
 * `resultText` is the result message's `result` field, i.e. the LAST assistant message. Preferring it
 * (`resultText || textParts.join()`, the original) silently DISCARDED the deliverable whenever the
 * agent said anything after it. Measured: a `researcher` run whose entire recorded output was "The
 * background exploration agent has completed. My research report above already covers the complete
 * answer …" while the report itself was gone — the trace showed `toolCallCount: 59`, subagent
 * `Explore` and every relevant file read, but the wrap-up carried no `PROJECT` heading and no route
 * literal, so the grounding gate failed, the judge never ran, and the row read as a content failure.
 * A FALSE RED, invisible unless you notice 59 tool calls cannot fit the reported 6.5 s duration.
 *
 * `textParts` already holds every text block including the final one, so `resultText` is normally
 * redundant — hence the containment check rather than an unconditional join: nothing is lost, and the
 * usual case does not get the last message twice.
 *
 * The cost, and its exact scope. Intermediate narration ("Let me search more broadly…") is now part
 * of the judged artifact in every tier, so:
 *   - A NEGATIVE practice ("does not do X") can only get STRICTER — extra text can add evidence
 *     against the agent, never remove it. False greens are impossible for these by construction.
 *     Confirmed empirically: the one big swing seen after this change (planner `stop-and-ask` 2/5 →
 *     5/5) was haiku behaving differently, not masking — 3 of 5 pre-fix outputs contained "Phase 1"
 *     or "traceability" and 0 of 5 post-fix ones did, and narration cannot delete a word.
 *   - A POSITIVE practice ("does X") is the exposed direction: narration can supply the evidence the
 *     report itself never printed. Not observed causing a flip, but n=5 against a model as variable
 *     as haiku cannot rule it out. If a positive practice ever passes suspiciously, read the output
 *     file and check whether the quote came from the report or from the search narration.
 */
export function assembleText(textParts: string[], resultText: string): string {
  const transcript = textParts.join("\n");
  if (resultText && !transcript.includes(resultText)) {
    return [transcript, resultText].filter(Boolean).join("\n");
  }
  return transcript || resultText;
}

/**
 * The option that really takes the tools away from a session that was granted none.
 *
 * `allowedTools: []` does not: it is a permission list, and bypassPermissions ignores it. Measured, such
 * a session starts with 31 tools, `Bash`, `Write`, `WebFetch` and `ReportFindings` among them, in the real
 * repository as its cwd; the only thing between them and the files was the sentence "You have NO tools
 * available". No recorded skill-tier row ever used one (0 of 1055); the judge, which is such a session too,
 * records no trace, so nobody can say.
 */
export const noToolsOption = (allowedTools: string[]): Pick<Options, "tools"> =>
  allowedTools.length === 0 ? { tools: [] } : {};

/**
 * Keeps the auto-memory of whoever runs the evals out of every session, on every tier.
 *
 * `settingSources: []` does not: the CLI loads `~/.claude/projects/<cwd>/memory/MEMORY.md` on its own,
 * and the skill tier and the judge start in the repository, where that is the maintainer's memory of
 * this very repo. Measured, sessions quoted it ("This matches your 2026-12-18 audit decision in
 * memory"), and a memory line can be the answer key of a case. A `git worktree` loads the same memory.
 * Two switches, either one enough on its own (each was measured alone): the setting, typed in the SDK,
 * and the environment variable, so that a CLI which drops one of them still has the other. With memory
 * off, as the SDK documents the setting, a session also writes nothing into that directory.
 */
export const memoryIsolation = (): Pick<Options, "settings" | "env"> => ({
  settings: { autoMemoryEnabled: false },
  env: { ...subscriptionEnv(), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
});

/** The model name on a message the CLI wrote itself, such as an API error. An agent's messages have it too. */
export const SYNTHETIC = "<synthetic>";

/** Something the SDK threw, and no fault of our own in the loop over its messages. */
class SdkThrew extends Error {}
async function* messagesOf(params: Parameters<typeof query>[0]): AsyncGenerator<SDKMessage, void> {
  try {
    yield* query(params);
  } catch (cause) {
    throw new SdkThrew(String(cause), { cause });
  }
}

/** Run one headless Claude turn-loop and extract what it ACTUALLY did (not its prose). */
export async function runClaude(prompt: string, opts: RunOptions = {}): Promise<Result> {
  const allowedTools = opts.allowedTools ?? [];
  // With no tools, a subagent/skill prompt that says "read files" will loop on denied tool
  // calls until max-turns. For these content-only evals the input is already in the prompt,
  // so tell the model to answer directly.
  let systemPrompt = opts.systemPrompt;
  if (allowedTools.length === 0) {
    const directive =
      "\n\nYou have NO tools available in this session. Do not attempt any tool calls. " +
      "Answer directly and completely from the information given in the prompt.";
    systemPrompt = (systemPrompt ?? "") + directive;
  }

  const model = opts.model ?? EVAL_MODEL;
  const effort = opts.effort ?? EVAL_EFFORT;
  const cwd = opts.cwd ?? REPO_ROOT;
  const listingMode = opts.skillListing?.mode ?? EVAL_SKILL_LISTING;
  const { settings, env } = memoryIsolation();
  let effortUsed: string | undefined;
  let cliVersion: string | undefined;
  const modelsUsed = new Set<string>();
  const nested = new NestedAgents();
  const options: Options = {
    model,
    // Omitted entirely when unset, so every pre-existing row's conditions stay reproducible —
    // passing `effort: undefined` explicitly would be the same thing, but this keeps the intent
    // legible next to the SDK's "default depends on the model" semantics.
    ...(effort ? { effort } : {}),
    maxTurns: opts.maxTurns ?? MAX_TURNS,
    permissionMode: "bypassPermissions", // safe: evals only read/plan and tools are allow-listed
    systemPrompt,
    allowedTools,
    ...noToolsOption(allowedTools),
    disallowedTools: opts.disallowedTools,
    cwd,
    // Default: do NOT load on-disk config — isolates the injected artifact. workflowTask overrides.
    settingSources: opts.settingSources ?? [],
    ...(opts.plugins ? { plugins: opts.plugins } : {}),
    settings,
    env: withListingBudget(env as Record<string, string>, listingMode, opts.skillListing?.budget),
    // The stream then tells where each message of the session begins, also one without a word. The requests to the API stay the same.
    includePartialMessages: true,
    // They only read what the CLI says; the model sees nothing of it.
    hooks: {
      Stop: [{ hooks: [async (input) => ((effortUsed = input.effort?.level ?? effortUsed), {})] }],
      StopFailure: [{ hooks: [async (input) => (nested.stopFailure(input as StopFailureHookInput), {})] }],
    },
  };

  const trace = new SessionTrace();
  const { textParts, tools, subagents, skills, reads } = trace;
  // Whose words they are. `textParts` has them all; these are the ones the models wrote, and those the CLI wrote itself.
  const written: string[] = [];
  const notices: string[] = [];
  let silent = true;
  /**
   * The last message of the session itself. The stream brings its blocks one by one, and its id holds them together. `begun`: its
   * beginning was seen, so what was said before it is surely no part of it, and nothing after it is missing.
   */
  let last: { id?: string; begun?: true; blocks: string[] } = { blocks: [] };
  let sessionId: string | undefined;
  let resultText = "";
  /** The same without the results that report an error: there it is the CLI that speaks. */
  let answerText = "";
  const end: SessionEnd = {};
  let began = false;
  let numTurns = 0;
  // Resource metrics, read defensively off the result message (field names verified against the
  // installed SDK's types). On the subscription path total_cost_usd is meaningless, so we ignore
  // it and surface tokens only. Fall back to 0 whenever a field is absent — never throw.
  let durationMs = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let stoppedEarly = false;
  // Wall-clock fallback: on an early stop we break before the result message that carries
  // duration_ms/usage, so those stay 0. Stamp duration ourselves, and accumulate output tokens
  // off each assistant message, so an early-stopped case still reports meaningful metrics.
  const startedAt = Date.now();
  const enough = (): boolean =>
    opts.stopWhen?.({
      subagents: [...new Set(subagents)],
      filesRead: reads,
      toolsUsed: [...new Set(tools)],
      ...skills.use(),
    }) ?? false;

  // The SDK throws on an error result (e.g. max-turns). We still want the partial output
  // and the tool/subagent trace we collected, so catch and let the end speak for itself (session-end.ts).
  try {
    loop: for await (const msg of messagesOf({ prompt, options })) {
      began = true;
      nested.message(msg);
      sessionId ??= (msg as { session_id?: string }).session_id;
      if (msg.type === "system" && msg.subtype === "init") cliVersion = msg.claude_code_version;
      if (msg.type === "stream_event" && msg.event.type === "message_start" && !msg.parent_tool_use_id) {
        last = { id: msg.event.message.id, begun: true, blocks: [] };
      }
      if (msg.type === "assistant") {
        numTurns++;
        const byCli = msg.message.model === SYNTHETIC;
        const own = !msg.parent_tool_use_id && !byCli;
        if (own) modelsUsed.add(msg.message.model);
        if (own && msg.message.id !== last.id) last = { id: msg.message.id, blocks: [] };
        if (!msg.parent_tool_use_id) end.error = msg.error;
        outputTokens += (msg.message as any).usage?.output_tokens ?? 0;
        for (const block of msg.message.content as any[]) {
          if (block.type === "text") {
            (byCli ? notices : written).push(block.text);
            if (own) last.blocks.push(block.text);
            if (own && block.text.trim()) silent = false;
          }
          // Evidence is in — break the loop before a heavy nested subagent runs to completion.
          // Breaking the async iterator triggers its return()/abort, tearing down the subprocess.
          if (trace.said(block) && enough()) {
            stoppedEarly = true;
            break loop;
          }
        }
      } else if (msg.type === "user") {
        // The answers to the tool calls. A Skill call is evidence only once the tool has loaded the skill, so
        // an activation case stops here and not at the call; the model has not acted on the skill's text yet.
        const content = msg.message.content;
        if (!Array.isArray(content)) continue;
        for (const block of content as any[]) {
          if (skills.result(block) && enough()) {
            stoppedEarly = true;
            break loop;
          }
        }
      } else if (msg.type === "result") {
        end.result = msg;
        const m = msg as any;
        numTurns = m.num_turns ?? 0;
        durationMs = m.duration_ms ?? 0;
        inputTokens = m.usage?.input_tokens ?? 0;
        outputTokens = m.usage?.output_tokens ?? 0;
        if (m.result) resultText = m.result;
        if (m.result && !m.is_error) answerText = m.result;
      }
    }
  } catch (err) {
    if (!(err instanceof SdkThrew)) throw err; // a fault of the harness is not one of the session
    // Without a single message there was no session: the CLI could not be started. Anything else leaves a row. A turn-cap
    // end is never a crash, even when the session produced no prose at all — for a trace-asserted case the TRACE is the
    // measurement, and an activation negative is designed to run to the cap. And a session that broke off cost what it
    // cost. Re-throwing here was the cause of the long-unexplained shrinking denominator: the throw escapes
    // `await task(...)`, which sits OUTSIDE the try/finally that calls record(), so the case vanished from the ledger
    // entirely and the series silently averaged over fewer runs than it printed.
    if (!began) throw err.cause;
    end.thrown = err.message;
  }
  // A sentence of the CLI is no answer, unless the model has written it as well.
  const isNotice = (text: string) => !last.blocks.includes(text) && notices.includes(text);
  const result = end.result?.subtype === "success" && !end.result.is_error ? (end.result.result ?? "") : "";
  const final = isNotice(result) ? "" : result;
  if (final.trim()) silent = false;
  // `result` does not say what the last message holds (2.1.211). It is the last block alone, so blank if that is thinking or white space,
  // and the words of an older message if the last one is empty after a cut. So its own blocks count, if its beginning was seen. Without
  // that a blank `result` can stand for a message that nothing else tells of, and is taken for one.
  const said = last.blocks.join("\n");
  const lastMessage = said.trim() && (last.begun || last.blocks.includes(final)) ? said : written.includes(final) ? "" : final;
  // Stopped because the evidence was in: whatever came of tearing the session down, that is a normal end.
  const ending = stoppedEarly ? {} : namedIfBlank(nested.endOf(endingOf(end)), lastMessage);
  const endedByItself = !stoppedEarly && (ending.subtype === undefined || ending.subtype === EMPTY_FINAL);
  // What is judged holds no word of the CLI: such a sentence can meet a gate. Where nothing is judged it is the diagnosis, and stays.
  const judged = ending.failure === undefined && ending.subtype !== REFUSAL;

  // Without a result message nobody says how long it took, so fall back to the wall-clock duration.
  if (!end.result) durationMs = Date.now() - startedAt;

  const given = opts.skills;
  const listing = given && { mode: listingMode, ...(await confirmListing(sessionId, cwd, given.expected)) };

  return {
    text: judged ? assembleText(written, isNotice(answerText) ? "" : answerText) : assembleText(textParts, resultText),
    toolsUsed: [...new Set(tools)],
    subagents: [...new Set(subagents)],
    ...skills.use(),
    filesRead: reads,
    ...(given ? { skillSource: given.source, skillListing: listing } : {}),
    sessionId,
    numTurns,
    isError: ending.subtype !== undefined && ending.subtype !== EMPTY_FINAL,
    errorSubtype: ending.subtype,
    silent,
    ...(endedByItself ? { lastMessage } : {}),
    ...(judged ? { notices } : {}),
    measurementError: ending.failure,
    apiError: ending.api,
    model,
    effort,
    cliVersion,
    modelUsed: [...modelsUsed].join(", ") || undefined,
    effortUsed,
    metrics: { durationMs, inputTokens, outputTokens, toolCallCount: tools.length },
  };
}
