/**
 * The list of skills a session is shown, and whether their descriptions really reached it.
 *
 * The CLI gives that list 1% of the model's context window: about 8000 characters at 200k tokens, most of it
 * taken by the built-in skills. With every plugin in the workspace, haiku-4-5 then saw most plugin skills by
 * NAME only (314 of the 323 kept transcripts), so a trigger case tested the name, and a near-miss passed for
 * the wrong reason. Nothing in the output said so. The same happens to a model with a 1M window on an account
 * or a backend that gives it 200k, so the limit is set here and never left to the machine.
 *
 * Two different facts, kept apart on every record:
 *   mode        what this harness ASKED for: `full` (a limit with room for every description) or `cli` (the
 *               CLI's own limit, to measure what a user of that model gets).
 *   visibility  what the session GOT, read from the transcript the CLI writes: `complete` when every skill the
 *               session was given is listed with its whole description, `partial` when some are not, `unknown`
 *               when there is no transcript or no list in it. Asking for `full` is no proof of `complete`.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { frontmatter } from "../artifacts/frontmatter.js";

export type SkillListingMode = "full" | "cli";
export type SkillListingVisibility = "complete" | "partial" | "unknown";

/** Read by the CLI; it wins over the setting `skillListingBudgetFraction` (measured on 2.1.211). */
export const LISTING_BUDGET_ENV = "SLASH_COMMAND_TOOL_CHAR_BUDGET";
/** Characters for the list in `full`. The list of all plugins takes about 18,500 (2026-12-24). */
export const FULL_LISTING_BUDGET = 60_000;

/**
 * The child environment with the limit of the chosen mode. A value inherited from the shell of whoever runs
 * the evals never decides: `full` overwrites it, `cli` removes it.
 */
export function withListingBudget(
  env: Record<string, string>,
  mode: SkillListingMode,
  fullBudget: number = FULL_LISTING_BUDGET,
): Record<string, string> {
  const out = { ...env };
  delete out[LISTING_BUDGET_ENV];
  if (mode === "full") out[LISTING_BUDGET_ENV] = String(fullBudget);
  return out;
}

/** A skill the session was given, under the name it is listed by there. */
export interface ExpectedSkill {
  name: string;
  description: string;
}

/**
 * The skills in `<dir>/<name>/SKILL.md`, read from the very copy the session loads. So the expected list
 * follows the revision of the plugins under test, and no number of skills is written down anywhere.
 */
export function expectedSkills(dir: string, prefix = ""): ExpectedSkill[] {
  if (!existsSync(dir)) return [];
  const out: ExpectedSkill[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const file = join(dir, entry, "SKILL.md");
    if (!existsSync(file)) continue;
    const data = frontmatter(readFileSync(file, "utf8"));
    if (data["disable-model-invocation"] === true) continue; // never offered to the model
    out.push({ name: prefix + (data.name ?? entry), description: String(data.description ?? "").trim() });
  }
  return out;
}

/** The expected skills that are not in the list with their whole description. */
export function listingGaps(list: string, expected: ExpectedSkill[]): string[] {
  const lines = `\n${list.replace(/\r\n/g, "\n")}\n`;
  return expected
    .filter((s) => !s.description || !lines.includes(`\n- ${s.name}: ${s.description.replace(/\r\n/g, "\n")}\n`))
    .map((s) => s.name);
}

export interface ListingCheck {
  visibility: SkillListingVisibility;
  /**
   * The given skills whose whole description is in the list. A skill that is in neither `described` nor `gaps` was
   * not given at all: the revision under test has none of that name, and `complete` says nothing about it.
   */
  described: string[];
  /** Given skills listed by name only, cut short, or missing. Empty unless `partial`. */
  gaps: string[];
  /** The list that was shown, whatever is missing from it; absent when there was none to read. */
  id?: string;
}

/**
 * Names a list by its whole text, the CLI's built-in skills included, since the model chooses among those as well.
 * Sessions with one id chose from the same names and descriptions. A change of the plugins that touches neither
 * leaves the id alone, which `plugins_digest` does not.
 */
export const listingId = (list: string): string =>
  createHash("sha256").update(list.replace(/\r\n/g, "\n").trim()).digest("hex").slice(0, 12);

/** Compare what was listed with what was given. No list, or nothing to look for, settles nothing. */
export function checkListing(list: string | undefined, expected: ExpectedSkill[]): ListingCheck {
  if (list === undefined) return { visibility: "unknown", described: [], gaps: [] };
  const id = listingId(list);
  if (expected.length === 0) return { visibility: "unknown", described: [], gaps: [], id };
  const gaps = listingGaps(list, expected);
  const described = expected.map((s) => s.name).filter((n) => !gaps.includes(n));
  return { visibility: gaps.length ? "partial" : "complete", described, gaps, id };
}

const projectsDir = (): string => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");

/** The transcript of a session. Its folder is named after the cwd, which the CLI may resolve first, so ask by id. */
function transcriptFile(sessionId: string, cwd: string): string | undefined {
  const root = projectsDir();
  if (!existsSync(root)) return undefined;
  const direct = join(root, cwd.replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`);
  if (existsSync(direct)) return direct;
  return readdirSync(root)
    .map((d) => join(root, d, `${sessionId}.jsonl`))
    .find((f) => existsSync(f));
}

/** The text of the skill list, when this line of a transcript is the one with it. */
export const listingOf = ({ attachment }: { attachment?: { type?: string; content?: unknown } }): string | undefined =>
  attachment?.type === "skill_listing" && typeof attachment.content === "string" ? attachment.content : undefined;

/** The text of the skill list recorded in a transcript, or undefined when it holds none. */
export function listingInTranscript(jsonl: string): string | undefined {
  for (const line of jsonl.split("\n")) {
    if (!line.includes('"skill_listing"')) continue;
    try {
      const list = listingOf(JSON.parse(line));
      if (list !== undefined) return list;
    } catch {
      // the last line of a session that was stopped early can be cut short
    }
  }
  return undefined;
}

/**
 * What a finished session was shown. The CLI writes the list before its first request; a session stopped at
 * its first tool call may still be flushing, hence the short wait.
 */
export async function confirmListing(
  sessionId: string | undefined,
  cwd: string,
  expected: ExpectedSkill[],
): Promise<ListingCheck> {
  let list: string | undefined;
  for (let i = 0; sessionId && list === undefined && i < 10; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 150));
    const file = transcriptFile(sessionId, cwd);
    if (file) list = listingInTranscript(readFileSync(file, "utf8"));
  }
  return checkListing(list, expected);
}
