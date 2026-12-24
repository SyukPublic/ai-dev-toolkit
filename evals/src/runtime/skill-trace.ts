/**
 * What a session did about skills, with the four things kept apart that one list used to mix:
 *   attempted  the model called the Skill tool with this name
 *   loaded     and the tool loaded it: the skill's text is in the session
 *   failed     or refused (`Unknown skill`, a denied call)
 *   filesRead  it opened a file of a skill with Read instead, and the read succeeded
 * A call whose answer never came (the session was stopped or ended first) is attempted and nothing more.
 *
 * Counting the call as the load hid a fault for months: in the agent tier every plugin skill answered
 * `Unknown skill`, 192 recorded runs called one, and the trace showed them as skills that were used.
 * Whether a loaded skill's guidance was FOLLOWED is another question again, and the judge's.
 */

import { posix } from "node:path";

export interface SkillUse {
  skillsAttempted: string[];
  skillsLoaded: string[];
  skillsFailed: string[];
  skillFilesRead: string[];
}

const SKILL_FILE = /(?:^|\/)skills\/[^/]+\/.+/;

/** The texts of a tool's answer, which is a string or a list of blocks. */
const textsOf = (content: unknown): string[] =>
  typeof content === "string"
    ? [content]
    : Array.isArray(content)
      ? content.map((b) => (typeof b === "string" ? b : b?.text)).filter((t) => typeof t === "string")
      : [];

/** The CLI wraps a refusal in this tag, and does not always set `is_error` beside it. */
const isRefusal = (text: string): boolean => text.trimStart().startsWith("<tool_use_error>");

export class SkillTrace {
  private readonly pending = new Map<string, { skill?: string; file?: string }>();
  private readonly attempted = new Set<string>();
  private readonly loaded = new Set<string>();
  private readonly failed = new Set<string>();
  private readonly read = new Set<string>();

  /** A tool_use block of an assistant message. */
  call(block: { id?: string; name?: string; input?: Record<string, unknown> }): void {
    const input = block.input ?? {};
    if (block.name === "Skill") {
      const skill = input.skill ?? input.command;
      if (typeof skill !== "string" || !skill) return;
      this.attempted.add(skill);
      if (block.id) this.pending.set(block.id, { skill });
    } else if (block.name === "Read") {
      const path = input.file_path ?? input.path;
      if (typeof path !== "string") return;
      const file = path.replace(/\\/g, "/");
      if (block.id && SKILL_FILE.test(file)) this.pending.set(block.id, { file });
    }
  }

  /** A tool_result block of a user message. True when it settled a skill call or the read of a skill's file. */
  result(block: { type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }): boolean {
    if (block.type !== "tool_result" || !block.tool_use_id) return false;
    const call = this.pending.get(block.tool_use_id);
    if (!call) return false;
    this.pending.delete(block.tool_use_id);
    const refused = block.is_error === true || textsOf(block.content).some(isRefusal);
    if (call.skill) (refused ? this.failed : this.loaded).add(call.skill);
    if (call.file && !refused) this.read.add(call.file);
    return true;
  }

  use(): SkillUse {
    return {
      skillsAttempted: [...this.attempted],
      skillsLoaded: [...this.loaded],
      skillsFailed: [...this.failed],
      skillFilesRead: [...this.read],
    };
  }
}

/** The name of a skill that was called, as the CLI reads it: without spaces around it and one slash in front. */
export const skillName = (called: string): string => called.trim().replace(/^\//, "");

const isNamed = (name: string, skill: string): boolean => name === skill || name.endsWith(`:${skill}`);

/**
 * Whether a call was of this skill. A skill is addressed bare in the workspace and as `plugin:skill` in an installation,
 * so its bare name covers both, and its full name is of one plugin only.
 */
export const isSkill = (called: string, skill: string): boolean => isNamed(skillName(called), skill);

/** `Launching skill: <name>` and nothing more, or the name of a skill that forked, with its result after it. */
const LOADED = /^(?:Launching skill: (.+)|Skill "(.+?)" completed \(forked execution\)\.)/;
/** The refusals that name the skill. Others, like a denied call, name none. */
const REFUSED = [
  /^Unknown skill: (.+?)(?:\. (?:Did you mean|Directory-scoped variants exist).*)?$/,
  /^Invalid skill format: (.*)$/,
  /^Skill (.+?) (?:cannot be used with|is not in this session's|could not be downloaded|is already executing) /,
  /^(.+?) is an? .+, not a skill\./,
];
const nameIn = (refusal: string): string[] => {
  const reason = `${refusal.replace(/<\/?tool_use_error>/g, "").trim()} `;
  return REFUSED.flatMap((form) => reason.match(form)?.[1].trim() ?? []).slice(0, 1);
};
/** What was said, a refusal apart from what follows it. A tag further on in a text is a quote, not a refusal. */
const partsOf = (text: string): string[] => {
  const [, refusal, rest] = text.match(/^\s*(<tool_use_error>[^]*?<\/tool_use_error>)([^]*)$/) ?? [];
  return refusal ? [refusal, ...partsOf(rest)] : text.trim() ? [text.trim()] : [];
};

/**
 * What the Skill tool answered to a call, by the answers the CLI has (2.1.211): that it loaded the skill, or a refusal,
 * each with the `skillName` of the call. Undefined when the answer is neither, is both, or is about another skill: then
 * nobody can say whether the skill was loaded.
 */
export function skillAnswer(called: unknown, answer: { is_error?: unknown; content?: unknown }): "loaded" | "failed" | undefined {
  const { is_error, content } = answer;
  if (is_error !== undefined && typeof is_error !== "boolean") return undefined;
  const name = typeof called === "string" ? skillName(called) : undefined;
  const isIt = (said: string): boolean => name !== undefined && (isNamed(said, name) || isNamed(name, said));

  const parts = textsOf(content).flatMap(partsOf);
  const loads = parts.flatMap((part) => part.match(LOADED) ?? []).length;
  const refusals = parts.filter(isRefusal);
  if (is_error || refusals.length) {
    const isOne = !loads && is_error !== false;
    return isOne && (refusals.length ? refusals : parts).flatMap(nameIn).every(isIt) ? "failed" : undefined;
  }
  const [line, launched, forked] = parts[0]?.match(LOADED) ?? [];
  const isWhole = parts.length === 1 && (forked !== undefined || line === parts[0]);
  return isWhole && isIt(forked ?? launched) ? "loaded" : undefined;
}

/** The SKILL.md itself: not a copy beside it (`SKILL.md.bak`), and not the way through it to another file. */
const isSkillFile = (path: string, skill: string): boolean =>
  posix.normalize(`/${path.replace(/\\/g, "/")}`).endsWith(`/skills/${skill}/SKILL.md`);

/** Did a skill engage: was it loaded, or was its SKILL.md read? A refused call is neither. */
export const skillEngaged = (use: Pick<SkillUse, "skillsLoaded" | "skillFilesRead">, skill: string): boolean =>
  use.skillsLoaded.some((s) => isSkill(s, skill)) || use.skillFilesRead.some((f) => isSkillFile(f, skill));
