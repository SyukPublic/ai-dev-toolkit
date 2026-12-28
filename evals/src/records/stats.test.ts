/**
 * The only non-model tests in the package — pure statistics math on fixed arrays.
 *   pnpm vitest run src/records/stats.test.ts
 */

import { describe, expect, test } from "vitest";
import {
  NO_SKILLS,
  UNRECORDED,
  activationFloorBreaches,
  activationSeries,
  aggregate,
  calcStats,
  comparable,
  computeFlags,
  engagedIn,
  engagementByOutcome,
  evidenceKey,
  isConfirmed,
  isUnscored,
  isWithoutSkills,
  ledgerRows,
  relation,
  skillEnvironment,
  skillsMatch,
  skillsPart,
  testId,
  withEvidence,
  writtenBy,
  type EvalRecord,
  type ListingEvidence,
} from "./stats.js";

const series = (passed: number, total: number) => ({ passed, total, rate: total ? passed / total : 0 });

/** A minimal record; only the fields under test are ever interesting. */
const rec = (over: Partial<EvalRecord>): EvalRecord => ({
  schema: 1,
  run_id: "r",
  git_sha: "abc1234",
  dirty: false,
  config: "candidate",
  model: "claude-haiku-4-5",
  nodeid: "f.eval.ts > d > a case",
  label: "a case",
  outcome: true,
  practices: [],
  num_turns: 1,
  metrics: { durationMs: 0, inputTokens: 0, outputTokens: 0, toolCallCount: 0 },
  trace: { tools: [], subagents: [], reads: [] },
  output_file: "outputs/r/a-case.md",
  ...over,
});

/** The three skill environments a row can come from; a row without them is an old one. */
const CONFIRMED = { skill_source: "project", skill_listing_mode: "full", skill_listing_visibility: "complete" } as const;
const NAMES_ONLY = { skill_source: "project", skill_listing_mode: "cli", skill_listing_visibility: "partial" } as const;
const OLD = {
  skill_source: undefined, skill_listing_mode: undefined, skill_listing_visibility: undefined, skill_listing_id: undefined,
};
/** In the skill tier no session has skills, so there is no list. */
const CONTENT = { nodeid: "f.eval.ts > skill:x > a case" };

/** An activation row: `activated` is the raw fact, `outcome` folds the polarity in. */
const act = (over: Partial<EvalRecord>): EvalRecord =>
  rec({ case_kind: "activation", skill: "s", should_activate: true, indicative: true, ...CONFIRMED, skill_listing_id: "aaa", ...over });

/** One test, as two shells write it. */
const [UPPER, LOWER] = ["E", "e"].map((drive) => `${drive}:/repo/evals/plugins/p/x.eval.ts > workflow:x > a case`);

describe("testId", () => {
  test("the drive letter of an absolute Windows path is written in upper case, with either separator", () => {
    expect(testId(LOWER)).toBe(UPPER);
    expect(testId("e:\\repo\\x.eval.ts > s > a")).toBe("E:\\repo\\x.eval.ts > s > a");
    // The first letter and no other: a name can look like a path.
    expect(testId("e:/e:/R/x.eval.ts > e:/a > e:\\b [e:/c]")).toBe("E:/e:/R/x.eval.ts > e:/a > e:\\b [e:/c]");
  });

  test("everything else stays word for word", () => {
    for (const nodeid of [
      UPPER, "E:\\repo\\x.eval.ts > s > a", "/repo/evals/x.eval.ts > s > a", "/e:/x.eval.ts > s > a", "plugins/p/x.eval.ts > e:/s > e:/a",
      "e:repo/x.eval.ts > s > a", "e: > e:/s", "//host/e:/x.eval.ts > s", "\\\\host\\e$\\x.eval.ts > s", "\\\\?\\e:\\x.eval.ts > s",
      "ae:/x.eval.ts > s", " e:/x.eval.ts > s", "é:/x.eval.ts > s", "? > e:/a", "",
    ]) expect(testId(nodeid)).toBe(nodeid);
  });

  test("two tests stay two, and done twice it is the same", () => {
    const tests = [
      "e:/r/p/x.eval.ts > s > a", "e:\\r\\p\\x.eval.ts > s > a", "d:/r/p/x.eval.ts > s > a", "e:/R/p/x.eval.ts > s > a", "e:/r/p/X.eval.ts > s > a",
      "e:/r//p/x.eval.ts > s > a", "e:/r/p/x.eval.ts > S > a", "e:/r/p/x.eval.ts > s > A", "e:/r/p/x.eval.ts > s > a (n=1)", "e:/r/p/x.eval.ts > s > a (N=1)",
      "e:/r/p/x.eval.ts > s > e:/a", "e:/r/p/x.eval.ts > s > E:/a", "e:r/p/x.eval.ts > s > a", "E:r/p/x.eval.ts > s > a",
    ];
    const ids = tests.map(testId);
    expect(new Set(ids).size).toBe(tests.length);
    expect(ids.map(testId)).toEqual(ids);
  });
});

describe("skill environments", () => {
  test("mode and visibility are told apart, and a missing field is unknown, not a guess by model", () => {
    expect(skillEnvironment(rec(CONFIRMED))).toBe("project/complete");
    expect(skillEnvironment(rec(NAMES_ONLY))).toBe("project/cli/partial");
    expect(skillEnvironment(rec({ ...CONFIRMED, skill_listing_visibility: "unknown" }))).toBe("project/full/unknown");
    expect(skillEnvironment(rec({ ...CONFIRMED, skill_source: "plugins" }))).toBe("plugins/complete");
    for (const model of ["claude-haiku-4-5", "claude-sonnet-5"]) {
      expect(skillEnvironment(rec({ model }))).toBe("unrecorded");
      expect(isConfirmed(skillEnvironment(rec({ model })))).toBe(false);
    }
  });

  test("a complete list is the same measurement whichever limit produced it", () => {
    expect(skillEnvironment(rec({ ...CONFIRMED, skill_listing_mode: "cli" }))).toBe("project/complete");
  });

  test("two partial lists are one environment only when the same descriptions are missing", () => {
    const partial = (gaps: string[], over: Partial<EvalRecord> = {}) =>
      rec({ ...NAMES_ONLY, plugins_digest: "1", skill_listing_gaps: gaps, ...over });
    expect(skillEnvironment(partial(["a", "b"]))).toBe(skillEnvironment(partial(["b", "a"])));
    expect(skillEnvironment(partial(["a"]))).not.toBe(skillEnvironment(partial(["security"])));
    const [agg] = Object.values(aggregate([partial(["a"]), partial(["security"], { outcome: false })]));
    expect(agg).toMatchObject({ leftOut: 1, pass: series(0, 1) });
  });

  test("the id of the list decides, and a change of the plugins that no list shows splits nothing", () => {
    const row = (id: string, digest: string) => rec({ ...CONFIRMED, skill_listing_id: id, plugins_digest: digest });
    expect(skillEnvironment(row("aaa", "1"))).toBe(skillEnvironment(row("aaa", "2")));
    expect(skillEnvironment(row("aaa", "1"))).not.toBe(skillEnvironment(row("bbb", "1")));
    // Without an id, only the same revision is known to have had the same list.
    const noId = (digest: string) => skillEnvironment(rec({ ...CONFIRMED, plugins_digest: digest }));
    expect(noId("1")).toBe(noId("1"));
    expect(noId("1")).not.toBe(noId("2"));
  });

  test("an activation case is split by whether the description under test was there", () => {
    const [there, absent] = [true, false].map((skill_described) => act({ skill_described }));
    expect(skillEnvironment(there)).not.toBe(skillEnvironment(absent));
    expect([there, absent].map((r) => isConfirmed(skillEnvironment(r)))).toEqual([true, false]);
    // In any other tier no single description is under test.
    expect(skillEnvironment(rec({ ...CONFIRMED, skill_described: false }))).toBe("project/complete");
  });

  test("what a difference between two environments can mean", () => {
    for (const e of [NO_SKILLS, "project/complete#a", "project/complete~a+target", "project/cli/partial#a", "project/cli/partial~a-target"]) {
      expect(relation(e, e), e).toBe("same");
    }
    expect(relation("project/complete#a", "project/complete#b")).toBe("other-list");
    expect(relation("project/complete#a+target", "project/complete#b+target")).toBe("other-list");
    for (const [a, b] of [
      ["project/complete#a", "plugins/complete#a"],
      ["project/complete#a", "project/cli/partial#b"],
      ["project/cli/partial#a", "project/cli/partial#b"],
      ["project/unknown/unknown#a", "project/unknown/unknown#b"],
      ["project/complete#a+target", "project/complete#b-target"],
      ["project/complete", "project/complete#a"],
      [UNRECORDED, "project/complete#a"],
      [NO_SKILLS, "project/complete#a"],
      [NO_SKILLS, UNRECORDED],
    ]) {
      expect(relation(a, b), `${a} vs ${b}`).toBe("different");
      expect(relation(b, a), `${b} vs ${a}`).toBe("different");
    }
  });

  test.each<[string, a: string, b: string, "same" | "different" | "unknown"]>([
    // what `relation` lets compare
    ["one list", "project/complete#a", "project/complete#a", "same"],
    ["two confirmed lists with two texts", "project/complete#a", "project/complete#b", "same"],
    ["two confirmed lists known by two revisions", "project/complete~a", "project/complete~b", "same"],
    ["one incomplete list", "project/cli/partial#a", "project/cli/partial#a", "same"],
    ["no skills on either side", NO_SKILLS, NO_SKILLS, "same"],
    // a part that both name
    ["two sources", "project/complete#a", "plugins/complete#a", "different"],
    ["complete and not", "project/complete#a", "project/cli/partial#a", "different"],
    ["two limits", "project/cli/partial#a", "project/full/partial#a", "different"],
    ["two incomplete lists", "project/cli/partial#a", "project/cli/partial#b", "different"],
    ["the description there and not", "project/complete#a+target", "project/complete#a-target", "different"],
    ["none by design against a list", NO_SKILLS, "project/complete#a", "different"],
    // nothing that both name differs
    ["an old row", UNRECORDED, "project/complete#a", "unknown"],
    ["an old row and none by design", UNRECORDED, NO_SKILLS, "unknown"],
    ["two old rows", UNRECORDED, UNRECORDED, "unknown"],
    ["a list that is not confirmed, twice", "project/full/unknown", "project/full/unknown", "unknown"],
    ["a complete list without any id", "project/complete", "project/complete#a", "unknown"],
    ["two incomplete lists known by two revisions", "project/cli/partial~a", "project/cli/partial~b", "unknown"],
    ["an incomplete list by its text and by its revision", "project/cli/partial#a", "project/cli/partial~b", "unknown"],
    ["a limit that is not known", "project/cli/partial#a", "project/unknown/partial#a", "unknown"],
    // the description under test on record once: complete is not confirmed where it is known to be missing
    ["seen, not on record", "project/complete#a+target", "project/complete#a", "unknown"],
    ["seen, not on record, two texts", "project/complete#a+target", "project/complete#b", "unknown"],
    ["missing, not on record", "project/complete#a-target", "project/complete#a", "unknown"],
    ["missing, not on record, two texts", "project/complete#a-target", "project/complete#b", "different"],
    ["missing, not on record, two revisions", "project/complete~a-target", "project/complete~b", "unknown"],
    ["incomplete, seen, not on record", "project/cli/partial#a+target", "project/cli/partial#a", "unknown"],
    ["incomplete, seen, not on record, two texts", "project/cli/partial#a+target", "project/cli/partial#b", "different"],
  ])("what is established of the skills of two sessions: %s", (_, a, b, state) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      expect(skillsMatch(x, y)).toBe(state);
      expect(relation(x, y) !== "different").toBe(state === "same"); // it says more of what does not compare, and nothing else
      expect(skillsMatch(`subagent 2.1.211 m-1 high | ${x}`, y)).toBe(state); // how the agent ran is not asked here
    }
  });

  test("a mode or visibility that is missing is one that is unknown", () => {
    const partial = (over: Partial<EvalRecord>) => skillEnvironment(rec({ ...CONFIRMED, skill_listing_id: "aaa", skill_listing_visibility: "partial", ...over }));
    expect(skillsMatch(partial({ skill_listing_mode: undefined }), partial({ skill_listing_mode: "unknown" as never }))).toBe("same");
    expect(skillsMatch(partial({ skill_listing_visibility: undefined }), partial({ skill_listing_visibility: "unknown" }))).toBe("unknown");
    expect(skillsPart(`subagent 2.1.211 m-1 high | ${NO_SKILLS}`)).toBe(NO_SKILLS);
  });

  test("what is not confirmed does not compare even with itself, whatever else is known of it", () => {
    const suffixes = ["", "#aaa", "#aaa+target", "#aaa-target", "~aaa", "+target", "-target"];
    for (const how of ["project/unknown/unknown", "project/full/unknown", "plugins/cli/unknown"]) {
      for (const e of suffixes.map((s) => how + s)) expect(relation(e, e), e).toBe("different");
    }
    // Neither does a list nobody can name, a row nobody can vouch for, or a value of another version.
    for (const e of ["project/complete", "project/complete+target", "project/cli/partial", UNRECORDED, "", "something else"]) {
      expect(relation(e, e), e).toBe("different");
    }
  });

  test("a row without skills by design is told from one that nobody can vouch for", () => {
    expect(skillEnvironment(rec(CONTENT))).toBe(NO_SKILLS);
    // A row that names its session is of a harness that would have named the source of its skills.
    expect(skillEnvironment(rec({ session_id: "x" }))).toBe(NO_SKILLS);
    for (const tier of ["agent:x", "retrieval:x", "workflow:x trigger", "workflow:skill:x"]) {
      expect(skillEnvironment(rec({ nodeid: `f.eval.ts > ${tier} > skill: a case` })), tier).toBe(UNRECORDED);
    }
    // What a row says about itself goes before its tier.
    expect(skillEnvironment(rec({ ...CONTENT, ...CONFIRMED, skill_listing_id: "a" }))).toBe("project/complete#a");
  });

  test("comparable keeps the confirmed rows and counts the others, whatever came last", () => {
    const rows = [rec({}), rec(CONFIRMED), rec(CONFIRMED), rec(NAMES_ONLY)];
    expect(comparable(rows)).toMatchObject({ environment: "project/complete", leftOut: 2 });
    expect(comparable([rec({}), rec(NAMES_ONLY)])).toMatchObject({ environment: "project/cli/partial", leftOut: 1 });
    expect(comparable([])).toEqual({ rows: [], environment: "unrecorded", leftOut: 0 });
  });

  test("a tier without skills has one environment, so its old and new rows still share a rate", () => {
    const [agg] = Object.values(aggregate([rec(CONTENT), rec({ ...CONTENT, plugins_digest: "x", session_id: "y" })]));
    expect(agg).toMatchObject({ environment: NO_SKILLS, leftOut: 0, pass: series(2, 2) });
  });

  test("an agent case never pools runs that had the skills with runs that had none", () => {
    const now = { ...CONFIRMED, skill_source: "plugins" as const };
    const [agg] = Object.values(aggregate([rec({ outcome: false }), rec({ outcome: false }), rec({ ...now, outcome: true })]));
    expect(agg).toMatchObject({ environment: "plugins/complete", leftOut: 2, pass: series(1, 1) });
  });

  test("loading, refusal and reading of a skill are counted apart from the outcome", () => {
    const row = (trace: Partial<EvalRecord["trace"]>, outcome: boolean) =>
      rec({ ...CONFIRMED, skill_source: "plugins", outcome, trace: { tools: [], subagents: [], reads: [], ...trace } });
    const [agg] = Object.values(
      aggregate([
        row({ skills_loaded: ["p:a"] }, false),
        row({ skills_attempted: ["a"], skills_failed: ["a"], skill_files_read: ["/ws/skills/a/SKILL.md", "/ws/skills/a/references/x.md"] }, true),
      ]),
    );
    expect(agg.skillUse).toEqual({ a: { loaded: 1, failed: 1, read: 1 } });
    expect(agg.pass).toEqual(series(1, 2));
  });

  const useOf = (...runs: { loaded?: string[]; failed?: string[]; read?: string[] }[]) => {
    const rows = runs.map(({ loaded, failed, read }) =>
      rec({ ...CONFIRMED, skill_source: "plugins", trace: { tools: [], subagents: [], reads: [], skills_loaded: loaded, skills_failed: failed, skill_files_read: read } }));
    const written = JSON.stringify(rows);
    const [agg] = Object.values(aggregate(rows));
    expect(JSON.stringify(rows)).toBe(written);
    return agg.skillUse;
  };

  test("a skill has one line, in whatever form it was called, and one count a run", () => {
    const forms = ["b", "/b", "p:b", "/p:b", "p:b "];
    expect(useOf(...forms.map((form) => ({ loaded: [form] })))).toEqual({ b: { loaded: 5, failed: 0, read: 0 } });
    expect(useOf(...forms.map((form) => ({ failed: [form] })))).toEqual({ b: { loaded: 0, failed: 5, read: 0 } });
    expect(useOf({ loaded: forms, failed: forms, read: ["/ws/skills/b/SKILL.md"] })).toEqual({ b: { loaded: 1, failed: 1, read: 1 } });
    expect(useOf({ loaded: ["p:a", "/b"] })).toEqual({ a: { loaded: 1, failed: 0, read: 0 }, b: { loaded: 1, failed: 0, read: 0 } }); // skillsAside()
  });

  test("skills of two plugins with one bare name are two skills, and a bare call does not say whose", () => {
    expect(useOf({ loaded: ["p:b", "/p:b"] }, { loaded: ["/q:b"] }, { failed: ["q:b "] }, { loaded: ["/b"], read: ["/ws/skills/b/SKILL.md"] })).toEqual({
      "p:b": { loaded: 1, failed: 0, read: 0 },
      "q:b": { loaded: 1, failed: 1, read: 0 },
      b: { loaded: 1, failed: 0, read: 1 },
    });
  });
});

describe("rows of a real agent", () => {
  const LIST = { skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "aaa" } as const;
  const REAL = { ...LIST, session_id: "x", agent_run: "subagent", cli_version: "2.1.211", model_used: "claude-opus-5-6", effort_used: "high" } as const;
  const real = (over: Partial<EvalRecord> = {}) => rec({ ...REAL, ...over });

  test("name the mode, the CLI, the model and the effort, and a confirmed list stays one", () => {
    const e = skillEnvironment(real());
    expect(e).toBe("subagent 2.1.211 claude-opus-5-6 high | plugins/complete#aaa");
    expect(isConfirmed(e)).toBe(true);
    expect(relation(e, e)).toBe("same");
    expect(relation(e, skillEnvironment(real({ skill_listing_id: "bbb" })))).toBe("other-list");
  });

  test.each<[string, Partial<EvalRecord>]>([
    ["the injected definition", { agent_run: undefined }],
    ["another model", { model_used: "claude-sonnet-5-6" }],
    ["another effort", { effort_used: "xhigh" }],
    ["another CLI", { cli_version: "2.1.358" }],
    ["an effort nobody confirmed", { effort_used: undefined }],
  ])("neither pool nor compare with %s", (_, over) => {
    expect(relation(skillEnvironment(real()), skillEnvironment(real(over)))).toBe("different");
    const [agg] = Object.values(aggregate([real(), real(over)]));
    expect(agg).toMatchObject({ leftOut: 1, pass: series(1, 1) });
  });

  test("an agent without the Skill tool has no list by design, and is a real agent all the same", () => {
    const e = skillEnvironment(real({ skill_source: undefined, skill_listing_id: undefined }));
    expect(e).toBe("subagent 2.1.211 claude-opus-5-6 high | no-skills");
    expect([isWithoutSkills(e), isWithoutSkills(NO_SKILLS), isWithoutSkills(skillEnvironment(real()))]).toEqual([true, true, false]);
    expect(relation(e, e)).toBe("same");
    expect(relation(e, NO_SKILLS)).toBe("different");
  });

  test("a run that measured nothing is in no rate, no metric and no count of skills", () => {
    const lost = rec({ outcome: false, agent_run: "subagent", measurement_error: "the time was up", trace: false, metrics: { durationMs: 999, inputTokens: 0, outputTokens: 0, toolCallCount: 0 } });
    expect(isUnscored(lost)).toBe(true);
    const [agg] = Object.values(aggregate([real(), lost, lost]));
    expect(agg).toMatchObject({ pass: series(1, 1), unscored: 2, leftOut: 0, environment: skillEnvironment(real()), skillUse: {} });
    expect(agg.metrics.durationMs).toMatchObject({ n: 1, max: 0 });
  });

  test("a case none of whose runs measured anything has no verdict, no environment and no metrics, in any order", () => {
    const metrics = { durationMs: 999, inputTokens: 9, outputTokens: 9, toolCallCount: 9 };
    const lost = (over: Partial<EvalRecord>) => real({ outcome: false, measurement_error: "the time was up", trace: false, metrics, ...over });
    const [here, there] = [lost({}), lost({ cli_version: "9.9.9", model_used: undefined, effort_used: undefined, skill_listing_id: undefined })];
    expect(skillEnvironment(here)).not.toBe(skillEnvironment(there));
    expect(isConfirmed(skillEnvironment(here))).toBe(true); // it would pass for a confirmed one
    const nothing = { mean: 0, stddev: 0, min: 0, max: 0, n: 0 };
    for (const rows of [[here, there], [there, here], [here]]) {
      const [agg] = Object.values(aggregate(rows));
      expect(agg).toEqual({
        nodeid: here.nodeid,
        label: here.label,
        pass: series(0, 0),
        unscored: rows.length,
        leftOut: 0,
        environment: UNRECORDED,
        skillUse: {},
        practices: {},
        metrics: { durationMs: nothing, inputTokens: nothing, outputTokens: nothing, numTurns: nothing, toolCallCount: nothing },
      });
    }
  });

  test("the order of the rows does not matter when some of them measured nothing", () => {
    const lost = real({ outcome: false, cli_version: "9.9.9", measurement_error: "the time was up", trace: false });
    const unjudged = real({ outcome: false, judge_error: "no JSON" });
    const rows = [real(), lost, unjudged];
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const [agg] = Object.values(aggregate([rows[a], rows[b], rows[c]]));
      // A run whose judge failed did take place: it is in the metrics and in no rate.
      expect(agg).toMatchObject({ pass: series(1, 1), unscored: 2, leftOut: 0, environment: skillEnvironment(real()), metrics: { numTurns: { n: 2 } } });
    }
  });
});

describe("evidence for old rows", () => {
  const old = act({ ...OLD, run_id: "r1" });
  const found = (visibility: "complete" | "partial" | "unknown", described: string[], gaps: string[] = []) => ({
    session: "x",
    id: "aaa",
    facts: { visibility, described, gaps },
  });
  const evidence: Record<string, ListingEvidence> = { [evidenceKey(old)]: found("partial", [], ["s"]) };

  test("is laid over the row it belongs to, and the mode stays unknown", () => {
    expect(withEvidence(old, evidence)).toMatchObject({
      skill_source: "project",
      skill_listing_mode: "unknown",
      skill_listing_visibility: "partial",
      skill_listing_gaps: ["s"],
      skill_listing_id: "aaa",
      skill_described: false,
    });
    expect(withEvidence(act({ ...OLD, run_id: "r2" }), evidence).skill_source).toBeUndefined();
  });

  test("a list that may lack skills of its day is not pooled with a confirmed one, nor heard by its floor", () => {
    const row = act({ ...OLD, run_id: "r1", skill: "security", activated: false, outcome: false });
    const laid = withEvidence(row, { [evidenceKey(row)]: found("unknown", ["a"]) });
    expect(skillEnvironment(laid)).toBe("project/unknown/unknown#aaa-target");
    const now = act({ skill: "security", skill_listing_id: "bbb", skill_described: true, activated: false, outcome: false });
    expect(comparable([laid, now])).toMatchObject({ leftOut: 1, rows: [now] });
    expect(activationFloorBreaches([now], [laid, laid, laid, laid, now], 5)).toEqual([]);
    expect(activationFloorBreaches([now], [now, now, now, now, now], 5)).toHaveLength(1);
  });

  test("a transcript names the list, which does not make an unknown one comparable", () => {
    for (const described of [["s"], ["a"]]) {
      const environment = skillEnvironment(withEvidence(old, { [evidenceKey(old)]: found("unknown", described) }));
      expect(environment).toMatch(/^project\/unknown\/unknown#aaa[+-]target$/);
      expect(relation(environment, environment)).toBe("different");
    }
    const partial = skillEnvironment(withEvidence(old, evidence));
    expect(relation(partial, partial)).toBe("same");
    // No transcript at all.
    expect(relation(skillEnvironment(old), skillEnvironment(old))).toBe("different");
  });

  test("word for word a confirmed list, an old row joins the rows of that list", () => {
    const laid = withEvidence(old, { [evidenceKey(old)]: found("complete", ["s"]) });
    expect(skillEnvironment(laid)).toBe(skillEnvironment(act({ skill_listing_id: "aaa", skill_described: true })));
  });

  test("a row with a check of its own only learns the id it was recorded without", () => {
    const own = act({ session_id: "x", skill_described: true, skill_listing_id: undefined });
    const byId = { [evidenceKey(own)]: { session: "x", id: "aaa" } };
    expect(withEvidence(own, byId)).toEqual({ ...own, skill_listing_id: "aaa" });
    const complete = { ...own, skill_listing_id: "bbb" };
    expect(withEvidence(complete, byId)).toBe(complete);
  });

  test("is found under the nodeid as it was written, and is of that row alone", () => {
    const [upper, lower] = [UPPER, LOWER].map((nodeid) => act({ ...OLD, run_id: "r1", nodeid }));
    const ofLower = { [["r1", LOWER, "a case"].join("|")]: found("partial", [], ["s"]) };
    expect(withEvidence(lower, ofLower)).toMatchObject({ nodeid: LOWER, skill_listing_visibility: "partial" });
    expect(withEvidence(upper, ofLower)).toBe(upper);
  });

  test("evidence of the first version, without an id, is not used", () => {
    expect(withEvidence(old, { [evidenceKey(old)]: { visibility: "complete", gaps: [] } as never })).toBe(old);
  });

  test("never overrides what a row says about itself", () => {
    expect(withEvidence(act({ run_id: "r1" }), evidence).skill_listing_visibility).toBe("complete");
    const sessionWithoutSkills = rec({ ...old, session_id: "x" });
    expect(withEvidence(sessionWithoutSkills, evidence)).toBe(sessionWithoutSkills);
  });
});

describe("aggregate and rows without a verdict", () => {
  const judged = (passed: boolean) =>
    rec({ outcome: passed, score: passed ? 1 : 0, practices: [{ practice: "p", passed, evidence: "" }] });
  const lost = rec({ outcome: false, judge_error: "judge returned no JSON" });

  test("leaves them out of the pass rate and counts them apart", () => {
    const [agg] = Object.values(aggregate([judged(true), judged(true), lost]));
    expect(agg.pass).toEqual(series(2, 2));
    expect(agg.unscored).toBe(1);
    // The practice and the case now have the same denominator; 2/2 under a 3/3 was the visible symptom.
    expect(agg.practices.p).toEqual(series(2, 2));
  });

  test("the means of cost: a session whose judge failed counts, one that measured nothing does not", () => {
    const cost = (n: number, over: Partial<EvalRecord> = {}) => rec({ num_turns: n, metrics: { durationMs: n * 100, inputTokens: n, outputTokens: n, toolCallCount: n }, ...over });
    const [agg] = Object.values(aggregate([cost(10), cost(30, { outcome: false, judge_error: "no JSON" }), cost(0, { outcome: false, measurement_error: "x", trace: false })]));
    expect(agg).toMatchObject({ pass: series(1, 1), unscored: 2, metrics: { outputTokens: { mean: 20, n: 2 }, durationMs: { mean: 2000 }, numTurns: { mean: 20 } } });
  });

  test("a series with no verdict at all is missing data, not an always-failing case", () => {
    const [agg] = Object.values(aggregate([lost, lost]));
    expect(agg.pass).toEqual(series(0, 0));
    expect(computeFlags(agg.pass, series(3, 3))).toEqual(["missing_data"]);
  });
});

describe("calcStats", () => {
  test("mean / min / max / sample stddev of a known array", () => {
    const s = calcStats([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(s.mean).toBe(5);
    expect(s.min).toBe(2);
    expect(s.max).toBe(9);
    // sample stddev (n−1) of this classic array ≈ 2.138 (population would be 2.0)
    expect(s.stddev).toBeCloseTo(2.138, 3);
    expect(s.n).toBe(8);
  });

  test("empty → zeros with n=0; singleton → stddev 0", () => {
    expect(calcStats([])).toEqual({ mean: 0, stddev: 0, min: 0, max: 0, n: 0 });
    expect(calcStats([42])).toEqual({ mean: 42, stddev: 0, min: 42, max: 42, n: 1 });
  });
});

describe("computeFlags", () => {
  test("non_discriminating: 100% in both", () => {
    expect(computeFlags(series(5, 5), series(5, 5))).toContain("non_discriminating");
  });

  test("always_failing (n>0, rate 0) is NOT missing_data", () => {
    const flags = computeFlags(series(0, 5), series(0, 5));
    expect(flags).toContain("always_failing");
    expect(flags).not.toContain("missing_data");
  });

  test("missing_data (n=0) is NOT always_failing", () => {
    const flags = computeFlags(series(0, 0), series(0, 5));
    expect(flags).toContain("missing_data");
    expect(flags).not.toContain("always_failing");
  });

  test("flaky is exclusive of the 20% and 80% boundaries", () => {
    expect(computeFlags(series(1, 2), series(5, 5))).toContain("flaky"); // 50%
    expect(computeFlags(series(1, 5), series(5, 5))).not.toContain("flaky"); // exactly 20%
    expect(computeFlags(series(4, 5), series(5, 5))).not.toContain("flaky"); // exactly 80%
  });

  test("cost_regression when candidate tokens exceed 125% of baseline", () => {
    expect(computeFlags(series(5, 5), series(5, 5), { candTokens: 130, baseTokens: 100 })).toContain(
      "cost_regression",
    );
    expect(computeFlags(series(5, 5), series(5, 5), { candTokens: 120, baseTokens: 100 })).not.toContain(
      "cost_regression",
    );
  });
});

describe("activationSeries", () => {
  test("ignores rows without activation metadata", () => {
    expect(activationSeries([rec({}), rec({ outcome: false })])).toEqual({});
  });

  test("counts engagement, not case pass — an indicative miss is outcome:true-adjacent noise", () => {
    // Three runs of one indicative positive: engaged once. `outcome` is false on the two misses,
    // but the number that matters here is 1/3 ENGAGED.
    const rows = [
      act({ activated: true, outcome: true }),
      act({ activated: false, outcome: false }),
      act({ activated: false, outcome: false }),
    ];
    const a = activationSeries(rows)["f.eval.ts > d > a case"];
    expect(a.engaged).toEqual(series(1, 3));
    expect(a.shouldActivate).toBe(true);
    expect(a.indicative).toBe(true);
  });

  test("a negative case reports engagement raw — a HIGH rate is its failure", () => {
    const rows = [
      act({ should_activate: false, indicative: false, activated: true, outcome: false }),
      act({ should_activate: false, indicative: false, activated: false, outcome: true }),
    ];
    const a = activationSeries(rows)["f.eval.ts > d > a case"];
    expect(a.engaged).toEqual(series(1, 2));
    expect(a.shouldActivate).toBe(false);
  });

  test("keyed by nodeid, so a renamed case splits instead of pooling", () => {
    const out = activationSeries([
      act({ nodeid: "f.eval.ts > d > old name", activated: true }),
      act({ nodeid: "f.eval.ts > d > new name", activated: false }),
    ]);
    expect(Object.keys(out).sort()).toEqual(["f.eval.ts > d > new name", "f.eval.ts > d > old name"]);
  });

  test("models are deduped and sorted; a missing model reads as unknown", () => {
    const a = activationSeries([
      act({ activated: true, model: "claude-sonnet-5" }),
      act({ activated: true, model: "claude-haiku-4-5" }),
      act({ activated: true, model: undefined }),
    ])["f.eval.ts > d > a case"];
    expect(a.models).toEqual(["claude-haiku-4-5", "claude-sonnet-5", "unknown"]);
  });
});

describe("engagementByOutcome", () => {
  test("recovers engagement from outcome for a POSITIVE case (engaged === outcome)", () => {
    const rows = [
      rec({ outcome: true, case_kind: undefined }),
      rec({ outcome: false, case_kind: undefined }),
      rec({ outcome: false, case_kind: undefined }),
    ];
    expect(engagementByOutcome(rows, { "f.eval.ts > d > a case": true })).toEqual({
      "f.eval.ts > d > a case": series(1, 3),
    });
  });

  test("inverts for a NEGATIVE case — a passing negative means it did NOT engage", () => {
    const rows = [rec({ outcome: true }), rec({ outcome: true }), rec({ outcome: false })];
    expect(engagementByOutcome(rows, { "f.eval.ts > d > a case": false })).toEqual({
      "f.eval.ts > d > a case": series(1, 3),
    });
  });

  test("an explicit `activated` field wins over the derivation", () => {
    // outcome:true on a positive would imply engaged, but the row states otherwise — trust the row.
    const rows = [rec({ outcome: true, activated: false })];
    expect(engagementByOutcome(rows, { "f.eval.ts > d > a case": true })).toEqual({
      "f.eval.ts > d > a case": series(0, 1),
    });
  });

  test("history is taken from one skill environment only", () => {
    const id = "f.eval.ts > d > a case";
    const rows = [act({ activated: true }), act({ ...NAMES_ONLY, activated: false }), act({ ...OLD, activated: false })];
    expect(engagementByOutcome(rows, { [id]: true }, { [id]: "project/complete#aaa" })[id]).toEqual(series(1, 1));
    expect(engagementByOutcome(rows, { [id]: true })[id]).toEqual(series(1, 3));
    // A case whose own list is not confirmed has no history, also when older rows look just like it.
    const unconfirmed = act({ skill_listing_visibility: "unknown", activated: false });
    expect(engagementByOutcome([unconfirmed, unconfirmed], { [id]: true }, { [id]: skillEnvironment(unconfirmed) })).toEqual({});
  });

  test("a test has one history, whichever drive letter its rows have, and only of its own skill environment", () => {
    const rows = [
      act({ nodeid: UPPER, activated: true }), act({ nodeid: LOWER, activated: false, outcome: false }), act({ nodeid: LOWER, activated: true }),
      act({ nodeid: LOWER, skill_listing_id: "bbb", activated: true }),
    ];
    for (const own of [UPPER, LOWER]) {
      const fresh = activationSeries([act({ nodeid: own })]);
      expect(Object.keys(fresh)).toEqual([UPPER]);
      for (const ledger of [rows, [...rows].reverse()]) {
        expect(engagementByOutcome(ledger, { [UPPER]: true }, { [UPPER]: fresh[UPPER].environment })).toEqual({ [UPPER]: series(2, 3) });
      }
    }
  });

  test("a nodeid with unknown polarity is skipped, never assumed positive", () => {
    expect(engagementByOutcome([rec({ outcome: false })], {})).toEqual({});
    expect(engagementByOutcome([rec({ nodeid: "other" })], { "f.eval.ts > d > a case": true })).toEqual({});
  });
});

describe("activationFloorBreaches", () => {
  const zeros = (n: number, over: Partial<EvalRecord> = {}) =>
    Array.from({ length: n }, () => act({ activated: false, outcome: false, ...over }));

  test("an indicative positive that has never engaged in its lifetime is a breach", () => {
    const b = activationFloorBreaches(zeros(2), zeros(5), 5);
    expect(b).toHaveLength(1);
    // Reports the LIFETIME series, not the two rows of the current invocation.
    expect(b[0].engaged).toEqual(series(0, 5));
  });

  test("a zero series does NOT breach when the lifetime shows it engages sometimes", () => {
    // The onion-architecture shape: ~1 in 17, so an all-zero series of 5 is the expected outcome.
    const lifetime = [...zeros(16), act({ activated: true, outcome: true })];
    expect(activationFloorBreaches(zeros(5), lifetime, 5)).toEqual([]);
  });

  test("a lifetime shorter than minN is omitted — too little evidence to assert never", () => {
    expect(activationFloorBreaches(zeros(2), zeros(4), 5)).toEqual([]);
    expect(activationFloorBreaches(zeros(2), zeros(5), 5)).toHaveLength(1);
  });

  test("only cases in scope are judged — an unrelated old zero series never fails the run", () => {
    const other = zeros(9, { nodeid: "f.eval.ts > d > some other case" });
    expect(activationFloorBreaches(zeros(2), [...zeros(5), ...other], 5)).toHaveLength(1);
    // Nothing from this invocation → nothing to fail on, however bad the ledger looks.
    expect(activationFloorBreaches([], other, 5)).toEqual([]);
  });

  test("the lifetime is that of the test, whichever drive letter the series was run under", () => {
    for (const [before, now] of [[UPPER, LOWER], [LOWER, UPPER]]) {
      const own = zeros(5, { nodeid: now });
      const engagedOnce = [...zeros(19, { nodeid: before }), act({ nodeid: before, activated: true })];
      expect(activationFloorBreaches(own, [...engagedOnce, ...own], 5)).toEqual([]); // 0/5 alone would be a false alarm
      const [four, more] = [now, before].map((nodeid) => zeros(4, { nodeid }));
      expect(activationFloorBreaches(four, [...more, ...four], 5)).toMatchObject([{ engaged: series(0, 8) }]);
      const elsewhere = zeros(4, { nodeid: before, skill_listing_id: "bbb" });
      expect(activationFloorBreaches(four, [...elsewhere, ...four], 5)).toEqual([]);
    }
  });

  test("a NEGATIVE case never breaches — not engaging is what it asks for", () => {
    const rows = zeros(5, { should_activate: false });
    expect(activationFloorBreaches(rows, rows, 5)).toEqual([]);
  });

  test("a non-indicative positive never breaches — it already hard-fails the suite", () => {
    const rows = zeros(5, { indicative: false });
    expect(activationFloorBreaches(rows, rows, 5)).toEqual([]);
  });

  test("lifetime engagement is recovered from rows predating the metadata", () => {
    // Old rows carry neither case_kind nor `activated`; polarity comes from the in-scope rows.
    const old = Array.from({ length: 6 }, () => rec({ ...CONFIRMED, skill_listing_id: "aaa", outcome: true }));
    expect(activationFloorBreaches(zeros(2), old, 5)).toEqual([]);
    expect(activationFloorBreaches(zeros(2), old.map((r) => ({ ...r, outcome: false })), 5)).toHaveLength(1);
  });

  test("a session that was not shown the descriptions convicts nobody", () => {
    expect(activationFloorBreaches(zeros(5, NAMES_ONLY), zeros(9, NAMES_ONLY), 5)).toEqual([]);
    const unconfirmed = { ...CONFIRMED, skill_listing_visibility: "unknown" as const };
    expect(activationFloorBreaches(zeros(5, unconfirmed), zeros(9, unconfirmed), 5)).toEqual([]);
  });

  test("a revision without the skill convicts nobody, and neither do the rows of another list", () => {
    const absent = { skill_described: false };
    expect(activationFloorBreaches(zeros(5, absent), zeros(9, absent), 5)).toEqual([]);
    const [here, elsewhere] = ["aaa", "bbb"].map((skill_listing_id) => ({ skill_listing_id, skill_described: true }));
    expect(activationFloorBreaches(zeros(2, here), [...zeros(2, here), ...zeros(9, elsewhere)], 5)).toEqual([]);
  });

  test("unconfirmed old rows neither fill up the minimum nor save the case", () => {
    expect(activationFloorBreaches(zeros(2), [...zeros(2), ...zeros(9, OLD)], 5)).toEqual([]);
    const engagedOnce = act({ ...OLD, activated: true, outcome: true });
    expect(activationFloorBreaches(zeros(2), [...zeros(5), engagedOnce], 5)).toHaveLength(1);
  });
});

describe("rows of which nobody can say whether the skill engaged", () => {
  const id = "f.eval.ts > d > a case";
  /** As record() writes them: FAIL by rule, whatever the case wanted. */
  const lost = (should_activate: boolean) =>
    act({ should_activate, outcome: false, activated: undefined, is_error: true, error_subtype: "error", measurement_error: "the API gave no answer", trace: false });
  const refused = (should_activate: boolean, activated?: true) =>
    act({ should_activate, outcome: false, activated, is_error: true, error_subtype: "refusal" });
  const real = (should_activate: boolean, activated: boolean) => act({ should_activate, activated, outcome: activated === should_activate });
  const both = (rows: EvalRecord[], wanted: boolean) => [activationSeries(rows)[id].engaged, engagementByOutcome(rows, { [id]: wanted })[id]];

  test.each([true, false])("should_activate %s: only what was seen counts", (wanted) => {
    for (const activated of [true, false]) {
      expect(engagedIn(real(wanted, activated), wanted)).toBe(activated);
      expect(engagedIn({ ...real(wanted, activated), activated: undefined }, wanted)).toBe(activated); // before the metadata
    }
    expect(engagedIn(lost(wanted), wanted)).toBeUndefined();
    expect(engagedIn({ ...lost(wanted), activated: true }, wanted)).toBeUndefined();
    expect(engagedIn(refused(wanted), wanted)).toBeUndefined();
    expect(engagedIn({ ...refused(wanted), activated: false }, wanted)).toBeUndefined();
    expect(engagedIn(refused(wanted, true), wanted)).toBe(true);
  });

  test.each([true, false])("should_activate %s: a mixed series has one rate in both readers, in any order", (wanted) => {
    const rows = [real(wanted, true), lost(wanted), real(wanted, false), refused(wanted), refused(wanted, true), lost(wanted), real(wanted, false)];
    for (const order of [rows, [...rows].reverse()]) {
      expect(both(order, wanted)).toEqual([series(2, 4), series(2, 4)]);
      expect(activationSeries(order)[id]).toMatchObject({ unmeasured: 2, refused: 1, leftOut: 0, environment: "project/complete#aaa" });
    }
  });

  test.each([true, false])("should_activate %s: a series of nothing else has no rate, and breaches no floor", (wanted) => {
    for (const row of [lost(wanted), refused(wanted)]) {
      const rows = Array.from({ length: 6 }, () => row);
      expect(activationSeries(rows)[id]).toMatchObject({ engaged: series(0, 0), environment: UNRECORDED });
      expect(engagementByOutcome(rows, { [id]: wanted })).toEqual({});
      expect(activationFloorBreaches(rows, rows, 5)).toEqual([]);
    }
  });

  test("the floor is held against the results alone: they neither fill it up nor hide it", () => {
    const zeros = (n: number) => Array.from({ length: n }, () => real(true, false));
    const others = [lost(true), refused(true), lost(true)];
    expect(activationFloorBreaches([...zeros(2), ...others], [...zeros(4), ...others], 5)).toEqual([]);
    expect(activationFloorBreaches([...zeros(2), ...others], [...zeros(5), ...others], 5)).toMatchObject([{ engaged: series(0, 5) }]);
    expect(activationFloorBreaches([...zeros(2), ...others], [...zeros(5), refused(true, true)], 5)).toEqual([]);
  });
});

describe("sessions that said nothing and did nothing", () => {
  const id = "f.eval.ts > d > a case";
  const ENDS = ["empty_final_message", "max_output_tokens", "error_max_turns"];
  /** As record() writes them: FAIL by rule, and no `activated`. */
  const silent = (should_activate: boolean, error_subtype = ENDS[0]) =>
    act({ should_activate, outcome: false, activated: undefined, is_error: error_subtype !== ENDS[0], error_subtype });
  const real = (should_activate: boolean, activated: boolean, over: Partial<EvalRecord> = {}) => act({ should_activate, activated, outcome: activated === should_activate, ...over });
  const zeros = (n: number) => Array.from({ length: n }, () => real(true, false));

  test.each([true, false])("should_activate %s: nobody can say whether the skill would have engaged", (wanted) => {
    for (const end of ENDS) {
      expect(engagedIn(silent(wanted, end), wanted), end).toBeUndefined();
      // What the row says goes first. The same ends with words or a tool call: known, one way or the other.
      for (const activated of [true, false]) expect(engagedIn(real(wanted, activated, { error_subtype: end }), wanted), end).toBe(activated);
    }
  });

  test.each([true, false])("should_activate %s: no older row is taken for one", (wanted) => {
    for (const outcome of [true, false]) {
      const engaged = outcome === wanted;
      expect(engagedIn(act({ outcome, activated: undefined }), wanted)).toBe(engaged); // no end on the row
      for (const error_subtype of [undefined, ...ENDS]) expect(engagedIn(rec({ outcome, error_subtype }), wanted)).toBe(engaged); // before the metadata
      expect(engagedIn(act({ outcome, activated: undefined, error_subtype: "error" }), wanted)).toBe(engaged); // an end that is not one of the three
    }
  });

  test.each([true, false])("should_activate %s: in a mixed series they are counted apart from every other reason, in any order", (wanted) => {
    const refused = act({ should_activate: wanted, outcome: false, activated: undefined, is_error: true, error_subtype: "refusal" });
    const lost = act({ should_activate: wanted, outcome: false, activated: undefined, is_error: true, error_subtype: "error", measurement_error: "x", trace: false });
    const rows = [silent(wanted), real(wanted, true), refused, silent(wanted, ENDS[1]), lost, real(wanted, false), silent(wanted, ENDS[2]), real(wanted, false)];
    for (const order of [rows, [...rows].reverse()]) {
      expect(activationSeries(order)[id]).toMatchObject({ engaged: series(1, 3), unmeasured: 1, refused: 1, silent: 3, leftOut: 0, environment: "project/complete#aaa" });
      expect(engagementByOutcome(order, { [id]: wanted })[id]).toEqual(series(1, 3));
      expect(aggregate(order)[id].pass).toMatchObject({ total: 7 }); // a FAIL that is a verdict: all but the one that was not measured
    }
  });

  test("the floor: they fill nothing up, hide no breach, and are none themselves", () => {
    const others = ENDS.map((end) => silent(true, end));
    expect(activationFloorBreaches(others, others, 2)).toEqual([]);
    expect(activationSeries(others)[id]).toMatchObject({ engaged: series(0, 0), silent: 3, environment: UNRECORDED });
    expect(activationFloorBreaches([...zeros(2), ...others], [...zeros(4), ...others], 5)).toEqual([]);
    expect(activationFloorBreaches([...zeros(2), ...others], [...zeros(5), ...others], 5)).toMatchObject([{ engaged: series(0, 5) }]);
  });
});

describe("a ledger that others write to at the same time", () => {
  test("a line another process has not finished yet is no row", () => {
    expect(ledgerRows('{"a":1}\n{"a":2}\n{"a"')).toEqual([{ a: 1 }, { a: 2 }]);
    expect(ledgerRows('{"a":1}\n')).toEqual([{ a: 1 }]);
    expect(() => ledgerRows('{"a"\n{"a":1}\n')).toThrow(); // finished and broken is not ignored
  });

  test("own rows are found by the process that wrote them, never by the name of the run", () => {
    const [mine, other, old] = [{ invocation_id: "i" }, { invocation_id: "j" }, {}].map((o) => ({ run_id: "i", ...o }) as EvalRecord);
    expect(writtenBy([old, mine, other, mine], "i")).toEqual([mine, mine]);
    expect(writtenBy([old, mine, other], "i", "j")).toEqual([mine, other]);
  });
});
