/**
 * The transcript of ONE agent, read so that nothing of another agent or of the session that started it can get in,
 * and so that "it did not use the skill" is never said of a run nobody can vouch for.
 *
 * The CLI writes a file per agent, `<session>/subagents/agent-<id>.jsonl`. The stream of the SDK does not replace it:
 * the bundled CLI forwards none of what the agent did. Anything missing, cut short or doubtful is a MeasurementError.
 */

import { assembleText, SYNTHETIC } from "./run-claude.js";
import { SessionTrace } from "./session-trace.js";
import { listingOf } from "./skill-listing.js";
import { skillAnswer } from "./skill-trace.js";

/** The run says nothing about the agent, and why. */
export class MeasurementError extends Error {
  override name = "MeasurementError";
}

export interface AgentIdentity {
  sessionId: string;
  agentId: string;
  /** What the agent was started with. It names the folder of this very run, so no other agent has it. */
  task: string;
  /** What the CLI gave the caller at the end, which is the agent's last block of text. The transcript has to end with it. */
  answer: string;
}

export interface LoadedSkill {
  name: string;
  dir: string;
  text: string;
}

export interface AgentTranscript {
  trace: SessionTrace;
  /** All the agent wrote, as in the other tiers (`assembleText`). */
  text: string;
  /** The models that answered. */
  models: string[];
  cliVersion?: string;
  /** Skills whose text was there before the agent's first answer. */
  preloaded: LoadedSkill[];
  /** The skill list the agent was shown. */
  listing?: string;
  numTurns: number;
  inputTokens: number;
  outputTokens: number;
}

/** A line of the file, once `faultOf` has found nothing wrong with it. */
type Line = Record<string, any>;

const BASE_DIRECTORY = /^Base directory for this skill: ([^\n]+)\n\n([\s\S]*)$/;

const fail = (why: string): never => {
  throw new MeasurementError(why);
};

const isObject = (x: unknown): x is Line => typeof x === "object" && x !== null && !Array.isArray(x);
const isName = (x: unknown): boolean => typeof x === "string" && x !== "";
const isCount = (x: unknown): boolean => x === undefined || typeof x === "number";
const isMessage = (line: Line): boolean => line.type === "user" || line.type === "assistant";
const blocksOf = (line: Line): Line[] => (isMessage(line) && Array.isArray(line.message.content) ? line.message.content : []);

/**
 * What is wrong with a line, as far as it is read below; undefined when nothing is. Said here and not caught there, so
 * that a TypeError below is a fault of this harness and looks like one.
 */
function faultOf(line: unknown): string | undefined {
  if (!isObject(line)) return "is not an object";
  if (!isMessage(line)) return undefined;
  const { type, uuid, timestamp, message } = line;
  if (!isName(uuid)) return "is a message without an id of its own";
  if (Number.isNaN(Date.parse(timestamp))) return "is a message without a time";
  if (!isObject(message)) return `is of the type ${type} and holds no message`;
  const { content, usage } = message;
  if (typeof content !== "string" && !(Array.isArray(content) && content.every(isObject))) return "is a message without content";
  if (type === "assistant") {
    if (!isName(message.id) || !isName(message.model)) return "is an answer without its id or its model";
    if (usage !== undefined && !(isObject(usage) && isCount(usage.input_tokens) && isCount(usage.output_tokens))) {
      return "is an answer whose use of tokens cannot be read";
    }
  }
  for (const block of blocksOf(line)) {
    if (block.type === "text" && typeof block.text !== "string") return "has a block of text without the text";
    if (block.type === "tool_use" && !(type === "assistant" && isName(block.id) && isName(block.name) && isObject(block.input))) {
      return "has a tool call that is not whole or not the agent's";
    }
    if (block.type === "tool_result" && !(type === "user" && isName(block.tool_use_id))) {
      return "has a tool result that names no call or comes from the agent";
    }
  }
  return undefined;
}

function linesOf(jsonl: string): Line[] {
  if (!jsonl.endsWith("\n")) fail("the agent's transcript is cut short");
  return jsonl.split("\n").filter(Boolean).map((text, i) => {
    let line: unknown;
    try {
      line = JSON.parse(text);
    } catch (e) {
      fail(`the agent's transcript cannot be read: line ${i + 1}: ${(e as Error).message}`);
    }
    const fault = faultOf(line);
    if (fault) fail(`the agent's transcript cannot be read: line ${i + 1} ${fault}`);
    return line as Line;
  });
}

/** The skill in a message the CLI wrote to load it: its name in one block, its folder and text in the next. */
function loadedSkill(line: Line): LoadedSkill | undefined {
  const texts = blocksOf(line).filter((b) => b.type === "text").map((b) => b.text as string);
  const name = texts.map((t) => t.match(/<command-name>([^<]+)<\/command-name>/)?.[1]).find(Boolean);
  const body = texts.map((t) => t.match(BASE_DIRECTORY)).find(Boolean);
  return name && body ? { name, dir: body[1], text: body[2] } : undefined;
}

/**
 * The lines as the tree they are: each names the one before it, and all go back to one beginning. The way from any line
 * back to it, the line itself first.
 */
function waysBack(linked: Line[]): (line: Line) => Line[] {
  const known = new Map(linked.map((l) => [l.uuid, l]));
  if (known.size !== linked.length) fail("the agent's transcript has two lines with one id");
  const roots = linked.filter((l) => !l.parentUuid);
  const loose = linked.filter((l) => l.parentUuid && !known.has(l.parentUuid));
  if (roots.length !== 1 || loose.length) {
    fail(`the agent's transcript is not whole: ${roots.length} beginnings, ${loose.length} lines whose predecessor is missing`);
  }
  const wayBack = (line: Line): Line[] => {
    const way = new Set<Line>();
    for (let l: Line | undefined = line; l; l = known.get(l.parentUuid)) {
      if (way.has(l)) fail("the agent's transcript is not whole: it has lines that lead back to themselves, not to its beginning");
      way.add(l);
    }
    return [...way];
  };
  linked.forEach(wayBack);
  return wayBack;
}

/**
 * Whether a line beside the way to the end is one the CLI writes there. It does so only when calls run in parallel, and
 * then three things (measured on 2.1.211, and the same in the later versions seen):
 *   a further call of the same message, on the line that was written right before it;
 *   a result, on its call;
 *   the text of a skill, on the result that loaded it.
 * The id of the message alone proves nothing. Whatever else is there belongs to no run that led to this end.
 */
function isParallel(line: Line, linked: Line[], wayBack: (line: Line) => Line[]): boolean {
  const [, parent, ...rest] = wayBack(line);
  const [blocks, from] = [blocksOf(line), blocksOf(parent)];
  const holdsOnly = (type: string) => blocks.length > 0 && blocks.every((b) => b.type === type);
  if (line.type === "assistant") {
    // The text of a skill can carry an earlier time than the result it hangs on, so a line is as late as its way back.
    const written = (l: Line) => Math.max(...wayBack(l).map((x) => Date.parse(x.timestamp) || 0));
    const [after, at] = [written(parent), written(line)];
    const isFirst = linked.every((l) => l === line || !(written(l) > after && written(l) < at));
    const isOnly = linked.every((l) => l === line || l.type !== "assistant" || l.parentUuid !== line.parentUuid);
    const answer = [parent, ...rest].find((l) => l.type === "assistant");
    return holdsOnly("tool_use") && answer?.message.id === line.message.id && isFirst && isOnly;
  }
  if (holdsOnly("tool_result")) return blocks.every((b) => from.some((c) => c.type === "tool_use" && c.id === b.tool_use_id));
  return holdsOnly("text") && from.some((r) => r.type === "tool_result" && r.tool_use_id === line.sourceToolUseID);
}

/**
 * Every call has its own id and one result, every result comes after its call, and there is no other result. That of a
 * Skill call also has to say what became of the skill; for any other tool an empty result can be a good one.
 */
function checkCalls(messages: Line[], wayBack: (line: Line) => Line[]): void {
  const calls = new Map<string, { line: Line; name: string; input: Line }>();
  for (const line of messages) {
    for (const { type, id, name, input } of blocksOf(line)) {
      if (type !== "tool_use") continue;
      if (calls.has(id)) fail(`the agent's transcript has two tool calls with the id ${id}`);
      calls.set(id, { line, name, input });
    }
  }
  const answered = new Set<string>();
  for (const line of messages) {
    for (const block of blocksOf(line)) {
      if (block.type !== "tool_result") continue;
      const id = block.tool_use_id;
      const call = calls.get(id);
      if (!call || !wayBack(line).includes(call.line)) {
        throw new MeasurementError(`the agent's transcript has a tool result without a call before it (${id})`);
      }
      if (answered.has(id)) fail(`the agent's transcript has two results of one tool call (${id})`);
      answered.add(id);
      const skill = call.input.skill ?? call.input.command;
      if (call.name === "Skill" && !skillAnswer(skill, block)) {
        const said = JSON.stringify({ is_error: block.is_error, content: block.content }).slice(0, 160);
        fail(`the agent's transcript does not say whether the skill ${JSON.stringify(skill)} was loaded: ${said}`);
      }
    }
  }
  const open = [...calls.keys()].filter((id) => !answered.has(id));
  if (open.length) fail(`the agent's transcript has tool calls without a result (${open.join(", ")})`);
}

export function readAgentTranscript(jsonl: string, who: AgentIdentity): AgentTranscript {
  const lines = linesOf(jsonl);
  const linked = lines.filter((l) => l.uuid);
  if (lines.some((l) => l.sessionId !== who.sessionId || l.agentId !== who.agentId) || linked.some((l) => !l.isSidechain)) {
    fail("the agent's transcript holds lines of another agent or session");
  }
  const wayBack = waysBack(linked);
  const root = linked.find((l) => !l.parentUuid)!;
  const started = root.type === "user" && root.message.content;
  if (typeof started !== "string" || started.trim() !== who.task.trim()) {
    fail("the agent was not started with the task of this run, word for word");
  }

  // The CLI does not always write the lines in their order; the time stamps have it, and equal ones keep the file's.
  const messages = linked.filter(isMessage).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const answers = messages.filter((m) => m.type === "assistant");
  const refused = answers.find((m) => m.isApiErrorMessage || m.message.model === SYNTHETIC);
  if (refused) fail(`the agent got no answer: ${blocksOf(refused)[0]?.text ?? "?"}`);

  const end = messages.at(-1)!;
  const way = wayBack(end);
  /** The answer a message belongs to: its own, or the last one before it. None for what was there from the start. */
  const answerOf = (line: Line): Line | undefined => wayBack(line).find((l) => l.type === "assistant");
  const aside = messages.filter((m) => !way.includes(m) && (wayBack(m).includes(end) || !isParallel(m, linked, wayBack)));
  if (aside.length) fail(`the agent's transcript has ${aside.length} messages that did not lead to its end`);
  checkCalls(messages, wayBack);

  // One message is written as a line per block, each with the same id. The CLI reports the last block of text.
  const last = answers.filter((m) => m.message.id === end.message.id).flatMap(blocksOf).filter((b) => b.type === "text").at(-1);
  if (end.type !== "assistant" || !last?.text.trim() || last.text.trim() !== who.answer.trim()) {
    fail("the agent's transcript does not end with the answer the agent gave");
  }

  const trace = new SessionTrace();
  answers.flatMap(blocksOf).forEach((block) => trace.said(block));
  messages.filter((m) => m.type === "user").flatMap(blocksOf).forEach((block) => trace.skills.result(block));
  const usage = new Map(answers.map((m) => [m.message.id, m.message.usage ?? {}]));
  const sum = (of: "input_tokens" | "output_tokens") => [...usage.values()].reduce((n, u) => n + (u[of] ?? 0), 0);
  return {
    trace,
    text: assembleText(trace.textParts, who.answer),
    models: [...new Set(answers.map((m) => m.message.model))],
    cliVersion: messages[0].version,
    preloaded: messages.filter((m) => !answerOf(m)).flatMap((m) => loadedSkill(m) ?? []),
    listing: way.reverse().map(listingOf).find((list) => list !== undefined),
    numTurns: usage.size,
    inputTokens: sum("input_tokens"),
    outputTokens: sum("output_tokens"),
  };
}
