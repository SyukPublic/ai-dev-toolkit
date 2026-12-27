/**
 * `classifyFlip` decides what `eval:compare` calls a regression, and it is the whole point of pointing
 * that tool at records.jsonl rather than history.jsonl. It gets a unit test because the first version
 * was WRONG in a way that only showed up against the real ledger: a case whose lifetime at a model is
 * 0/5 flipped pass→fail and was announced as a regression, when failing is what it always does there.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EVALS_DIR } from "./artifacts/paths.js";
import { caseOf, classifyFlip, lifetime, loadRuns, modelMatch, reportConditions, reportUnscored } from "./compare.js";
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

  it("calls exactly those flips news where at most one row in ten ended as B did", () => {
    // Every state the command can reach with a norm: B is one of the k of n rows that ended its way. What is expected comes
    // from whole numbers and from no constant of the code.
    const wrong: string[] = [];
    for (let n = 1; n <= 200; n++) {
      for (let k = 1; k <= n; k++) {
        for (const [passedInB, passed, news] of [[false, n - k, "regressed"], [true, k, "improved"]] as const) {
          const [got, failedToRun] = [classifyFlip(passedInB, lt(passed, n)), classifyFlip(passedInB, lt(passed, n), true)];
          if (got !== (10 * k <= n ? news : "variance")) wrong.push(`${k} of ${n} as B, a ${passedInB ? "PASS" : "FAIL"}: ${got}`);
          if (failedToRun !== "variance") wrong.push(`${k} of ${n} as B, which failed to run: ${failedToRun}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  // By hand, on either side of both rates and of the least norm. A rate of 26/29 is printed as 90% and is below it.
  it.each([
    [8, 9, "variance", "variance"],
    [9, 10, "regressed", "improved"],
    [26, 29, "variance", "variance"],
    [27, 30, "regressed", "improved"],
  ] as const)("has its limits where they were worked out: %i of %i ended the other way", (others, n, fail, pass) => {
    expect(classifyFlip(false, lt(others, n))).toBe(fail);
    expect(classifyFlip(true, lt(n - others, n))).toBe(pass);
  });

  it("takes an empty norm, whose rate is stored as 0, for no news of either kind", () => {
    for (const passedInB of [true, false]) for (const failed of [true, false]) expect(classifyFlip(passedInB, lt(0, 0), failed)).toBe("variance");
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
    const row = (config: string, outcome: boolean) => ({ run_id: "r", skill_refs: false, nodeid: "f > skill:x > c", label: "c", model: "m", config, outcome }) as EvalRecord;
    const rows = [...Array.from({ length: 9 }, () => row("candidate", true)), row("candidate", false), row("baseline", false), row("baseline", false), row("baseline", true)];
    for (const order of [rows, [...rows].reverse()]) {
      expect(lifetime(order, rows[0])).toEqual(lt(9, 10));
      expect(lifetime(order, rows[10])).toEqual(lt(1, 3));
    }
  });

  // Each row is asked in turn, so every pair of values is seen from both sides.
  const row = (over: Partial<EvalRecord>) =>
    ({ run_id: "r", skill_refs: false, nodeid: "f > skill:x > c", label: "c", model: "m", config: "candidate", outcome: true, ...over }) as EvalRecord;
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
    const row = (nodeid: string, outcome: boolean) => ({ run_id: "r", skill_refs: false, nodeid, label: "l", model: "m", outcome }) as EvalRecord;
    const [agent, content] = ["f > agent:x > c", "f > skill:x > c"].map((id) => [row(id, true), row(id, false)]);
    expect(skillEnvironment(agent[0])).toBe(UNRECORDED);
    expect(lifetime(agent, agent[0])).toEqual(lt(0, 0));
    expect(lifetime(content, content[0])).toEqual(lt(1, 2));
  });

  it("gives the gate case of run-plan no norm from the days of its old condition", () => {
    const file = "plugins/sdd-engineering/skills/run-plan/run-plan.eval.ts";
    const [, name] = /recordedTest\("([^"]*hard gate[^"]*)"/.exec(readFileSync(join(EVALS_DIR, file), "utf8"))!; // `-t "hard gate"` picks it
    const row = (test: string, outcome: boolean) => ({ run_id: "r", nodeid: `${file} > workflow:run-plan trigger > ${test}`, label: "run-plan gate: no plan path stops", model: "m", outcome, ...{ skill_source: "project", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "1" } }) as EvalRecord;
    const [before, now] = [row("hard gate: no plan path → stops at the gate and asks, spawns nothing", true), row(name, false)];
    expect(caseOf(now)).not.toBe(caseOf(before));
    expect(lifetime([before, before, now], now)).toEqual(lt(0, 1));
    expect(lifetime([before, before, now], before)).toEqual(lt(2, 2));
  });

  it("takes an old row whose list was found, but not confirmed, for no norm either", () => {
    const old = { run_id: "r", nodeid: "f > workflow:x > c", label: "c", model: "m", outcome: true } as EvalRecord;
    const laid = (visibility: "unknown" | "partial") =>
      withEvidence(old, { [evidenceKey(old)]: { session: "s", id: "aaa", facts: { visibility, described: ["a"], gaps: [] } } });
    expect(lifetime([laid("unknown")], laid("unknown"))).toEqual(lt(0, 0));
    expect(lifetime([laid("partial")], laid("partial"))).toEqual(lt(1, 1));
  });

  it("is that of the test, whichever drive letter a row has, but still of one model and one environment", () => {
    const row = (over: Partial<EvalRecord>) => ({ run_id: "r", skill_refs: false, nodeid: LOWER, label: "c", model: "m", outcome: true, ...over }) as EvalRecord;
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

describe("lifetime in the skill tier", () => {
  const row = (over: Partial<EvalRecord>) =>
    ({ run_id: "r", nodeid: LOWER, label: "c", model: "m", config: "candidate", outcome: true, git_sha: "s", dirty: true, ...over }) as EvalRecord;
  const times = (n: number, over: Partial<EvalRecord>) => Array.from({ length: n }, () => row(over));
  const [REFS, ALONE] = [{ skill_refs: true, skill_ref_files: 3 }, { skill_refs: false, skill_ref_files: 3 }];
  const norms = (rows: EvalRecord[], ...of: EvalRecord[]) => {
    const got = of.map((r) => lifetime(rows, r));
    expect(of.map((r) => lifetime([...rows].reverse(), r))).toEqual(got);
    return got;
  };

  it("is of the payload of the row", () => {
    const rows = [...times(10, { ...REFS, outcome: false }), ...times(9, ALONE)];
    expect(norms(rows, rows[0], rows[10])).toEqual([lt(0, 10), lt(9, 9)]);
    // How many references there were says nothing more. That is the text of the skill, which is under test.
    expect(norms([...rows, row({ ...REFS, skill_ref_files: 4 })], rows[0])).toEqual([lt(1, 11)]);
  });

  it("takes an old row by its flag, and one that proves no payload into no norm but its own", () => {
    const rows = [row(REFS), row(ALONE), row({ skill_refs: true }), row({ skill_refs: false }), row({ outcome: false }), row({})];
    expect(norms(rows, ...rows)).toEqual([lt(2, 2), lt(2, 2), lt(2, 2), lt(2, 2), lt(0, 1), lt(1, 1)]);
    // The row is found among the others as the object it is. A copy is not one of them.
    expect(lifetime(rows, { ...rows[5] })).toEqual(lt(0, 0));
  });

  it("of a skill without references is of its flag, though both give one text, and never of two payloads", () => {
    // The skill got its references later. Its row from before fits either setting, and the rows since then do not mix.
    const since = [...times(5, { ...REFS, outcome: false }), ...times(9, ALONE)];
    const [on, off] = [true, false].map((skill_refs) => row({ skill_refs, skill_ref_files: 0 }));
    expect(norms([...since, on, off], on, off, since[0], since[5])).toEqual([lt(2, 7), lt(11, 11), lt(2, 7), lt(11, 11)]);
    expect(norms([...since, on], on)).toEqual([lt(1, 6)]);
    expect(norms([...since, off], off)).toEqual([lt(10, 10)]);
    // With no references at any time there is nothing to keep apart.
    expect(norms([on, off], on, off)).toEqual([lt(2, 2), lt(2, 2)]);
  });

  it("of a row that proves no payload holds the rows that fit either setting, and is a norm like any other", () => {
    const rows = [...times(10, { skill_refs: false, skill_ref_files: 0 }), row({ outcome: false }), row({})];
    expect(norms(rows, rows[10], rows[11])).toEqual([lt(10, 11), lt(11, 11)]);
    expect(classifyFlip(false, lifetime(rows, rows[10]))).toBe("regressed");
  });

  it("takes a value that is no value of the field for none", () => {
    const [flags, numbers] = [[null, "true", 1], [null, "0", -1, 0.5]] as unknown as [boolean[], number[]];
    // Each beside its equal, which is not known either, and beside one row of either payload.
    for (const over of [...flags.map((skill_refs) => ({ skill_refs })), ...flags.map((skill_refs) => ({ ...REFS, skill_refs }))]) {
      const rows = [row(over), row(over), row(REFS), row(ALONE)];
      expect(norms(rows, ...rows)).toEqual(times(4, {}).map(() => lt(1, 1)));
    }
    for (const skill_ref_files of numbers) {
      const rows = [row({ skill_refs: true, skill_ref_files }), row(REFS), row(ALONE)];
      expect(norms(rows, ...rows)).toEqual([lt(2, 2), lt(2, 2), lt(1, 1)]);
    }
  });

  it("does not ask for the payload of a baseline or of another tier", () => {
    const listed = { skill_source: "project", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "1" } as const;
    for (const over of [{ config: "baseline" }, { ...listed, nodeid: "f > retrieval:x > c" }] as Partial<EvalRecord>[]) {
      const rows = [row({ ...REFS, ...over, outcome: false }), row({ ...ALONE, ...over }), row(over)];
      expect(norms(rows, ...rows)).toEqual([lt(2, 3), lt(2, 3), lt(2, 3)]);
    }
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

describe("modelMatch", () => {
  const [haiku, sonnet] = ["claude-haiku-4-5", "claude-sonnet-5"];
  it.each<[string, Partial<EvalRecord>, Partial<EvalRecord>, "same" | "different" | "unknown"]>([
    ["one model asked for", { model: haiku }, { model: haiku }, "same"],
    ["two models asked for", { model: haiku }, { model: sonnet }, "different"],
    ["no model in either row", {}, {}, "unknown"],
    ["no model in one row", { model: haiku }, {}, "unknown"],
    ["one model asked for, another one answered", { model: haiku, model_used: sonnet }, { model: haiku }, "different"],
    ["two models asked for, one answered both", { model: haiku, model_used: sonnet }, { model: sonnet }, "same"],
    ["a model that answered where none is recorded as asked for", { model_used: haiku }, { model: haiku }, "same"],
    ["the date that the API adds", { model: haiku, model_used: `${haiku}-20251001` }, { model: haiku }, "same"],
    ["two dates of one model", { model: `${haiku}-20251001` }, { model: `${haiku}-20260101` }, "different"],
    ["an alias and a model", { model: "opus" }, { model: "claude-opus-5" }, "unknown"],
    ["an alias twice", { model: "opus" }, { model: "opus" }, "unknown"],
    ["an alias with a context size", { model: "sonnet[1m]" }, { model: sonnet }, "unknown"],
    ["an alias of which the answer is recorded", { model: "opus", model_used: "claude-opus-5" }, { model: "claude-opus-5" }, "same"],
    ["an alias in the place of the model that answered", { model: "claude-opus-5", model_used: "opus" }, { model: "claude-opus-5" }, "unknown"],
    ["evidence that names nobody", { model: haiku, model_used: "" }, { model: haiku }, "unknown"],
    ["blank evidence", { model: haiku, model_used: "  " }, { model: haiku }, "unknown"],
    ["blank evidence twice", { model: haiku, model_used: " " }, { model: haiku, model_used: "\t" }, "unknown"],
    ["evidence with a gap", { model_used: `${haiku}, ` }, { model: haiku }, "unknown"],
    ["an alias with a space after it", { model: "opus " }, { model: "claude-opus-5" }, "unknown"],
    ["an alias with a capital", { model: "Opus" }, { model: "claude-opus-5" }, "unknown"],
    ["spaces around a model", { model_used: ` ${haiku} ` }, { model: haiku }, "same"],
    ["one model that answered, named twice", { model_used: `${haiku},${haiku}` }, { model: haiku }, "same"],
    ["a full ID in other letters", { model: "Claude-Haiku-4-5" }, { model: haiku }, "different"],
    ["several without a space between them, and one of them", { model_used: `${haiku},${sonnet}` }, { model: haiku }, "unknown"],
    ["the same several without a space between them", { model_used: `${haiku},${sonnet}` }, { model_used: `${haiku},${sonnet}` }, "unknown"],
    ["several that answered one of the two", { model: haiku, model_used: `${haiku}, ${sonnet}` }, { model: haiku }, "unknown"],
    ["the same several that answered both", { model_used: `${haiku}, ${sonnet}` }, { model_used: `${sonnet}, ${haiku}` }, "unknown"],
    ["other several that answered each", { model_used: `${haiku}, ${sonnet}` }, { model_used: `${haiku}, claude-opus-5` }, "unknown"],
  ])("%s", (_, a, b, expected) => {
    const row = (over: Partial<EvalRecord>) => ({ nodeid: "x", ...over }) as EvalRecord;
    expect(modelMatch(row(a), row(b))).toBe(expected);
    expect(modelMatch(row(b), row(a))).toBe(expected);
  });
});

describe("reportConditions", () => {
  type Row = [name: string, model?: string, over?: Partial<EvalRecord>];
  const plain = (lines: string[]) => lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
  const report = (a: Row[], b: Row[], mix = (rows: EvalRecord[]) => rows) => {
    const rows = ([["A", a], ["B", b]] as const).flatMap(([run_id, list]) =>
      list.map(([label, model, over]) => ({ run_id, skill_refs: false, nodeid: `E:/repo/evals/p/x.eval.ts > skill:x > ${label}`, label, model, outcome: true, ...over }) as EvalRecord));
    const runs = loadRuns(mix(rows));
    const { compared, lines, marks } = reportConditions(runs.get("A")!, runs.get("B")!);
    return { compared, lines: plain(lines), marks: [...marks].map(([id, m]) => id.split(" > ").at(-1) + plain([m])[0]).sort() };
  };
  const nothing = (compared: number) => ({ compared, lines: [], marks: [] });
  const failed = { outcome: undefined, judge_error: "no reply" } as Partial<EvalRecord>;
  const MAY = "Model differences may affect these results; the effect of the evaluated change cannot be isolated.";
  const UNKNOWN = "warning: model identity could not be established for";

  it("says nothing when every shared case has one model, whatever the order and the other cases", () => {
    expect(report([["c", "m-1"], ["d", "z-1"]], [["d", "z-1"], ["c", "m-1"]])).toEqual(nothing(2));
    expect(report([["c", "m-1"], ["only in A", "z-1"]], [["c", "m-1"], ["only in B", "y-1"]])).toEqual(nothing(1));
    expect(report([["c", "m-1"], ["twice", "z-1"], ["twice", "y-1"]], [["c", "m-1"], ["twice", "m-1"]])).toEqual(nothing(1));
    expect(report([["c", "m-1"], ["judge", "z-1", failed]], [["c", "m-1"], ["judge", "m-1"]])).toEqual(nothing(1));
    expect(report([["c", "m-1"], ["measured", "z-1", { measurement_error: "timeout" }]], [["c", "m-1"], ["measured", "m-1"]])).toEqual(nothing(1));
  });

  it("finds the cases that changed places between the models of two runs", () => {
    expect(report([["c", "m-1"], ["d", "z-1"]], [["d", "m-1"], ["c", "z-1"]])).toEqual({
      compared: 2,
      lines: [`warning: different models for 2 of 2 shared case(s) (m-1 vs z-1: 1; z-1 vs m-1: 1). ${MAY}`],
      marks: ["c [different models: m-1 vs z-1]", "d [different models: z-1 vs m-1]"],
    });
  });

  it("names the cases concerned when the others are not", () => {
    expect(report([["c", "m-1"], ["d", "m-1"], ["e", "m-1"], ["only in A", "m-1"]], [["e", "z-1"], ["d", "m-1"], ["c", "z-1"]])).toEqual({
      compared: 3,
      lines: [`warning: different models for 2 of 3 shared case(s) (m-1 vs z-1). ${MAY}`, "   ~ x.eval.ts > c", "   ~ x.eval.ts > e"],
      marks: ["c [different models: m-1 vs z-1]", "e [different models: m-1 vs z-1]"],
    });
  });

  it("takes a model that is not known for neither the same nor another", () => {
    expect(report([["c"]], [["c"]]).lines).toEqual([`${UNKNOWN} 1 of 1 shared case(s) (not recorded vs not recorded). Model comparability is unconfirmed.`]);
    expect(report([["c"]], [["c", "m-1"]]).marks).toEqual(["c [model unconfirmed: not recorded vs m-1]"]);
    expect(report([["c", "m-1"]], [["c", "opus"]]).marks).toEqual(["c [model unconfirmed: m-1 vs alias opus]"]);
    expect(report([["c", "m-1", { model_used: "z-1, m-1" }]], [["c", "m-1"]]).marks).toEqual(["c [model unconfirmed: m-1 + z-1 vs m-1]"]);
  });

  it("counts and marks each state by itself where all three meet", () => {
    const a: Row[] = [["same 1", "m-1"], ["other 1", "m-1"], ["none"], ["same 2", "z-1"], ["other 2", "z-1"], ["alias", "opus"], ["same 3", "y-1"], ["several", "m-1", { model_used: "m-1, z-1" }], ["other 3", "m-1"]];
    const b: Row[] = [["several", "m-1"], ["other 3", "z-1"], ["alias", "z-1"], ["same 3", "y-1"], ["other 2", "m-1"], ["same 1", "m-1"], ["none"], ["other 1", "z-1"], ["same 2", "z-1"]];
    expect(report(a, b)).toEqual({
      compared: 9,
      lines: [
        `warning: different models for 3 of 9 shared case(s) (m-1 vs z-1: 2; z-1 vs m-1: 1). ${MAY}`,
        ...["other 1", "other 2", "other 3"].map((c) => `   ~ x.eval.ts > ${c}`),
        `${UNKNOWN} 3 of 9 shared case(s) (alias opus vs z-1: 1; m-1 + z-1 vs m-1: 1; not recorded vs not recorded: 1). Model comparability is unconfirmed.`,
        ...["alias", "none", "several"].map((c) => `   ~ x.eval.ts > ${c}`),
      ],
      marks: [
        "alias [model unconfirmed: alias opus vs z-1]",
        "none [model unconfirmed: not recorded vs not recorded]",
        "other 1 [different models: m-1 vs z-1]",
        "other 2 [different models: z-1 vs m-1]",
        "other 3 [different models: m-1 vs z-1]",
        "several [model unconfirmed: m-1 + z-1 vs m-1]",
      ],
    });
    // The number of one state does not move with that of another.
    const without = (state: string) => report(...([a, b].map((rows) => rows.filter(([label]) => !label.startsWith(state))) as [Row[], Row[]])).lines.join("\n");
    expect(without("other")).toMatch(/^warning: model identity could not be established for 3 of 6 /);
    expect(without("same")).toMatch(/different models for 3 of 6 [^]*could not be established for 3 of 6 /);
    expect(without("none")).toMatch(/different models for 3 of 8 [^]*could not be established for 2 of 8 /);
  });

  it("shows what a row says of its models, however it is written", () => {
    const mark = (over: Partial<EvalRecord>) => report([["c", "m-1", over]], [["c", "m-1"]]).marks;
    expect(mark({ model_used: "z-1,m-1" })).toEqual(["c [model unconfirmed: m-1 + z-1 vs m-1]"]);
    expect(mark({ model_used: " " })).toEqual(["c [model unconfirmed: not recorded vs m-1]"]);
    expect(mark({ model_used: "m-1," })).toEqual(["c [model unconfirmed: not recorded + m-1 vs m-1]"]);
    expect(mark({ model_used: "opus " })).toEqual(["c [model unconfirmed: alias opus vs m-1]"]);
  });

  it.each<[string, [id: string, label: string][], string[]]>([
    ["file and label, where that is enough", [["p/x.eval.ts > skill:p > c", "c"], ["p/x.eval.ts > skill:p > d", "d"], ["q/y.eval.ts > skill:q > c", "c"]], ["x.eval.ts > c", "x.eval.ts > d", "y.eval.ts > c"]],
    ["two suites of one file", [["p/x.eval.ts > skill:p > c", "c"], ["p/x.eval.ts > retrieval:p > c", "c"]], ["x.eval.ts > skill:p > c", "x.eval.ts > retrieval:p > c"]],
    ["two folders and two suites", [["p/x.eval.ts > skill:p > c", "c"], ["q/x.eval.ts > skill:q > c", "c"]], ["x.eval.ts > skill:p > c", "x.eval.ts > skill:q > c"]],
    ["two folders and one name of a suite", [["p/x.eval.ts > skill:x > c", "c"], ["q/x.eval.ts > skill:x > c", "c"]], ["p/x.eval.ts > skill:x > c", "q/x.eval.ts > skill:x > c"]],
    ["folders that differ further up", [["p/s/x/x.eval.ts > skill:x > c", "c"], ["q/s/x/x.eval.ts > skill:x > c", "c"]], ["p/s/x/x.eval.ts > skill:x > c", "q/s/x/x.eval.ts > skill:x > c"]],
    ["one path inside the other", [["x.eval.ts > skill:x > c", "c"], ["p/x.eval.ts > skill:x > c", "c"]], ["evals/x.eval.ts > skill:x > c", "p/x.eval.ts > skill:x > c"]],
    ["one label of two tests", [["p/x.eval.ts > skill:p > first", "c"], ["p/x.eval.ts > skill:p > second", "c"]], ["x.eval.ts > skill:p > first", "x.eval.ts > skill:p > second"]],
    ["the arms of two contrast cases", [["p/x.eval.ts > skill:p > c", "c [control]"], ["p/x.eval.ts > agent:p > c", "c [control]"], ["p/x.eval.ts > agent:p > c", "c [treatment]"]], ["x.eval.ts > skill:p > c [control]", "x.eval.ts > agent:p > c [control]", "x.eval.ts > c [treatment]"]],
    ["a longer name that is the short one of a third", [["p/x.eval.ts > skill:p > c", "c"], ["q/x.eval.ts > skill:q > c", "c"], ["r/x.eval.ts > skill:r > d", "skill:p > c"]], ["p/x.eval.ts > skill:p > c", "x.eval.ts > skill:q > c", "x.eval.ts > skill:r > d"]],
  ])("gives each shared case a name of its own: %s", (_, cases, expected) => {
    for (const [root, list] of [["E:/repo/evals/", cases], ["E:/repo/evals/", [...cases].reverse()], ["E:\\repo\\evals\\", cases]] as const) {
      const at = (id: string) => (root.includes("\\") ? id.replaceAll("/", "\\") : id);
      const rows = ["A", "B"].flatMap((run_id) => list.map(([id, label]) => ({ run_id, nodeid: root + at(id), label, model: "m-1", outcome: true }) as EvalRecord));
      const runs = loadRuns(rows);
      const { names } = reportConditions(runs.get("A")!, runs.get("B")!);
      expect(new Set(names.values()).size).toBe(cases.length);
      expect([...names.values()].sort()).toEqual(expected.map(at).sort());
    }
  });

  it("keeps the two arms of a contrast case apart", () => {
    const [m, z]: Row[][] = ["m-1", "z-1"].map((model) => [["c [treatment]", "m-1"], ["c [control]", model]]);
    const oneTest = (rows: EvalRecord[]) => rows.map((r) => ({ ...r, nodeid: r.nodeid.replace(/ \[\w+\]$/, "") }));
    expect(report(z, [...z].reverse(), oneTest)).toEqual(nothing(2));
    expect(report(z, m, oneTest).marks).toEqual(["c [control] [different models: z-1 vs m-1]"]);
  });

  describe("what the skill tier injected", () => {
    const [REFS, ALONE, NONE] = [{ skill_refs: true, skill_ref_files: 3 }, { skill_refs: false, skill_ref_files: 3 }, { skill_ref_files: 0 }];
    const c = (over: Partial<EvalRecord>, name = "c"): Row => [name, "m-1", over];

    it("says nothing where the flag was one, or made no difference, or was another only beside the shared results", () => {
      for (const [a, b] of [
        [REFS, { ...REFS, skill_ref_files: 1 }],
        [{ skill_refs: true }, REFS],
        [{ ...NONE, skill_refs: true }, NONE],
        [{ ...NONE, skill_refs: true }, ALONE],
        [REFS, NONE],
        ...[{ config: "baseline" }, { nodeid: "f > retrieval:x > c" }, { nodeid: "f > agent:x > c" }].map((o) => [{ ...REFS, ...o }, { ...ALONE, ...o }]),
      ]) {
        expect(report([c(a)], [c(b)])).toEqual(nothing(1));
        expect(report([c(b)], [c(a)])).toEqual(nothing(1));
      }
      expect(report([c(ALONE), c(REFS, "only in A")], [c(ALONE), c({ skill_refs: undefined }, "only in B")])).toEqual(nothing(1));
      expect(report([c(ALONE), c(REFS, "twice"), c(REFS, "twice"), c({ ...REFS, ...failed }, "judge")], [c(ALONE), c(ALONE, "twice"), c(ALONE, "judge")])).toEqual(nothing(1));
    });

    it("tells another payload from one that is not known, and says what each row proves", () => {
      const unknown = { skill_refs: undefined };
      const a = [c(REFS, "other"), c({ skill_refs: true }, "if any"), c(unknown, "none"), c(unknown, "one"), c(ALONE, "same")];
      const b = [c(ALONE, "other"), c({}, "if any"), c(unknown, "none"), c({}, "one"), c({}, "same")];
      expect(report(a, b)).toEqual({
        compared: 5,
        lines: [
          "warning: different skill payloads for 1 of 5 shared case(s) (with references vs SKILL.md alone). What was injected may affect these results; the effect of the evaluated change cannot be isolated.",
          "   ~ x.eval.ts > other",
          "warning: the skill payload could not be established for 3 of 5 shared case(s) (not recorded vs SKILL.md alone, references unknown: 1; not recorded vs not recorded: 1; with references, if any vs SKILL.md alone, references unknown: 1). Payload comparability is unconfirmed.",
          ...["if any", "none", "one"].map((name) => `   ~ x.eval.ts > ${name}`),
        ],
        marks: [
          "if any [payload unconfirmed: with references, if any vs SKILL.md alone, references unknown]",
          "none [payload unconfirmed: not recorded vs not recorded]",
          "one [payload unconfirmed: not recorded vs SKILL.md alone, references unknown]",
          "other [different payloads: with references vs SKILL.md alone]",
        ],
      });
      expect(report(b, a).marks[3]).toBe("other [different payloads: SKILL.md alone vs with references]");
    });

    it("does not take for known what is no value of the field", () => {
      const [text, none] = ["true", null] as unknown as boolean[];
      const said = (a: Partial<EvalRecord>, b: Partial<EvalRecord>) => report([c(a)], [c(b)]).marks;
      expect(said({ ...REFS, skill_refs: text }, REFS)).toEqual(["c [payload unconfirmed: not recorded vs with references]"]);
      expect(said({ skill_refs: none }, { skill_refs: none })).toEqual(["c [payload unconfirmed: not recorded vs not recorded]"]);
      expect(said({ skill_refs: true, skill_ref_files: -1 }, ALONE)).toEqual(["c [payload unconfirmed: with references, if any vs SKILL.md alone]"]);
      expect(said({ skill_refs: true, skill_ref_files: 0.5 }, ALONE)).toEqual(["c [payload unconfirmed: with references, if any vs SKILL.md alone]"]);
    });

    it("says both of a case that has another model and another payload", () => {
      const said = report([["c", "m-1", REFS]], [["c", "z-1", ALONE]]);
      expect(said.lines.map((l) => l.split(" for ")[0])).toEqual(["warning: different models", "warning: different skill payloads"]);
      expect(said.marks).toEqual(["c [different models: m-1 vs z-1] [different payloads: with references vs SKILL.md alone]"]);
    });
  });

  it("says when nothing is compared, and claims no difference then", () => {
    const none = { compared: 0, lines: ["note: no case has a result in both runs, so nothing is compared here."], marks: [] };
    expect(report([["c", "m-1"]], [["d", "z-1"]])).toEqual(none);
    expect(report([["c", "m-1", failed]], [["c", "z-1"]])).toEqual(none);
  });

  it("says the same whatever the order of the rows, and the reverse for the reverse", () => {
    const a: Row[] = [["c", "m-1"], ["d", "z-1"], ["e"], ["f", "y-1"], ["g", "m-1"]];
    const b: Row[] = [["c", "z-1"], ["d", "m-1"], ["e", "m-1"], ["f", "y-1"], ["g", "z-1"]];
    const said = report(a, b);
    expect(said.lines[0]).toContain("different models for 3 of 5 shared case(s) (m-1 vs z-1: 2; z-1 vs m-1: 1)");
    expect(report(a, b, (rows) => [...rows].reverse())).toEqual(said);
    expect(report(a, b, (rows) => rows.filter((_, i) => i % 2).concat(rows.filter((_, i) => i % 2 === 0)))).toEqual(said);
    expect(report(b, a).lines[0]).toContain("different models for 3 of 5 shared case(s) (m-1 vs z-1: 1; z-1 vs m-1: 2)");
  });
});
