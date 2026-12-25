/**
 * What the skill tier gave a session, as far as a row can prove it: SKILL.md alone, or its `references/*.md` as well
 * (EVAL_SKILL_REFS=1). The flag is a condition of the run, like the model. The text of the skill is not: it is what is
 * under test, so two revisions with other texts or other files compare as long as the flag was the same.
 *
 * The flag alone does not decide it. Only the skill tier injects a skill, and only for a candidate; and for a skill
 * without references both settings give the same text. Whether it had any is known from
 *   1. the number of them on the row (`skill_ref_files`), counted when the text was made;
 *   2. for an older row, its commit, if the run began on a clean tree.
 * Nothing else proves it. The files as they are now least of all.
 */

import { execFileSync } from "node:child_process";
import { REPO_ROOT, isReferenceFile } from "../artifacts/paths.js";
import type { EvalRecord } from "./stats.js";

type Row = Pick<EvalRecord, "nodeid" | "config" | "skill_refs" | "skill_ref_files" | "git_sha" | "dirty" | "plugins_digest">;

interface Commit {
  /** Its skills by name, and whether each had a file that the flag adds. One of which that is not certain is not here. */
  references: Map<string, boolean>;
  /** Did its harness know the flag? One that did not always added the references. */
  knewFlag: boolean;
}

const commits = new Map<string, Commit | undefined>();

function readCommit(recorded: string): Commit | undefined {
  if (!/^[0-9a-f]{7,40}$/.test(recorded)) return undefined;
  // What `git replace` put in the place of an object in this clone is not what the run had.
  const git = (...args: string[]) =>
    execFileSync("git", ["--no-replace-objects", ...args], { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 });
  try {
    // Given a short ID, Git takes a branch or a tag of that name first. This lists the objects it can stand for, and from
    // here on the one there is goes by its whole ID.
    const [sha, another] = git("rev-parse", `--disambiguate=${recorded}`).split("\n");
    if (!sha || another || git("cat-file", "-t", sha).trim() !== "commit") return undefined;
    // -z: otherwise a name with other letters comes in quotes, and its skill would seem to have no references.
    const references = referencesIn(git("ls-tree", "-r", "-z", sha, "--", "plugins").split("\0"));
    return { references, knewFlag: git("show", `${sha}:evals/src/config.ts`).includes("EVAL_SKILL_REFS") };
  } catch {
    return undefined; // not in this clone
  }
}

/** What skillPayload() would have found (artifacts/load.ts, paths.ts), from the entries of a commit: mode, type, ID and path. */
function referencesIn(entries: string[]): Commit["references"] {
  const folders = new Map<string, { name: string; skill?: boolean; references?: boolean; unclear?: boolean }>();
  for (const entry of entries) {
    const [, mode, folder, name, path] = /^(\d+) \w+ \w+\t(plugins\/[^/]+\/skills\/([^/]+))\/(.+)$/s.exec(entry) ?? [];
    if (!mode) continue;
    if (!folders.has(folder)) folders.set(folder, { name });
    const found = folders.get(folder)!;
    const file = mode.startsWith("100"); // not a link: what it leads to, Git does not say
    const inside = /^references\/([^/]+)$/.exec(path)?.[1];
    if (path === "SKILL.md") found.skill = file;
    else if (inside !== undefined && isReferenceFile(inside)) found[file ? "references" : "unclear"] = true;
    else if (path === "references") found.unclear = true; // no folder but something else, a file or a link
  }
  const skills = [...folders.values()].filter((f) => f.skill);
  // Two of one name: the harness runs neither.
  const certain = skills.filter((s) => (s.references || !s.unclear) && skills.every((t) => t === s || t.name !== s.name));
  return new Map(certain.map((s) => [s.name, s.references === true]));
}

/**
 * The commit that a row's skill and harness came from. None for a dirty tree, which can have held anything, and none for a
 * row with a digest: the plugins can have been others since then (EVAL_PLUGINS_DIR).
 */
function commitOf(r: Row): Commit | undefined {
  if (r.dirty !== false || r.plugins_digest) return undefined;
  if (!commits.has(r.git_sha)) commits.set(r.git_sha, readCommit(r.git_sha));
  return commits.get(r.git_sha);
}

/** The skill that was injected. None in the other tiers and for a baseline, where the flag means nothing. */
const injected = (r: Row): string | undefined =>
  r.config === "baseline" ? undefined : /^skill:(\S+)/.exec(r.nodeid.split(" > ")[1] ?? "")?.[1];

/** The two fields, where they hold a value of theirs. Anything else is no evidence, and stands for no value. */
const recordedFlag = (r: Row): boolean | undefined => (typeof r.skill_refs === "boolean" ? r.skill_refs : undefined);
const recordedFiles = (r: Row): number | undefined =>
  Number.isSafeInteger(r.skill_ref_files) && r.skill_ref_files! >= 0 ? r.skill_ref_files : undefined;

/** Did the injected skill have references? Undefined when nothing proves it. */
export function hadReferences(r: Row): boolean | undefined {
  const files = recordedFiles(r);
  return files === undefined ? commitOf(r)?.references.get(injected(r) ?? "") : files > 0;
}

/**
 * The flag of the run. Undefined when nothing proves it, which is no value of its own: two such rows can be of both. For a
 * row that does not say, a skill without references means SKILL.md alone, and a harness without the flag all there was.
 */
export function flagOf(r: Row): boolean | undefined {
  const flag = recordedFlag(r);
  if (flag !== undefined) return flag;
  const had = hadReferences(r);
  return had === false ? false : had && commitOf(r)?.knewFlag === false ? true : undefined;
}

/** Nothing to tell apart, so nothing to prove. Most pairs end here, without a look at Git. */
const alike = (a: Row, b: Row): boolean =>
  !injected(a) || !injected(b) || (recordedFlag(a) !== undefined && recordedFlag(a) === recordedFlag(b));

/**
 * Do two results of one case compare: was their skill given to them in the same way? A row whose skill had no references
 * compares with either setting, as it would have been the same run.
 */
export function payloadMatch(a: Row, b: Row): "same" | "different" | "unknown" {
  if (alike(a, b)) return "same";
  const [x, y] = [hadReferences(a), hadReferences(b)];
  if (x === false || y === false) return "same";
  const [f, g] = [flagOf(a), flagOf(b)];
  if (f === undefined || g === undefined) return "unknown";
  if (f === g) return "same";
  return x && y ? "different" : "unknown";
}

/**
 * Does `r` belong to the norm of `of`: is it proven that it would have been the same run under the flag of that one? This is
 * more than `payloadMatch` asks. A row whose skill had no references compares with both settings, and a norm made of all
 * that compares with it would hold both. So a norm is of one flag, that of `of`, and two rows of it are never different.
 *
 * `of` itself always belongs to it, also when its flag is not known. It is told from the other rows as an object: pass one
 * of the rows that the norm is made of, and no copy.
 */
export function countsFor(r: Row, of: Row): boolean {
  if (r === of || alike(r, of) || hadReferences(r) === false) return true;
  const flag = flagOf(r);
  return flag !== undefined && flag === flagOf(of);
}
