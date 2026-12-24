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

/** A skill is addressed bare in the workspace and as `plugin:skill` in an installation. */
export const isSkill = (called: string, skill: string): boolean => called === skill || called.endsWith(`:${skill}`);

/** The SKILL.md itself: not a copy beside it (`SKILL.md.bak`), and not the way through it to another file. */
const isSkillFile = (path: string, skill: string): boolean =>
  posix.normalize(`/${path.replace(/\\/g, "/")}`).endsWith(`/skills/${skill}/SKILL.md`);

/** Did a skill engage: was it loaded, or was its SKILL.md read? A refused call is neither. */
export const skillEngaged = (use: Pick<SkillUse, "skillsLoaded" | "skillFilesRead">, skill: string): boolean =>
  use.skillsLoaded.some((s) => isSkill(s, skill)) || use.skillFilesRead.some((f) => isSkillFile(f, skill));
