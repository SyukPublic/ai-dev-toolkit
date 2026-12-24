/**
 * `classifyFlip` decides what `eval:compare` calls a regression, and it is the whole point of pointing
 * that tool at records.jsonl rather than history.jsonl. It gets a unit test because the first version
 * was WRONG in a way that only showed up against the real ledger: a case whose lifetime at a model is
 * 0/5 flipped pass→fail and was announced as a regression, when failing is what it always does there.
 */

import { describe, expect, it } from "vitest";
import { classifyFlip, crossKey, lifetime, loadRuns } from "./compare.js";
import { UNRECORDED, evidenceKey, skillEnvironment, withEvidence, type EvalRecord } from "./records/stats.js";

const lt = (passed: number, total: number) => ({ passed, total, rate: total ? passed / total : 0 });

describe("classifyFlip", () => {
  it("calls it a regression when a normally-passing case fails in the later run", () => {
    expect(classifyFlip(false, lt(11, 12))).toBe("regressed");
  });

  it("calls it an improvement when a normally-failing case passes in the later run", () => {
    expect(classifyFlip(true, lt(0, 12))).toBe("improved");
  });

  it("does NOT call it an improvement when a normally-passing case passes — the other run was the outlier", () => {
    expect(classifyFlip(true, lt(11, 12))).toBe("variance");
  });

  it("does NOT call it a regression when a normally-failing case fails — that is its norm", () => {
    // The exact bug found against the ledger: mermaid-diagram activation, lifetime 0/5 at haiku.
    expect(classifyFlip(false, lt(0, 5))).toBe("variance");
  });

  it("treats a mid-range case as variance in both directions — these flip on their own", () => {
    // Real rates from the activation tier on haiku: security 12/37, run-plan 5/27, typescript 3/13.
    expect(classifyFlip(true, lt(12, 37))).toBe("variance");
    expect(classifyFlip(false, lt(12, 37))).toBe("variance");
  });

  it("refuses to judge on thin history — 3/3 is not 100%", () => {
    expect(classifyFlip(false, lt(3, 3))).toBe("variance");
    expect(classifyFlip(true, lt(0, 2))).toBe("variance");
  });

  it("has no history at all to judge from", () => {
    expect(classifyFlip(false, lt(0, 0))).toBe("variance");
  });

  it("never calls a session that failed to RUN a regression, however stable the case is", () => {
    // The measured case: API Error 529 cost a whole run of five, and its rows carry outputTokens 0
    // with an empty practices array — which otherwise reads as a rock-solid case regressing.
    expect(classifyFlip(false, lt(20, 20), true)).toBe("variance");
    expect(classifyFlip(false, lt(11, 12), true)).toBe("variance");
  });

  it("still reports the regression when the session ran fine and simply answered badly", () => {
    expect(classifyFlip(false, lt(20, 20), false)).toBe("regressed");
  });
});

describe("crossKey", () => {
  // The two ledgers build nodeids differently, and the first full run after the cross-check landed
  // reported 181 phantom "died before scoring" rows because of it. These are the two real shapes.
  const HISTORY = "plugins/sdd-engineering/workflow/review-workflow.eval.ts > API-route task reads api-guidelines";
  const RECORDS =
    "E:/Sources/x/evals/plugins/sdd-engineering/workflow/review-workflow.eval.ts > workflow:review > API-route task reads api-guidelines";

  it("matches a history row to its records row despite path and describe differences", () => {
    expect(crossKey(HISTORY)).toBe(crossKey(RECORDS));
  });

  it("keys on the file basename, so an absolute and a relative path agree", () => {
    expect(crossKey(RECORDS)).toBe("review-workflow.eval.ts|API-route task reads api-guidelines");
  });

  it("handles Windows separators, which is how records paths arrive on this machine", () => {
    expect(crossKey("E:\\x\\evals\\plugins\\a\\b.eval.ts > tier > case name")).toBe("b.eval.ts|case name");
  });

  it("does not confuse two different cases in the same file", () => {
    const a = "x/b.eval.ts > tier > first case";
    const b = "x/b.eval.ts > tier > second case";
    expect(crossKey(a)).not.toBe(crossKey(b));
  });

  it("survives a nodeid with no describe level at all", () => {
    expect(crossKey("x/b.eval.ts > only case")).toBe("b.eval.ts|only case");
  });
});

describe("lifetime", () => {
  it("pools one model in one skill environment", () => {
    const row = (over: Partial<EvalRecord>) => ({ nodeid: "a", model: "m", outcome: true, ...over }) as EvalRecord;
    const now = { skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "1" } as const;
    const rows = [row({}), row({ outcome: false }), row(now), row({ ...now, model: "other" })];
    expect(lifetime(rows, "a", "m", "plugins/complete#1")).toEqual(lt(1, 1));
  });

  it("gives no norm to a run nobody can vouch for, and the skill tier keeps the one it has", () => {
    const row = (nodeid: string, outcome: boolean) => ({ run_id: "r", nodeid, label: "l", model: "m", outcome }) as EvalRecord;
    const [agent, content] = ["f > agent:x > c", "f > skill:x > c"].map((id) => [row(id, true), row(id, false)]);
    expect(skillEnvironment(agent[0])).toBe(UNRECORDED);
    expect(lifetime(agent, agent[0].nodeid, "m", UNRECORDED)).toEqual(lt(0, 0));
    expect(lifetime(content, content[0].nodeid, "m", skillEnvironment(content[0]))).toEqual(lt(1, 2));
  });

  it("takes an old row whose list was found, but not confirmed, for no norm either", () => {
    const old = { run_id: "r", nodeid: "f > workflow:x > c", label: "c", model: "m", outcome: true } as EvalRecord;
    const laid = (visibility: "unknown" | "partial") =>
      withEvidence(old, { [evidenceKey(old)]: { session: "s", id: "aaa", facts: { visibility, described: ["a"], gaps: [] } } });
    expect(lifetime([laid("unknown")], old.nodeid, "m", skillEnvironment(laid("unknown")))).toEqual(lt(0, 0));
    expect(lifetime([laid("partial")], old.nodeid, "m", skillEnvironment(laid("partial")))).toEqual(lt(1, 1));
  });

  it("keeps the norm when a description changes, and takes none from an incomplete or unconfirmed list", () => {
    const row = (over: Partial<EvalRecord>) =>
      ({ nodeid: "a", model: "m", outcome: true, skill_source: "project", skill_listing_mode: "full", ...over }) as EvalRecord;
    const rows = [
      row({ skill_listing_visibility: "complete", skill_listing_id: "1" }),
      row({ skill_listing_visibility: "complete", skill_listing_id: "2", outcome: false }),
      row({ skill_listing_visibility: "partial", skill_listing_id: "3" }),
      row({ skill_listing_visibility: "partial", skill_listing_id: "4" }),
      row({ skill_listing_visibility: "unknown" }),
      row({ skill_listing_visibility: "unknown", skill_listing_mode: "unknown", skill_listing_id: "5" }),
    ];
    expect(lifetime(rows, "a", "m", "project/complete#2")).toEqual(lt(1, 2));
    expect(lifetime(rows, "a", "m", "project/full/partial#3")).toEqual(lt(1, 1));
    expect(lifetime(rows, "a", "m", "project/full/unknown")).toEqual(lt(0, 0));
  });
});

describe("loadRuns", () => {
  it("does not turn a row without a verdict into a failing case", () => {
    const row = (nodeid: string, over: Partial<EvalRecord>) =>
      ({ run_id: "r", git_sha: "s", dirty: false, config: "candidate", nodeid, label: nodeid, ...over }) as EvalRecord;
    const run = loadRuns([row("a", { outcome: true }), row("b", { outcome: false, judge_error: "no JSON" })]).get("r")!;
    expect([...run.outcomes]).toEqual([["a", true]]);
    expect(run.labels.has("b")).toBe(true);
  });
});
