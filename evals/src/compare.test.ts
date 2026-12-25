/**
 * `classifyFlip` decides what `eval:compare` calls a regression, and it is the whole point of pointing
 * that tool at records.jsonl rather than history.jsonl. It gets a unit test because the first version
 * was WRONG in a way that only showed up against the real ledger: a case whose lifetime at a model is
 * 0/5 flipped pass→fail and was announced as a regression, when failing is what it always does there.
 */

import { describe, expect, it } from "vitest";
import { classifyFlip, lifetime, loadRuns, reportUnscored } from "./compare.js";
import { UNRECORDED, evidenceKey, skillEnvironment, withEvidence, type EvalRecord } from "./records/stats.js";

const lt = (passed: number, total: number) => ({ passed, total, rate: total ? passed / total : 0 });
/** One test of the skill tier, as two shells write it. */
const [UPPER, LOWER] = ["E", "e"].map((drive) => `${drive}:/repo/evals/plugins/p/x.eval.ts > skill:x > c`);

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

describe("lifetime", () => {
  it("pools one model in one skill environment", () => {
    const row = (over: Partial<EvalRecord>) => ({ nodeid: "a", model: "m", outcome: true, ...over }) as EvalRecord;
    const now = { skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "1" } as const;
    const rows = [row({}), row({ outcome: false }), row(now), row({ ...now, model: "other" })];
    expect(lifetime(rows, rows[2])).toEqual(lt(1, 1));
  });

  it("asks the row, so a result with the artifact and one without it have norms of their own", () => {
    const row = (config: string, outcome: boolean) => ({ run_id: "r", nodeid: "f > skill:x > c", label: "c", model: "m", config, outcome }) as EvalRecord;
    const rows = [...Array.from({ length: 9 }, () => row("candidate", true)), row("candidate", false), row("baseline", false), row("baseline", false), row("baseline", true)];
    for (const order of [rows, [...rows].reverse()]) {
      expect(lifetime(order, rows[0])).toEqual(lt(9, 10));
      expect(lifetime(order, rows[10])).toEqual(lt(1, 3));
    }
  });

  // Each row is asked in turn, so every pair of values is seen from both sides.
  const row = (over: Partial<EvalRecord>) =>
    ({ run_id: "r", nodeid: "f > skill:x > c", label: "c", model: "m", config: "candidate", outcome: true, ...over }) as EvalRecord;
  it.each([
    ["model", "m", "n"],
    ["config", "candidate", "baseline"],
    ["effort", "high", "medium"],
  ] as const)("pools rows with the same %s, and those that name none only with each other", (field, one, other) => {
    const rows = [one, one, other, other, undefined, undefined].map((v, i) => row({ [field]: v, outcome: i % 2 === 0 || v === other }));
    for (const order of [rows, [...rows].reverse()]) {
      expect(rows.map((r) => lifetime(order, r))).toEqual([lt(1, 2), lt(1, 2), lt(2, 2), lt(2, 2), lt(1, 2), lt(1, 2)]);
    }
  });

  it("keeps apart the runs of a real agent that asked for one effort and got two", () => {
    const agent = (effort_used: string, over: Partial<EvalRecord> = {}) =>
      row({ nodeid: "f > agent:x > c", effort: "xhigh", effort_used, model_used: "m", cli_version: "1", agent_run: "subagent", session_id: "s", ...over });
    const rows = [agent("xhigh"), agent("xhigh", { outcome: false }), agent("high"), agent("high", { cli_version: "2" })];
    expect(rows.map((r) => lifetime(rows, r))).toEqual([lt(1, 2), lt(1, 2), lt(1, 1), lt(1, 1)]);
  });

  it("gives no norm to a run nobody can vouch for, and the skill tier keeps the one it has", () => {
    const row = (nodeid: string, outcome: boolean) => ({ run_id: "r", nodeid, label: "l", model: "m", outcome }) as EvalRecord;
    const [agent, content] = ["f > agent:x > c", "f > skill:x > c"].map((id) => [row(id, true), row(id, false)]);
    expect(skillEnvironment(agent[0])).toBe(UNRECORDED);
    expect(lifetime(agent, agent[0])).toEqual(lt(0, 0));
    expect(lifetime(content, content[0])).toEqual(lt(1, 2));
  });

  it("takes an old row whose list was found, but not confirmed, for no norm either", () => {
    const old = { run_id: "r", nodeid: "f > workflow:x > c", label: "c", model: "m", outcome: true } as EvalRecord;
    const laid = (visibility: "unknown" | "partial") =>
      withEvidence(old, { [evidenceKey(old)]: { session: "s", id: "aaa", facts: { visibility, described: ["a"], gaps: [] } } });
    expect(lifetime([laid("unknown")], laid("unknown"))).toEqual(lt(0, 0));
    expect(lifetime([laid("partial")], laid("partial"))).toEqual(lt(1, 1));
  });

  it("is that of the test, whichever drive letter a row has, but still of one model and one environment", () => {
    const row = (over: Partial<EvalRecord>) => ({ run_id: "r", nodeid: LOWER, label: "c", model: "m", outcome: true, ...over }) as EvalRecord;
    const listed = { skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "1" } as const;
    const rows = [row({}), row({ nodeid: UPPER, outcome: false }), row({ nodeid: UPPER }), row({ model: "other" }), row(listed), row({ judge_error: "no JSON" })];
    for (const order of [rows, [...rows].reverse()]) {
      expect(lifetime(order, rows[0])).toEqual(lt(2, 3));
      expect(lifetime(order, rows[1])).toEqual(lt(2, 3));
      expect(lifetime(order, rows[3])).toEqual(lt(1, 1));
      expect(lifetime(order, rows[4])).toEqual(lt(1, 1));
    }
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
    expect(lifetime(rows, rows[1])).toEqual(lt(1, 2));
    expect(lifetime(rows, rows[2])).toEqual(lt(1, 1));
    expect(lifetime(rows, rows[4])).toEqual(lt(0, 0));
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

  const row = (over: Partial<EvalRecord>) =>
    ({ run_id: "r", git_sha: "s", nodeid: "a", label: "a", outcome: true, ...over }) as EvalRecord;

  it("takes no row for the result of a case that has several, whatever their order", () => {
    const rows = [row({ outcome: false }), row({}), row({ judge_error: "no JSON" })];
    for (const order of [rows, [...rows].reverse()]) {
      const run = loadRuns([...order, row({ nodeid: "b" })]).get("r")!;
      expect([...run.outcomes]).toEqual([["b", true]]);
      expect([...run.environments.keys()]).toEqual(["b"]);
      expect(reportUnscored("r", run.rows, run.repeated, []).join("\n")).toMatch(/several records of one case in r: 1[^]*1\/2 passed, 1 not scored/);
    }
  });

  it("takes rows under two drive letters for one case with several records, and loses none", () => {
    const rows = [row({ nodeid: UPPER }), row({ nodeid: LOWER, outcome: false })];
    for (const order of [rows, [...rows].reverse()]) {
      const run = loadRuns(order).get("r")!;
      expect([run.outcomes.size, run.environments.size]).toEqual([0, 0]);
      expect(run.rows).toEqual(order); // with the nodeid each was written with
      expect([...run.repeated]).toEqual([[UPPER, order]]);
      expect(reportUnscored("r", run.rows, run.repeated, []).join("\n")).toMatch(/several records of one case in r: 1[^]*1\/2 passed/);
    }
  });

  it("knows no environment of a run that measured nothing, and warns of none", () => {
    const run = loadRuns([row({ outcome: false, agent_run: "subagent", measurement_error: "the time was up" }), row({ nodeid: "b" })]).get("r")!;
    expect([...run.environments.keys()]).toEqual(["b"]);
    expect([...run.outcomes.keys()]).toEqual(["b"]);
    expect(reportUnscored("r", run.rows, run.repeated, []).join("\n")).toMatch(/not scored in r: 1/);
  });

  it("keeps the two arms of a contrast case apart, which share a test name", () => {
    const arms = [row({ nodeid: UPPER, label: "c [treatment]" }), row({ nodeid: LOWER, label: "c [control]", outcome: false })];
    expect([...loadRuns(arms).get("r")!.outcomes]).toEqual([[`${UPPER} [treatment]`, true], [`${UPPER} [control]`, false]]);
    const run = loadRuns([row({ label: "a [treatment]" }), row({ label: "a [control]", outcome: false })]).get("r")!;
    expect([...run.outcomes]).toEqual([["a [treatment]", true], ["a [control]", false]]);
    expect(lifetime(run.rows, run.rows[1])).toEqual(lt(0, 0)); // nobody can vouch for the environment
    const content = [row({ nodeid: "f > skill:x > a", label: "a [treatment]" }), row({ nodeid: "f > skill:x > a", label: "a [control]", outcome: false })];
    expect(content.map((r) => lifetime(content, r))).toEqual([lt(1, 1), lt(0, 1)]);
    expect(run.repeated.size).toBe(0);
  });
});
