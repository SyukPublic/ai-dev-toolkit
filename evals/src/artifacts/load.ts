/**
 * Load a skill / agent artifact from disk as text, to inject as a system prompt. This is what
 * makes skillTask/agentTask measure the artifact's CONTENT in isolation. Artifacts are resolved
 * out of the plugin catalog (plugins/<plugin>/{skills,agents}/...) by bare name — see paths.ts.
 */

import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { MUTATING_TOOLS, EVAL_SKILL_REFS } from "../config.js";
import { frontmatter } from "./frontmatter.js";
import { skillDir, agentFile, isReferenceFile } from "./paths.js";

export function stripFrontmatter(md: string): string {
  if (md.startsWith("---")) {
    const end = md.indexOf("\n---", 3);
    if (end !== -1) return md.slice(end + 4).replace(/^\n+/, "");
  }
  return md;
}

export interface SkillPayload {
  text: string;
  /**
   * How many files the flag adds or would add: 0 is a skill without any. They are counted either way, as the row of a run
   * without them has to say whether the flag could have made a difference. Undefined when they could not be counted.
   */
  referenceFiles?: number;
}

/** The files that the flag adds, those directly in the folder. No folder is none; any other error is not. */
function referenceFiles(folder: string): string[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (e) {
    // A link that leads nowhere gives the same error, and is something that cannot be read, not nothing.
    if ((e as NodeJS.ErrnoException).code === "ENOENT" && !lstatSync(folder, { throwIfNoEntry: false })) return [];
    throw e;
  }
  return names.filter((f) => isReferenceFile(f) && statSync(join(folder, f)).isFile()).sort();
}

/**
 * SKILL.md plus references/*.md from a `references/` DIRECTORY. Note this is already MORE than
 * production injects: Claude Code loads only the SKILL.md body on invocation — every supporting
 * file (references/, flat examples.md / reference.md / rules/ …) is read on demand via the Read
 * tool ("loaded when needed", code.claude.com/docs/en/skills → Add supporting files). Flat
 * root .md files are deliberately NOT injected: the content tier measures what SKILL.md itself
 * teaches, and widening the set would need an arbitrary payload/not-payload convention
 * (README.md? AGENTS.md? eval fixtures?) no standard defines.
 *
 * `includeReferences` defaults to EVAL_SKILL_REFS (off). Pass it explicitly only from tests — the
 * knob is documented in config.ts, and the reason it exists is that "SKILL.md + references" and
 * "SKILL.md" are different measurements for the skills that ship a references/ directory.
 */
export function skillPayload(skillName: string, includeReferences: boolean = EVAL_SKILL_REFS): SkillPayload {
  const dir = skillDir(skillName);
  const skillMd = join(dir, "SKILL.md");
  if (!existsSync(skillMd)) throw new Error(`SKILL.md not found: ${skillMd}`);
  const refs = join(dir, "references");
  let files: string[] | undefined;
  try {
    files = referenceFiles(refs);
  } catch (e) {
    if (includeReferences) throw e; // without the flag only their number is not known
  }
  const parts = [readFileSync(skillMd, "utf8")];
  for (const f of (includeReferences && files) || []) {
    parts.push(`\n\n## Reference: ${f}\n\n${readFileSync(join(refs, f), "utf8")}`);
  }
  return { text: parts.join("\n"), referenceFiles: files?.length };
}

export const skillContent = (skillName: string, includeReferences?: boolean): string =>
  skillPayload(skillName, includeReferences).text;

/** An agent definition with its frontmatter stripped (the behavioral prompt only). */
export function agentContent(agentName: string): string {
  const f = agentFile(agentName);
  return stripFrontmatter(readFileSync(f, "utf8"));
}

export interface DeclaredAgent {
  model?: string;
  effort?: string;
  /** Preloaded skills, under the names the definition gives them. */
  skills: string[];
  /** Whether it is offered the Skill tool; without it there is no skill list and nothing to load. */
  skillTool: boolean;
}

/** What an agent's frontmatter asks the CLI for. */
export function declaredAgent(agentName: string): DeclaredAgent {
  const { model, effort, skills, tools } = frontmatter(readFileSync(agentFile(agentName), "utf8"));
  const list = (value: unknown): string[] =>
    (typeof value === "string" ? value.split(",") : ((value as unknown[]) ?? [])).map((s) => String(s).trim()).filter(Boolean);
  const offered = list(tools);
  return { model, effort, skills: list(skills), skillTool: offered.length === 0 || offered.some((t) => t === "*" || t === "Skill") };
}

// Tools the eval refuses to hand a subagent: evals run with bypassPermissions, so a mutating
// tool could take real actions. An agent that declares these still runs — it just runs
// read-only, which is all an eval ever needs. Filtering the declared list is only half the
// guard; agentTask also passes the same list as `disallowedTools`, because bypassPermissions
// ignores an allow-list.
const MUTATING = new Set(MUTATING_TOOLS);
const READONLY_FALLBACK = ["Read", "Grep", "Glob"];

/**
 * The tools an agent DECLARES in its frontmatter (`tools: Read, Glob, Grep`), so the eval can run
 * a tool-using agent the way production does instead of crippling it to content-only. Derived per
 * agent from its own declaration — no per-agent wiring. Returns [] when the agent declares no
 * tools (genuine content-only agent). Mutating tools are stripped for safety; a `*` / "All tools"
 * grant collapses to the read-only fallback rather than handing over Write/Bash.
 */
export function agentTools(agentName: string): string[] {
  const f = agentFile(agentName);
  const md = readFileSync(f, "utf8");
  const fmEnd = md.startsWith("---") ? md.indexOf("\n---", 3) : -1;
  const frontmatter = fmEnd !== -1 ? md.slice(0, fmEnd) : "";
  const line = frontmatter.match(/^tools:\s*(.+)$/m);
  if (!line) return [];
  const raw = line[1].trim();
  if (raw === "*" || /all tools/i.test(raw)) return [...READONLY_FALLBACK];
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !MUTATING.has(t));
}
