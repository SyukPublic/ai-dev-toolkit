/**
 * Evidence for the rows recorded before a run checked its own skill list (2026-12-24):
 *
 *   pnpm eval:listing-evidence
 *
 * Such a row does not say what its session was shown, and nothing about it can be assumed: haiku-4-5 has had
 * complete lists, sonnet-5 on 200k tokens would not. Where the CLI still keeps the session's transcript, the list
 * is in it. This tool links a row to its transcript and writes what the transcript proves to
 * `results/skill-listing-evidence.json`; `loadRecords` lays that over the row. No row is rewritten, and a row without
 * a certain link stays unknown.
 *
 * The link comes first, and what the transcript holds afterwards: a session that has no list is still a session the
 * row may come from. A link is certain when the row has exactly ONE possible session and that session is possible for
 * no other row. Whatever a row or a transcript does not say excludes nothing.
 *
 * What a linked transcript does not prove is that the list was COMPLETE: which skills the plugins had that day is in
 * no transcript. So it says `partial` where a description is visibly missing and `unknown` otherwise, unless the list
 * is word for word one that a later session confirmed against its own revision.
 */

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EVALS_DIR, RESULTS_DIR, listSkills } from "../artifacts/paths.js";
import { listingId, listingInTranscript } from "../runtime/skill-listing.js";
import { EVIDENCE_FILE, evidenceKey, loadRecords, type EvalRecord, type ListingEvidence, type ListingFacts } from "./stats.js";

export interface Session {
  id: string;
  prompt: string;
  /** Empty when no answer of a model is in the transcript. */
  model: string;
  /** Epoch ms of the first message; NaN when it cannot be read. */
  start: number;
  text: string;
  list?: string;
}

/** What a row says about the session it comes from. */
export interface Trail {
  /** What its evidence is filed under (`evidenceKey`). */
  key: string;
  /** The case's prompt; undefined when it is not known today. */
  prompt?: string;
  model?: string;
  /** The session started after the run did and before the row was written, both in epoch ms. */
  start: number;
  end: number;
  /** The recorded reply, or empty: an activation that worked was stopped before it said anything. */
  text: string;
}

/** `20261224T105909` → epoch ms. The id is stamped in UTC, before the first session of the run starts. */
export const runStart = (runId: string): number =>
  Date.parse(runId.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d).*$/, "$1-$2-$3T$4:$5:$6Z"));

const countOf = (xs: string[]): Map<string, number> => {
  const out = new Map<string, number>();
  for (const x of xs) out.set(x, (out.get(x) ?? 0) + 1);
  return out;
};

const possible = (row: Trail, s: Session): boolean =>
  s.prompt === row.prompt &&
  (!row.model || !s.model || s.model.startsWith(row.model)) &&
  !(s.start < row.start || s.start > row.end);

/** Per row its session, or why it has none. All rows at once: a session that two of them may come from proves neither. */
export function linkSessions(rows: Trail[], sessions: Session[]): (Session | string)[] {
  const candidates = rows.map((row) => (row.prompt === undefined ? [] : sessions.filter((s) => possible(row, s))));
  const claims = countOf(candidates.flat().map((s) => s.id));
  const keys = countOf(rows.map((r) => r.key));
  return rows.map((row, i) => {
    const [only, ...more] = candidates[i];
    if (row.prompt === undefined) return "its case or prompt is not known today";
    if (!row.model) return "the row names no model";
    if (keys.get(row.key)! > 1) return "several rows share its run id and case"; // evidence for one would be read for all
    if (!only) return "no transcript";
    if (more.length) return "several possible sessions";
    if (claims.get(only.id)! > 1) return "its session may be another row's";
    if (row.text && row.text !== only.text) return "the reply differs";
    return only;
  });
}

/**
 * What a list proves about the skills named: which are there with a description, and which without one or with one
 * the CLI cut (its ellipsis shows). Undefined when none of them is there. `confirmed` holds the ids of lists that
 * sessions with a check of their own found complete.
 */
export function factsOf(list: string, skills: string[], confirmed: ReadonlySet<string>): ListingFacts | undefined {
  const lines = list.replace(/\r\n/g, "\n").split("\n");
  const entry = (name: string) => lines.find((l) => l === `- ${name}` || l.startsWith(`- ${name}: `));
  const listed = skills.filter(entry);
  if (listed.length === 0) return undefined;
  const gaps = listed.filter((n) => entry(n) === `- ${n}` || entry(n)!.endsWith("…"));
  return {
    visibility: gaps.length ? "partial" : confirmed.has(listingId(list)) ? "complete" : "unknown",
    described: listed.filter((n) => !gaps.includes(n)),
    gaps,
  };
}

function readSession(file: string): Session {
  const jsonl = readFileSync(file, "utf8");
  const s: Session = { id: basename(file, ".jsonl"), prompt: "", model: "", start: NaN, text: "", list: listingInTranscript(jsonl) };
  const said: string[] = [];
  let prompted = false;
  for (const line of jsonl.split("\n")) {
    let d: any;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    const content = d.message?.content;
    if (d.type === "user" && !prompted) {
      prompted = true;
      s.prompt = typeof content === "string" ? content : (content ?? []).map((b: any) => b.text ?? "").join("");
      s.start = Date.parse(d.timestamp);
    } else if (d.type === "assistant") {
      if (!s.model && d.message.model !== "<synthetic>") s.model = d.message.model;
      for (const b of content ?? []) if (b.type === "text") said.push(b.text);
    }
  }
  s.text = said.join("\n").trim();
  return s;
}

/** A suite's folder below `plugins/` and a case's name: the same name in two suites is two cases. */
const caseKey = (file: string, name: string): string =>
  `${dirname(file.replace(/\\/g, "/").replace(/^.*\/evals\/plugins\//, ""))}|${name}`;

/**
 * Case → prompt, from the case files as they are now. A prompt edited since links to nothing, and a file that needs
 * vitest to load (it imports the barrel) is skipped by name: its rows stay unknown.
 */
async function casePrompts(): Promise<Map<string, string | undefined>> {
  const out = new Map<string, string | undefined>();
  const skipped: string[] = [];
  for (const f of readdirSync(join(EVALS_DIR, "plugins"), { recursive: true }) as string[]) {
    if (!f.endsWith(".cases.ts")) continue;
    const cases = await import(pathToFileURL(join(EVALS_DIR, "plugins", f)).href).catch(() => skipped.push(basename(f)) && {});
    for (const c of Object.values(cases).filter(Array.isArray).flat()) {
      if (!c?.name || !c?.prompt) continue;
      const key = caseKey(f, c.name);
      out.set(key, out.has(key) && out.get(key) !== c.prompt ? undefined : c.prompt);
    }
  }
  if (skipped.length) console.log(`case files that do not load outside vitest: ${skipped.join(", ")}`);
  return out;
}

const HOURS = 3600_000;

async function main(): Promise<void> {
  // Where an eval with a skill list can have run; a contrast case also has a control in an empty folder.
  const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  const sessions = readdirSync(projects)
    .filter((d) => /marketplace-eval-ws|eval-control/.test(d))
    .flatMap((d) => readdirSync(join(projects, d)).filter((f) => f.endsWith(".jsonl")).map((f) => join(projects, d, f)))
    .map(readSession);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const prompts = await casePrompts();
  const records = loadRecords();
  const evidence: Record<string, ListingEvidence> = {};

  // Rows that name their session need no link. They tell which lists are known to be complete.
  const own = records.filter((r) => r.session_id);
  const confirmed = new Set<string>();
  for (const r of own) {
    const list = byId.get(r.session_id!)?.list;
    if (!r.skill_source || list === undefined) continue;
    evidence[evidenceKey(r)] = { session: r.session_id!, id: listingId(list) };
    if (r.skill_listing_visibility === "complete") confirmed.add(listingId(list));
  }

  const old = records.filter((r) => !r.session_id);
  // Also the skills that rows were about and the plugins no longer have.
  const skills = [...new Set([...listSkills().map((s) => s.name), ...records.flatMap((r) => r.skill ?? [])])];
  const taken = new Set(own.map((r) => r.session_id));
  const trail = (r: EvalRecord): Trail => {
    const [file, , ...name] = r.nodeid.split(" > ");
    const output = join(RESULTS_DIR, r.output_file ?? "");
    const written = Boolean(r.output_file) && existsSync(output);
    const start = runStart(r.run_id);
    return {
      key: evidenceKey(r),
      prompt: prompts.get(caseKey(file, name.join(" > "))),
      model: r.model,
      start,
      // Not the start of the case's next run: runs of one case can overlap.
      end: written ? statSync(output).mtimeMs : start + 3 * HOURS,
      text: written ? readFileSync(output, "utf8").trim() : "",
    };
  };
  const linked: ListingFacts[] = [];
  const without: string[] = [];
  linkSessions(old.map(trail), sessions.filter((s) => !taken.has(s.id))).forEach((link, i) => {
    if (typeof link === "string") return void without.push(link);
    const facts = link.list === undefined ? undefined : factsOf(link.list, skills, confirmed);
    if (!facts) return void without.push("its transcript lists no skill of the plugins");
    evidence[evidenceKey(old[i])] = { session: link.id, id: listingId(link.list!), facts };
    linked.push(facts);
  });

  writeFileSync(EVIDENCE_FILE, JSON.stringify(evidence, null, 1));
  const count = (v: string) => linked.filter((f) => f.visibility === v).length;
  console.log(
    `${sessions.length} transcripts, ${records.length} rows\n` +
      `${own.length} rows with a session of their own: the list of ${Object.keys(evidence).length - linked.length} found\n` +
      `${old.length} older rows: ${linked.length} linked (${count("complete")} complete, ${count("partial")} partial, ` +
      `${count("unknown")} with no description missing among the skills listed, but unknown whether that was all of them)`,
  );
  for (const [why, n] of [...countOf(without)].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)} without evidence: ${why}`);
  console.log(`-> ${EVIDENCE_FILE}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await main();
}
