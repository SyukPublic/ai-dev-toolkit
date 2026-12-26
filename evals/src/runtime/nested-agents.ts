/**
 * The agents that a session starts, and whether one of them was lost: it ended without giving its result. The session goes
 * on without the report and can end well, so its own end (session-end.ts) says nothing about that. Nobody can tell whether
 * the report was needed, so a run with a lost call has no verdict, whatever the verdict would have been.
 *
 * It goes by the ids and the typed fields of the SDK, and never by a text, the order of the agents or their type. `failed`
 * alone is not enough either: the CLI says it of a refusal by the model and of the token limit too (2.1.211).
 */

import type { SDKAssistantMessage, SDKMessage, SDKTaskNotificationMessage, StopFailureHookInput } from "@anthropic-ai/claude-agent-sdk";
import { REFUSAL, type Ending } from "./session-end.js";

/** Kinds of an error that can only be technical. Closed on purpose: a new one gets no `api_error` until somebody has looked at it. */
const TECHNICAL = new Set(["server_error", "overloaded", "rate_limit", "authentication_failed", "oauth_org_not_allowed", "billing_error", "model_not_found"]);

const NOT_CONFIRMED = "cause not confirmed";

/** The start of one call. An agent that is called again keeps its `task` and has another `tool`. */
interface Call {
  task: string;
  tool?: string;
  type: string;
}
/** Stands for the `tool` of a call that nothing names. */
const UNNAMED = "";
/** Why a call was lost. `kind`: the API is confirmed as the cause. */
interface Cause {
  kind?: string;
  words: string;
}

/**
 * The cause of one `failed`, by the agent's own last message and by the hook, or nothing if this end belongs to the model.
 * The first rule that fits decides.
 */
function causeOf(said: SDKAssistantMessage | undefined, hook: string | undefined): Cause | undefined {
  const names = [...new Set([said?.error, hook])].filter((n) => n !== undefined && n !== "unknown").sort(); // `unknown` names nothing
  const [name] = names;
  const stop = said?.message.stop_reason;
  const refused = stop === REFUSAL;
  const open = (signs: (string | undefined)[]): Cause => ({ words: [NOT_CONFIRMED, signs.join(" and ")].filter(Boolean).join(": ") });
  if (names.length > 1 || (refused && name !== undefined && name !== "invalid_request")) return open(refused ? [...names, REFUSAL] : names);
  if (refused || name === "max_output_tokens") return undefined;
  // The CLI also calls a refusal by the model an `invalid_request`. Only this value on the agent's own error message excludes one.
  const technical = name === "invalid_request" ? said?.error === name && stop === "stop_sequence" : TECHNICAL.has(name ?? "");
  return technical ? { kind: name, words: name! } : open(names);
}

/** Those of one session. While the stream runs it only stores; what came of them is asked once, when it has ended. */
export class NestedAgents {
  private readonly calls: Call[] = [];
  private readonly ends: { task: string; tool?: string; status: SDKTaskNotificationMessage["status"] }[] = [];
  /** By the tool call that started the agent. */
  private readonly said = new Map<string, SDKAssistantMessage>();
  /** By the id of the agent. */
  private readonly hooks = new Map<string, string>();

  message(msg: SDKMessage): void {
    if (msg.type === "assistant" && msg.parent_tool_use_id) {
      this.said.set(msg.parent_tool_use_id, msg);
    } else if (msg.type === "system" && msg.subtype === "task_started" && msg.task_type === "local_agent") {
      const { task_id: task, tool_use_id: tool, subagent_type: type = "an agent without a type" } = msg;
      // The same call told twice is one call.
      if (!this.calls.some((c) => c.task === task && c.tool === tool)) this.calls.push({ task, tool, type });
    } else if (msg.type === "system" && msg.subtype === "task_notification") {
      this.ends.push({ task: msg.task_id, tool: msg.tool_use_id, status: msg.status });
    }
  }

  /** The hook `StopFailure`; that of the session itself names no agent. */
  stopFailure({ agent_id: agent, error }: StopFailureHookInput): void {
    if (agent) this.hooks.set(agent, error);
  }

  /**
   * What was lost of the calls of one agent that were seen to start. A call is known by its start or by an end that names it, and
   * several calls are possible as soon as two are known. Then an end or a hook that names none is not taken for either: such a
   * `failed` makes a loss `possible`, another end changes nothing, and the hook is no sign of a cause. An end that names a call
   * counts for that call alone. A start that names none is the only call that no other start names, and one of them if there are several.
   */
  private lossesOf(task: string): { lost: Cause[]; possible: Cause[] } {
    const started = this.calls.filter((c) => c.task === task);
    const ends = this.ends.filter((e) => e.task === task);
    const others = [...new Set(ends.flatMap(({ tool }) => (tool === undefined || started.some((c) => c.tool === tool) ? [] : [tool])))];
    const toolsOf = (call: Call) => (call.tool !== undefined ? [call.tool] : others.length ? others : [UNNAMED]);
    const tools = [...new Set([...started.flatMap(toolsOf), ...others])];
    const only = tools.length === 1 ? tools[0] : undefined;

    const last = new Map<string, number>();
    ends.forEach(({ tool = only }, i) => tool !== undefined && last.set(tool, i));
    const lastOf = (tool: string) => last.get(tool) ?? -1;
    const failed = (tool: string) => ends[lastOf(tool)]?.status === "failed";
    const causeAt = (tool: string): Cause | undefined => {
      if (!failed(tool)) return undefined;
      const agents = new Set([...this.calls, ...this.ends].filter((x) => x.tool === tool).map((x) => x.task));
      return causeOf(agents.size === 1 ? this.said.get(tool) : undefined, only !== undefined ? this.hooks.get(task) : undefined);
    };

    const oneOf = (calls: Call[]): Cause => ({ words: `${[...new Set(calls.map((c) => c.type))].sort().join(" or ")} (${NOT_CONFIRMED})` });
    const lost: Cause[] = [];
    const possible: Cause[] = [];
    for (const call of started) {
      const causes = toolsOf(call).map(causeAt);
      const [cause] = causes;
      if (causes.length === 1) lost.push(...(cause ? [{ kind: cause.kind, words: `${call.type} (${cause.words})` }] : []));
      // It is one of several: lost if each of them was.
      else if (causes.some(Boolean)) (causes.every(Boolean) ? lost : possible).push(oneOf([call]));
    }
    ends.forEach(({ tool = only, status }, i) => {
      // Nothing new if it can only repeat a `failed` that names its call, or if a later end names each call that it can be of.
      const open = tool === undefined && status === "failed" && started.flatMap(toolsOf).some((t) => !failed(t) && lastOf(t) < i);
      if (open) possible.push(oneOf(started));
    });
    // If the last end of all is such a `failed`, and every call has its own start and none is known to have failed, then one was lost.
    const { tool = only, status } = ends.at(-1) ?? {};
    const certain = tool === undefined && status === "failed" && tools.length === started.length && !tools.some(failed);
    return certain ? { lost: possible.slice(0, 1), possible: possible.slice(1) } : { lost, possible };
  }

  /**
   * The end of the run, given that of the session itself. A session that measured nothing, or that the model refused, has its
   * own reason; one that ended at its turn cap or token limit lost the call all the same. `under`: the agent under test, where
   * the CLI started it; it is none of its own agents.
   */
  endOf(session: Ending, under?: string): Ending {
    if (session.failure !== undefined || session.subtype === REFUSAL) return session;
    const calls = this.calls.filter((c) => c.task !== under);
    const agents = [...new Set(calls.map((c) => c.task))].map((task) => this.lossesOf(task));
    const lost = agents.flatMap((a) => a.lost);
    const possible = agents.flatMap((a) => a.possible);
    if (!lost.length && !possible.length) return session;
    const times = new Map<string, number>();
    for (const { words } of lost) times.set(words, (times.get(words) ?? 0) + 1);
    const each = [...times].map(([words, n]) => (n > 1 ? `${words} x${n}` : words)).sort().join(", ");
    const some = [...new Set(possible.map((c) => c.words))].sort().join(", ");
    const kinds = new Set(lost.map((l) => l.kind));
    const [kind] = kinds;
    return {
      subtype: "error",
      failure:
        (lost.length
          ? `${possible.length ? "at least " : ""}${lost.length} of ${calls.length} nested agents ended without a result: ${each}`
          : `${Math.min(possible.length, calls.length) > 1 ? "one or more" : 1} of ${calls.length} nested agents may have ended without a result: ${some}`) +
        (session.subtype ? `; the session itself ended with ${session.subtype}` : ""),
      // One field cannot name two causes, nor one for a loss that is only possible. No status: neither the stream nor the hook tells it.
      ...(!possible.length && kinds.size === 1 && kind !== undefined && { api: { kind } }),
    };
  }
}
