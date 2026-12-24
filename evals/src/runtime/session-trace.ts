/** What a session said and did, collected block by block. One collector for a stream and for a transcript. */

import { SPAWN_TOOLS } from "../config.js";
import { SkillTrace } from "./skill-trace.js";

export class SessionTrace {
  readonly textParts: string[] = [];
  readonly tools: string[] = [];
  readonly subagents: string[] = [];
  readonly reads: string[] = [];
  readonly skills = new SkillTrace();

  /** A block of an assistant message. True for a tool call. */
  said(block: any): boolean {
    if (block.type === "text") this.textParts.push(block.text);
    if (block.type !== "tool_use") return false;
    this.tools.push(block.name);
    this.skills.call(block);
    const input = block.input ?? {};
    if (SPAWN_TOOLS.has(block.name)) {
      const sub = input.subagent_type ?? input.agent_type ?? input.name;
      if (typeof sub === "string" && sub) this.subagents.push(sub);
    }
    if (block.name === "Read") {
      const fp = input.file_path ?? input.path;
      // Normalize to POSIX separators so downstream forward-slash substring checks
      // (filesRead .includes("a/b/c.md")) match on Windows too; no-op on Linux/WSL.
      if (typeof fp === "string" && fp) this.reads.push(fp.replace(/\\/g, "/"));
    }
    return true;
  }
}
