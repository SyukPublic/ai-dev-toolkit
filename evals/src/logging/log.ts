/**
 * Human-readable run output. `logTrace` shows what a session DID (the trace workflow evals
 * assert on); `logVerdict` shows the judge's per-practice reasoning. Both no-op under EVAL_QUIET
 * so multi-run aggregation isn't drowned in per-run spam.
 */

import { RED, GREEN, YELLOW, DIM, RESET } from "../ansi.js";
import { QUIET } from "../config.js";
import type { Result } from "../runtime/run-claude.js";
import { EMPTY_FINAL } from "../runtime/session-end.js";
import type { SkillUse } from "../runtime/skill-trace.js";
import type { Verdict } from "../scoring/llm-judge.js";

const list = (xs: string[]): string => xs.join(", ") || "(none)";

/** One line on what the session did about skills. A refused call is named as such, never as a skill used. */
export function skillReport(r: SkillUse): string {
  const unanswered = r.skillsAttempted.filter((s) => !r.skillsLoaded.includes(s) && !r.skillsFailed.includes(s));
  return (
    `skills loaded: ${list(r.skillsLoaded)}` +
    (r.skillsFailed.length ? ` | FAILED to load: ${list(r.skillsFailed)}` : "") +
    (unanswered.length ? ` | called, no answer: ${list(unanswered)}` : "") +
    (r.skillFilesRead.length ? ` | skill files read: ${r.skillFilesRead.length}` : "")
  );
}

/** What the session was shown of the skill descriptions, or undefined when all of them are confirmed. */
export function listingWarning(listing: Result["skillListing"]): string | undefined {
  if (!listing || listing.visibility === "complete") return undefined;
  return listing.visibility === "partial"
    ? `skill list (${listing.mode}): NOT complete, without a whole description: ${listing.gaps.join(", ")}`
    : `skill list (${listing.mode}): NOT CONFIRMED, the session's transcript holds no list to check`;
}

/**
 * Print what a session ACTUALLY did — tools, subagent(s), skills, files read, turns — plus a
 * short preview of its final text. The trace does not lie the way prose does.
 */
export function logTrace(label: string, result: Result): void {
  if (QUIET) return;
  if (result.measurementError !== undefined) {
    console.log(`\n  trace: ${label} — ${RED}NOT MEASURED${RESET}: ${result.measurementError}`);
    return;
  }
  const status = result.isError ? `${RED}ERROR${RESET}` : `${GREEN}ok${RESET}`;
  console.log(`\n  trace: ${label} — ${status} (${result.numTurns} turns)`);
  if (result.agentRun) {
    const { type, declared, preloaded } = result.agentRun;
    console.log(
      `    agent:     ${type} | declared ${declared.model}/${declared.effort ?? "no effort"} | ran on ${result.modelUsed}` +
        ` with ${result.effortUsed}, CLI ${result.cliVersion} | preloaded: ${list(preloaded ?? [])}`,
    );
  }
  console.log(`    tools:     ${result.toolsUsed.join(", ") || "(none)"}`);
  console.log(`    subagents: ${result.subagents.join(", ") || "(none)"}`);
  console.log(`    ${skillReport(result)}`);
  const warning = listingWarning(result.skillListing);
  if (warning) console.log(`    ${YELLOW}${warning}${RESET}`);
  console.log(`    reads:     ${result.filesRead.join(", ") || "(none)"}`);
  const m = result.metrics;
  console.log(
    `    metrics:   ${result.numTurns} turns · ${m.durationMs}ms · ` +
      `${m.inputTokens}→${m.outputTokens} tok · ${m.toolCallCount} tool calls`,
  );
  if (result.silent || result.errorSubtype === EMPTY_FINAL) {
    console.log(`    ${YELLOW}${result.silent ? "the session said nothing itself" : "the last message is blank; what follows was said before it"}${RESET}`);
  }
  for (const notice of result.notices ?? []) console.log(`    ${YELLOW}not in the text, written by the CLI: ${notice}${RESET}`);
  const preview = result.text.slice(0, 300).replace(/\n/g, " ");
  console.log(`    ${DIM}text: ${preview}${result.text.length > 300 ? "…" : ""}${RESET}`);
}

/** Print the judge's per-practice breakdown: score, PASS/FAIL, and the verbatim evidence quote. */
export function logVerdict(label: string, verdict: Verdict): void {
  if (QUIET) return;
  const pct = Math.round(verdict.score * 100);
  const scoreColor = verdict.score >= 1 ? GREEN : verdict.score > 0 ? YELLOW : RED;
  console.log(`\n  judge: ${label} — ${scoreColor}${verdict.passed}/${verdict.total} (${pct}%)${RESET}`);
  for (const r of verdict.results) {
    const mark = r.passed ? `${GREEN}PASS${RESET}` : `${RED}FAIL${RESET}`;
    console.log(`    [${mark}] ${r.practice}`);
    console.log(`      ${DIM}evidence: ${r.evidence || "(none)"}${RESET}`);
  }
}
