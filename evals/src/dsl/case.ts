/**
 * Case types + the runners that turn a data array into vitest tests. This module owns the ONE
 * true measure → (log) → assert body, so case authors never rewrite it — which is exactly what
 * keeps the "assert before record" bug from recurring once record() lands (T2 slots into the
 * marked spot below, in this one file).
 */

import { test, expect } from "vitest";
import {
  DEFAULT_THRESHOLD,
  EVAL_ACTIVATION_MODEL,
  SPAWN_TOOLS,
  WORKFLOW_ALLOWED_TOOLS,
  retrievalToolOptions,
} from "../config.js";
import { skillTask, agentTask, workflowTask, type AgentOptions } from "../tasks.js";
import { runClaude, type Result } from "../runtime/run-claude.js";
import { isSkill, skillEngaged } from "../runtime/skill-trace.js";
import { patternMatch, type ExpectedPattern } from "../scoring/pattern-match.js";
import { llmJudge, type Verdict } from "../scoring/llm-judge.js";
import { logTrace, logVerdict, skillReport } from "../logging/log.js";
import { faultOf, faultOfTrace, ownRecords, record } from "../records/record.js";
import { tempFolder } from "../temp-root.js";

declare module "vitest" {
  interface TaskMeta {
    /** The test ends with record(). Reaches the history ledger (trend-reporter.ts). */
    leavesRecord?: boolean;
  }
}

/**
 * `test` for a case that ends with record(). It says so before anything can go wrong, so that a failure without a
 * record is known for what it is (records/unscored.ts), and the record is filed under this test
 * whenever it comes. A bespoke test that calls record() uses it too.
 */
export function recordedTest(name: string, body: () => Promise<void>): void {
  test(name, async ({ task }) => {
    task.meta.leavesRecord = true;
    await ownRecords(body);
  });
}

// --- Case shapes ------------------------------------------------------------

/** A judge-and-grounding case. Same shape for skills and agents; only the task differs. */
export interface QualityCase {
  name: string;
  kind?: "quality" | "grounding";
  prompt: string;
  /** Practices the judge scores (quality). Omit for a pure grounding case. */
  practices?: string[];
  /**
   * Substrings that must ALL appear before the judge runs (cheap-tier gate). A slot may be an
   * array of alternatives — any one of them satisfies that slot (see patternMatch).
   */
  grounding?: ExpectedPattern[];
  /** Judge score gate (default 0.6). */
  threshold?: number;
  maxTurns?: number;
  /**
   * Extra tools to hard-block for this case, on top of the tier's own guard (agentTask unions this
   * with MUTATING_TOOLS, so a case can only ADD restrictions).
   *
   * The reason it exists: an agent that declares `Agent` (`brainstormer`, `implementation-planner`,
   * `spec-creator`) really does spawn subagents in the agent tier — `agentTask` grants the declared
   * frontmatter tools minus the mutating ones, and the plugins are loaded with the other agents (under
   * EVAL_AGENT_RUN=subagent with all), so the spawn resolves. That costs nested sessions with `WebSearch` (a near-miss
   * researcher run once burned 199s) and, worse, muddies the row: a subagent's reads and preloaded skills land
   * in the PARENT trace. Blocking is what works — under bypassPermissions an allow-list is inert.
   */
  disallowedTools?: string[];
}
export type SkillCase = QualityCase;
export interface AgentCase extends QualityCase {
  /**
   * Absolute path of a host project to run in, instead of `workspace-template/` (see src/workspace.ts). Get it
   * from `fixturePath(import.meta.url)`. The other tiers refuse a case that has one.
   */
  hostProject?: string;
}

/** A trace-asserted workflow case — a discriminated union routed by `kind`. */
export type WorkflowCase =
  | { kind: "dispatch"; name: string; prompt: string; expectSubagent: string; maxTurns?: number }
  | {
      kind: "activation";
      name: string;
      prompt: string;
      skill: string;
      shouldActivate: boolean;
      maxTurns?: number;
      /**
       * Positive activation is model-dependent (the model may do the work inline instead of
       * invoking the Skill tool), so a POSITIVE (`shouldActivate: true`) case marked `indicative`
       * logs a miss instead of failing the suite — the outcome is still recorded for pass-rate
       * tracking (eval:repeat). Has NO effect on a negative case: a false activation stays a hard
       * failure regardless.
       */
      indicative?: boolean;
    }
  | {
      kind: "contrast";
      name: string;
      prompt: string;
      expectFileRead: string;
      tools?: string[];
      maxTurns?: number;
    }
  | {
      // A single-session composite: run ONE workflowTask and assert several trace facets at once.
      // Cheaper than separate dispatch/activation/contrast cases (one session, not N) at the cost
      // of coarser diagnostics and no control run — use contrast when you must isolate CLAUDE.md's
      // contribution. Every provided expectation must hold; omitted fields are not checked.
      kind: "trace";
      name: string;
      prompt: string;
      expectSubagents?: string[];
      expectSkills?: string[];
      expectFilesRead?: string[];
      maxTurns?: number;
    };

/** Did a skill engage? Either the Skill tool loaded it, or its SKILL.md was read. A refused call is neither. */
export const activated = (result: Result, skill: string): boolean => skillEngaged(result, skill);

/**
 * Whether a skill's whole description was in the session's list; undefined when that is not known. A complete list
 * is no yes by itself: a revision of the plugins without that skill has a complete list too.
 */
export function describedIn(result: Pick<Result, "skillListing">, skill: string): boolean | undefined {
  const listing = result.skillListing;
  if (!listing || listing.visibility === "unknown") return undefined;
  return listing.described.some((s) => isSkill(s, skill));
}

// --- Runners ----------------------------------------------------------------

type Task = (prompt: string, artifact: string, opts?: AgentOptions) => Promise<Result>;

function runQualityCases(artifact: string, cases: AgentCase[], task: Task): void {
  for (const c of cases) {
    recordedTest(c.name, async () => {
      const threshold = c.threshold ?? DEFAULT_THRESHOLD;
      const result = await task(c.prompt, artifact, {
        maxTurns: c.maxTurns,
        disallowedTools: c.disallowedTools,
        // For agentTask, which makes the working folder. The other tasks refuse it, whatever the types let through.
        hostProject: c.hostProject,
      });
      logTrace(c.name, result);
      // Nothing was measured, or the model refused: there is nothing to judge, and the record says which. recordedTest fails.
      if (faultOf(result) !== undefined) return record(c.name, { result, threshold });

      // measure → record → assert. Everything measurable runs in the try; record() fires in the
      // finally with whatever accumulated; the asserts happen strictly after. A failing config
      // (e.g. baseline: grounding gate fails, judge skipped) still leaves a record.
      let grounded: number | undefined;
      let verdict: Verdict | undefined;
      let judgeError: string | undefined;
      let judgeCalls: number | undefined;
      // Stated where the row could not be worked out from the rest of it. A session without a word of its own has not answered,
      // whatever its agents said: a practice of the form "does not …" would hold for it. And a met gate is all that a case
      // without practices asks for, also of an answer that was cut.
      let outcome: boolean | undefined = result.silent ? false : undefined;
      try {
        // Cheap deterministic tier first — the grounding gate. When it fails the judge is skipped.
        if (c.grounding?.length) grounded = patternMatch(result.text, c.grounding);
        if (grounded === 1 && !c.practices?.length) outcome ??= true;
        if (!result.silent && c.practices?.length && (grounded === undefined || grounded === 1)) {
          verdict = await llmJudge(result.text, c.practices).catch((e: unknown) => {
            judgeError = String(e instanceof Error ? e.message : e);
            judgeCalls = (e as { calls?: number }).calls;
            throw e;
          });
          judgeCalls = verdict.calls;
          logVerdict(c.name, verdict);
        }
      } finally {
        record(c.name, { result, verdict, grounded, threshold, outcome, judgeError, judgeCalls });
      }

      if (result.silent) throw new Error(`the session said nothing itself (${result.errorSubtype})`);
      if (grounded !== undefined) {
        expect(grounded, `missing concrete evidence; output:\n${result.text}`).toBe(1);
      }
      if (verdict) {
        expect(verdict.score, JSON.stringify(verdict.results)).toBeGreaterThanOrEqual(threshold);
      }
    });
  }
}

export const runSkillCases = (skill: string, cases: SkillCase[]) => runQualityCases(skill, cases, skillTask);
export const runAgentCases = (agent: string, cases: AgentCase[]) => runQualityCases(agent, cases, agentTask);

/**
 * The RETRIEVAL tier — the same judged case shape, run against the assembled on-disk harness
 * instead of an injected system prompt. The model must decide to consult the skill and Read the
 * supporting file itself, which is exactly the bet progressive disclosure makes in production and
 * the one thing `skillTask` structurally cannot measure: it pre-loads everything and grants no
 * tools, so the retrieval decision never happens.
 *
 * This exists because two of the twelve skills — `fastify-best-practices` (SKILL.md 75 lines, 24
 * links) and `next-best-practices` (153 lines, 19 `See [references/…] for:` blocks) — ship a
 * SKILL.md that is a pure INDEX. `fastify-plugin`, `fp(`, `TypeBox`, `response schema` and
 * `fast-json-stringify` occur ZERO times in fastify's body. Injecting SKILL.md alone would hand
 * the model a table of contents with no tools, so their content cases would measure nothing at
 * all. Here the guidance is reachable the way it is reachable in a real session.
 *
 * Notes for case authors:
 *   - A prompt must NOT forbid tool use. The content tier's "treat the code as already read, do
 *     not ask for tool access" preamble is exactly wrong here — keep the fixture inline (the
 *     workspace hosts no Fastify or Next app) but stay silent about tools.
 *   - Budget for it: the model spends turns on Skill + Read before answering, so `maxTurns: 4`
 *     (fine for a one-turn content case) starves it. Both skills sit in the activation tier's
 *     100%-engagement group, which is why they are the two this tier is viable for.
 *   - Spawn tools are blocked for the same reason activation blocks them: a subagent preloads
 *     paved-path skills of its own and its reads land in the PARENT trace, so the row would stop
 *     describing this session.
 *   - `skill_refs` on the record is meaningless for these rows — nothing is injected. It is still
 *     stamped from the env, and `eval:compare` does not look at it here (src/records/payload.ts).
 */
export const runSkillRetrievalCases = (skill: string, cases: SkillCase[]) =>
  runQualityCases(skill, cases, (prompt, _skill, opts) =>
    // The tool wiring lives in config.ts as `retrievalToolOptions` so it can be unit-tested; both of
    // its invariants fail silently, and one of them has already cost a measurement in this repo.
    // Spread AFTER opts: a case's maxTurns is honoured, its tool grant is not negotiable.
    workflowTask(prompt, { ...opts, ...retrievalToolOptions() }),
  );

export function runWorkflowCases(cases: WorkflowCase[]): void {
  for (const c of cases) {
    recordedTest(c.name, async () => {
      if (c.kind === "dispatch") {
        // Stop the moment the subagent is launched — no need to wait out its nested session.
        const expect1 = c.expectSubagent;
        const result = await workflowTask(c.prompt, {
          maxTurns: c.maxTurns,
          stopWhen: (p) => p.subagents.includes(expect1),
        });
        logTrace(c.name, result);
        try {
          expect(result.subagents, `subagents: ${result.subagents.join(", ")}`).toContain(c.expectSubagent);
        } finally {
          record(c.name, { result, outcome: result.subagents.includes(c.expectSubagent) });
        }
      } else if (c.kind === "activation") {
        // Stop the moment the skill engages — that IS the evidence, and stopping before the
        // skill's body runs also prevents a mutating skill (e.g. engineering-insights) from
        // reaching Write/Edit. A negative case never engages, so it runs to maxTurns as before.
        const skill = c.skill;
        const result = await workflowTask(c.prompt, {
          maxTurns: c.maxTurns,
          // Activation is a judgement task the cheap default cannot perform for broad subjects, and
          // this tier runs no judge, so a stronger model here costs no impartiality. See
          // EVAL_ACTIVATION_MODEL. The resolved value lands on every record, so mixed-model ledgers
          // stay separable.
          model: EVAL_ACTIVATION_MODEL,
          // No Task/Agent here: activation is measured on the session itself (a Skill call or a
          // SKILL.md read), so a spawned subagent proves nothing and only burns wall-clock — a
          // near-miss negative once spent 199s inside a researcher subagent with WebSearch.
          //
          // It must be BLOCKED, not merely un-allowed. bypassPermissions ignores an allow-list, so
          // the filter below was inert and subagents kept spawning: a dispatched agent preloads
          // paved-path skills in its own frontmatter, its reads land in the PARENT trace, and
          // skillEngaged then reported an activation the session never performed. Measured:
          // onion-architecture flipped from a true 0/14 to "1/2 engaged" purely because
          // architecture-reviewer preloads onion-architecture. A negative case can fail the same
          // way, for a reason that has nothing to do with the description under test.
          allowedTools: WORKFLOW_ALLOWED_TOOLS.filter((t) => !SPAWN_TOOLS.has(t)),
          disallowedTools: [...SPAWN_TOOLS],
          stopWhen: (p) => skillEngaged(p, skill),
        });
        // A negative case's stopWhen never fires (by design), so it legitimately runs to the
        // turn cap — an expected max-turns end is not an error; don't render it as one.
        const ranToExpectedCap = !c.shouldActivate && result.errorSubtype === "error_max_turns";
        logTrace(c.name, ranToExpectedCap ? { ...result, isError: false } : result);
        const didActivate = activated(result, c.skill);
        const answered = faultOfTrace(result) === undefined;
        try {
          // Without an answer a skill that was not used says nothing: neither that the model chose inline work, nor that a
          // negative case went well. recordedTest fails with the reason.
          if (!answered) return;
          // Indicative positive miss → warn, don't block (still recorded for pass-rate tracking).
          if (c.indicative && c.shouldActivate && !didActivate) {
            console.warn(
              `⚠ indicative: "${c.name}" did not activate ${c.skill} ` +
                `(model chose inline work) — not blocking | reads: ${result.filesRead.join(", ")}`,
            );
          } else {
            expect(
              didActivate,
              `${skillReport(result)} | reads: ${result.filesRead.join(", ")}`,
            ).toBe(c.shouldActivate);
          }
        } finally {
          // Explicit outcome: the assertion's truth, not !isError — a passing negative case ends
          // at the turn cap (isError=true), and an indicative positive miss can end cleanly.
          //
          // The `extra` fields are what make an activation case identifiable downstream. Without
          // them a record's `outcome: false` is indistinguishable from any other failing case, so
          // neither the run summary nor eval:repeat's floor can single out "this skill never
          // engaged once in N tries" — the one activation result that is never noise.
          record(c.name, {
            result,
            outcome: didActivate === c.shouldActivate,
            extra: {
              case_kind: "activation",
              skill: c.skill,
              should_activate: c.shouldActivate,
              indicative: Boolean(c.indicative),
              // What was seen before the model refused stays seen. That a skill was NOT used is known only of a session that
              // answered or did something else.
              activated: result.measurementError === undefined && (answered || didActivate) ? didActivate : undefined,
              // Was the description under test in front of the model? Without it the row tests the name.
              skill_described: describedIn(result, c.skill),
            },
          });
        }
      } else if (c.kind === "trace") {
        // One session, many asserts — every provided expectation is checked against the same trace.
        // Stop as soon as ALL expectations are satisfied (e.g. doc read + subagent launched), so a
        // dispatch-bearing trace doesn't pay for the nested subagent's full run.
        const subs = c.expectSubagents ?? [];
        const skls = c.expectSkills ?? [];
        const files = c.expectFilesRead ?? [];
        const result = await workflowTask(c.prompt, {
          maxTurns: c.maxTurns,
          stopWhen: (p) =>
            subs.every((s) => p.subagents.includes(s)) &&
            skls.every((s) => skillEngaged(p, s)) &&
            files.every((f) => p.filesRead.some((r) => r.includes(f))),
        });
        logTrace(c.name, result);
        try {
          for (const sub of c.expectSubagents ?? []) {
            expect(result.subagents, `subagents: ${result.subagents.join(", ")}`).toContain(sub);
          }
          for (const skill of c.expectSkills ?? []) {
            expect(
              activated(result, skill),
              `skill ${skill} not engaged | ${skillReport(result)} | reads: ${result.filesRead.join(", ")}`,
            ).toBe(true);
          }
          for (const file of c.expectFilesRead ?? []) {
            expect(
              result.filesRead.some((f) => f.includes(file)),
              `${file} not read | reads: ${result.filesRead.join(", ")}`,
            ).toBe(true);
          }
          expect(result.isError).toBe(false);
        } finally {
          record(c.name, {
            result,
            outcome:
              !result.isError &&
              subs.every((s) => result.subagents.includes(s)) &&
              skls.every((s) => activated(result, s)) &&
              files.every((f) => result.filesRead.some((r) => r.includes(f))),
          });
        }
      } else {
        // contrast: treatment (real harness) vs control (empty tmpdir, no on-disk config).
        const tools = c.tools ?? ["Read", "Grep", "Glob"];
        const treatment = await workflowTask(c.prompt, { allowedTools: tools, maxTurns: c.maxTurns });
        const emptyCwd = tempFolder("eval-control-");
        const control = await runClaude(c.prompt, {
          allowedTools: tools,
          maxTurns: c.maxTurns,
          cwd: emptyCwd,
          settingSources: [],
        });
        logTrace(`${c.name} [treatment]`, treatment);
        logTrace(`${c.name} [control]`, control);
        try {
          const treatmentRead = treatment.filesRead.some((f) => f.includes(c.expectFileRead));
          const controlRead = control.filesRead.some((f) => f.includes(c.expectFileRead));
          expect(treatmentRead, `treatment reads: ${treatment.filesRead.join(", ")}`).toBe(true);
          expect(controlRead, `control reads: ${control.filesRead.join(", ")}`).toBe(false);
        } finally {
          const treatmentRead = treatment.filesRead.some((f) => f.includes(c.expectFileRead));
          const controlRead = control.filesRead.some((f) => f.includes(c.expectFileRead));
          record(`${c.name} [treatment]`, { result: treatment, outcome: treatmentRead });
          record(`${c.name} [control]`, { result: control, outcome: !controlRead });
        }
      }
    });
  }
}
