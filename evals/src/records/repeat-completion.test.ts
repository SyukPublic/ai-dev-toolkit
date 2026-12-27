/**
 * The rules of repeat-completion.ts on made-up rows. What the command makes of them, exit code and file included, is in
 * run-vitest.test.ts, and with the real vitest in ledgers.test.ts.
 */

import { describe, expect, test } from "vitest";
import { heading, type RepeatFile } from "../delta.js";
import { reportOn } from "./benchmark.js";
import { countedRows, type SeriesRun } from "./completion.js";
import { activationFloor, exitCode, repeatCompletion, repeatInWords, type ActivationFloor, type RepeatCompletion } from "./repeat-completion.js";
import { aggregate, type EvalRecord } from "./stats.js";

const FILE = "C:/r/x.eval.ts";
const listed = (...names: string[]) => names.map((name) => ({ name, file: FILE }));
const LIST = { skill_source: "project", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "aaa" } as const;

const row = (invocation_id: string, name: string, outcome = true, over: Partial<EvalRecord> = {}): EvalRecord => ({
  schema: 1, run_id: "same", invocation_id, git_sha: "s", dirty: false, config: "candidate", session_id: "s", model: "m",
  nodeid: `${FILE} > ${name}`, label: name, outcome, practices: [], num_turns: 1,
  metrics: { durationMs: 1, inputTokens: 1, outputTokens: 1, toolCallCount: 0 }, trace: false, output_file: "o", ...over,
});
/** An indicative case in which the skill is to engage. */
const act = (id: string, engaged: boolean, over: Partial<EvalRecord> = {}): EvalRecord =>
  row(id, W, engaged, { ...LIST, case_kind: "activation", skill: "x", should_activate: true, indicative: true, skill_described: true, activated: engaged, ...over });
const RUNS = [1, 2].map((run): SeriesRun<string> => ({ config: "candidate", run, id: `run ${run}`, code: 1, signal: null, output: "" }));
const [A, B, W] = ["skill:x > a", "skill:x > b", "workflow:x > w"];

function judged(tests: ReturnType<typeof listed>, ledger: EvalRecord[], threshold = 5, runs = RUNS, model = "m") {
  const rates = aggregate(countedRows(tests, runs, ledger));
  const completion = repeatCompletion(tests, runs.length, runs, ledger, rates);
  const floor = activationFloor(tests, runs, ledger, rates, threshold, model);
  return { completion, floor, rates, code: exitCode(completion, floor) };
}
/** `n` misses of the case before the series. */
const before = (n: number, over: Partial<EvalRecord> = {}) => Array.from({ length: n }, () => act("long ago", false, over));
const now = (engaged = false, over: Partial<EvalRecord> = {}) => RUNS.map((r) => act(r.id, engaged, over));

describe("every selected test in every run", () => {
  test("rows count under the name of their test, whichever drive letter either side has", () => {
    const rows = RUNS.flatMap((r) => [row(r.id, A), row(r.id, B, false)]).map((r) => ({ ...r, nodeid: r.nodeid.replace("C:", "c:") }));
    const { completion, rates, code } = judged(listed(A, B), rows);
    expect(completion).toMatchObject({ status: "complete", tests: { selected: 2, recorded: 2, rated: 2 }, results: { expected: 4, verdicts: 4, in_rate: 4 }, gaps: [] });
    expect({ code, tests: Object.keys(rates) }).toEqual({ code: 0, tests: [`${FILE} > ${A}`, `${FILE} > ${B}`] });
  });

  test("another process under the same run id makes up for nothing", () => {
    expect(judged(listed(A), [row("another", A), row("another", A)])).toMatchObject({ code: 1, completion: { status: "no_result", reason: "no selected test left a record" } });
  });

  // `contrast` in dsl/case.ts leaves a row for each of its two sessions. A benchmark has no such case, and its rule stays what it was.
  test("a test that leaves rows with labels of their own needs a verdict for each, and a second attempt only one", () => {
    const [with_, without] = ["[treatment]", "[control]"].map((label) => ({ label: `a ${label}` }));
    const rows = RUNS.flatMap((r) => [row(r.id, A, true, with_), row(r.id, A, true, r.run === 2 ? { ...without, judge_error: "no JSON" } : without)]);
    expect(judged(listed(A), rows).completion).toMatchObject({ status: "incomplete", results: { verdicts: 1, without_verdict: 1 }, gaps: [{ what: "no_verdict", runs: [2] }] });
    expect(judged(listed(A), rows.map(({ judge_error: _, ...r }) => r)).completion.status).toBe("complete");
    expect(judged(listed(A), RUNS.flatMap((r) => [row(r.id, A, false, { judge_error: "no JSON" }), row(r.id, A)])).completion.status).toBe("complete");

    const both = (["candidate", "baseline"] as const).map((config, i) => ({ ...RUNS[i], config }));
    const meta = { pattern: "x", task_model: "m", judge_model: "j", runs_per_configuration: 1, git_sha: "s", dirty: false, timestamp: "t" };
    expect(reportOn(listed(A), both, rows.map((r) => ({ ...r, config: r.invocation_id === "run 1" ? "candidate" : "baseline" })), meta).completion.status).toBe("complete");
  });

  test("a verdict outside the environment of the rate is a gap, and with nothing but such verdicts there is no result", () => {
    const [one, other] = [LIST, { ...LIST, skill_listing_id: "bbb" }];
    const failed = { ...other, judge_error: "no JSON" };
    const mixed = judged(listed(A), [row("run 1", A, true, one), row("run 2", A, true, other)]);
    expect(mixed).toMatchObject({ code: 2, completion: { results: { verdicts: 2, in_rate: 1 }, gaps: [{ what: "left_out", runs: [1] }] } });
    const none = judged(listed(A), [row("run 1", A, true, one), row("run 2", A, false, failed)]);
    expect(none).toMatchObject({ code: 1, completion: { status: "no_result", reason: "there are verdicts, but none in a skill environment that gives a rate" } });
  });

  test("a gap says which of two namesakes in different files is meant", () => {
    const tests = [{ name: A, file: "C:/r/one/x.eval.ts" }, { name: A, file: "C:/r/two/x.eval.ts" }];
    const { completion } = judged(tests, RUNS.map((r) => ({ ...row(r.id, A), nodeid: `C:/r/one/x.eval.ts > ${A}` })));
    expect(repeatInWords(completion)).toMatchObject({ absent: [`no record: two/x.eval.ts > ${A} (run 1, 2)`], gaps: [] });
  });
});

test("tests that left no record at all are told from those that left one in some run", () => {
  const { completion } = judged(listed(A, B, "skill:x > c"), [row("run 1", A), row("run 2", A), row("run 2", B)]);
  expect(repeatInWords(completion)).toMatchObject({ absent: ["no record: skill:x > c (run 1, 2)"], gaps: [`no record: ${B} (run 1)`] });
});

describe("the activation floor", () => {
  const states = ({ floor, code }: ReturnType<typeof judged>) => ({ status: floor.status, code, cases: floor.cases.map((c) => [c.verdict, c.engaged, c.measured]) });

  test("broken, met, and neither of the two", () => {
    expect(states(judged(listed(W), [...before(3), ...now()]))).toEqual({ status: "breached", code: 3, cases: [["breached", 0, 5]] });
    expect(states(judged(listed(W), [...before(2), ...now()]))).toEqual({ status: "not_judged", code: 0, cases: [["not_judged", 0, 4]] });
    expect(states(judged(listed(W), [...before(9), act("long ago", true), ...now()]))).toEqual({ status: "met", code: 0, cases: [["met", 1, 12]] });
    expect(states(judged(listed(W), now(true)))).toEqual({ status: "met", code: 0, cases: [["met", 2, 2]] });
    expect(states(judged(listed(A), RUNS.map((r) => row(r.id, A, false))))).toEqual({ status: "not_applicable", code: 0, cases: [] });
    for (const over of [{ indicative: false }, { should_activate: false }]) expect(states(judged(listed(W), [...before(9, over), ...now(false, over)])).status).toBe("not_applicable");
  });

  test("a selected test without a record leaves it open, unless another case breaks it", () => {
    const open = judged(listed(W, A), now(true));
    expect(open).toMatchObject({ code: 2, floor: { status: "not_judged", cases: [{ verdict: "met" }], unknown: [`${FILE} > ${A}`] } });
    expect(judged(listed(W, A), [...before(3), ...now()])).toMatchObject({ code: 3, completion: { status: "incomplete" }, floor: { status: "breached" } });
  });

  test("of the rows this series wrote, the lifetime has only those that count; those of any other process stay as they were", () => {
    const refused = (engaged: boolean) => act("run 1", engaged, { config: "baseline" });
    expect(states(judged(listed(W), [...before(3), ...now(), refused(true)]))).toEqual({ status: "breached", code: 3, cases: [["breached", 0, 5]] });
    expect(states(judged(listed(W), [...before(2), ...now(), refused(false)]))).toEqual({ status: "not_judged", code: 2, cases: [["not_judged", 0, 4]] });
    expect(states(judged(listed(W), [...before(3, { config: "baseline" }), ...now()])).status).toBe("breached");
    expect(states(judged(listed(W), [...before(3, { invocation_id: undefined }), ...now()])).status).toBe("breached"); // from before the id
  });

  test("the lifetime is that of the test at this model and with this list, whichever drive letter it has", () => {
    const lower = before(3).map((r) => ({ ...r, nodeid: r.nodeid.replace("C:", "c:") }));
    expect(states(judged(listed(W), [...lower, ...now()])).cases).toEqual([["breached", 0, 5]]);
    for (const over of [{ model: "another" }, { skill_listing_id: "bbb" }, { skill_listing_visibility: "partial" }] as const) {
      expect(states(judged(listed(W), [...before(9, over), ...now()])).cases).toEqual([["not_judged", 0, 2]]);
    }
  });

  test("not judged on a list that is not confirmed, nor on one without the description under test", () => {
    for (const over of [{ skill_listing_visibility: "unknown", skill_listing_id: undefined }, { skill_listing_visibility: "partial" }, { skill_described: false }] as const) {
      const { floor, code } = judged(listed(W), [...before(9, over), ...now(false, over)]);
      expect(floor).toMatchObject({ status: "not_judged", cases: [{ verdict: "not_judged", why: "the list of skills of its sessions is not confirmed as complete" }] });
      expect(code).toBe(0);
    }
  });

  test("one that said and did nothing is a FAIL as well: it fills nothing up, hides no breach, and is no gap", () => {
    const silent = { outcome: false, is_error: false, error_subtype: "empty_final_message", activated: undefined };
    const three = [...RUNS, { ...RUNS[0], run: 3, id: "run 3" }];
    const alone = judged(listed(W), three.map((r) => act(r.id, false, silent)), 5, three);
    expect(alone).toMatchObject({ code: 0, completion: { status: "complete" }, floor: { status: "not_judged", cases: [{ why: "no run says whether the skill engaged", engaged: 0, measured: 0 }] } });
    expect(alone.rates[`${FILE} > ${W}`].pass).toMatchObject({ passed: 0, total: 3 });
    const mixed = (n: number) => states(judged(listed(W), [...before(n), ...now(), act("run 3", false, silent)], 5, three));
    expect(mixed(2)).toEqual({ status: "not_judged", code: 0, cases: [["not_judged", 0, 4]] });
    expect(mixed(3)).toEqual({ status: "breached", code: 3, cases: [["breached", 0, 5]] });
  });

  test("a session that the model refused is a FAIL, and no word on whether the skill would have engaged", () => {
    const refused = { error_subtype: "refusal", activated: undefined };
    const all = judged(listed(W), [...before(9), ...now(false, refused)]);
    expect(all).toMatchObject({ code: 0, completion: { status: "complete" }, floor: { status: "not_judged", cases: [{ why: "no run says whether the skill engaged", measured: 0 }] } });
    const some = [act("run 1", false), act("run 2", false, refused)];
    expect(states(judged(listed(W), [...before(3), act("long ago", false, refused), ...some])).cases).toEqual([["not_judged", 0, 4]]);
    expect(states(judged(listed(W), [...before(4), ...some])).cases).toEqual([["breached", 0, 5]]);
  });

  test("without a rate in the series no history breaks it: a breach and no result exclude each other", () => {
    const lost = now(false, { measurement_error: "the time was up", activated: undefined });
    // No harness writes the second: a miss, and then a failed judge of another list, so that nothing is left for a rate.
    const odd = [act("run 1", false), act("run 2", false, { judge_error: "no JSON", skill_listing_id: "bbb" })];
    // The same with the failed judge at another model: this one has a rate, which is not that of the series.
    const oddest = [odd[0], { ...odd[1], model: "another" }];
    // The miss is still a measurement of the case, so the numbers have it. They are not the verdict.
    for (const [rows, measured] of [[lost, 0], [odd, 10], [oddest, 10]] as const) {
      const all = judged(listed(W), [...before(9), ...rows]);
      expect(all).toMatchObject({ code: 1, completion: { status: "no_result" }, floor: { status: "not_judged", cases: [{ verdict: "not_judged", why: "this series has no usable result of m for it", engaged: 0, measured }] } });
    }
  });

  // The floor speaks of one model. What another one did in this series is no evidence for it, whether it engaged or not.
  describe("records of another model", () => {
    const other = { model: "another" };
    const why = "this series has no usable result of m for it";
    const FIVE = [1, 2, 3, 4, 5].map((run) => ({ ...RUNS[0], run, id: `run ${run}` }));
    const open = (more: object = {}) => ({ code: 0, completion: { status: "complete" }, floor: { status: "not_judged", cases: [{ test: `${FILE} > ${W}`, verdict: "not_judged", why, engaged: 0, measured: 0, ...more }] } });

    test("five misses of it and no history are no breach", () => {
      expect(judged(listed(W), FIVE.map((r) => act(r.id, false, other)), 5, FIVE)).toMatchObject(open());
    });

    test("an engagement of it does not meet the floor", () => {
      expect(judged(listed(W), [act("run 1", true, other)], 5, [RUNS[0]])).toMatchObject(open());
    });

    test("history alone does not break the floor of a case that ran at another model only", () => {
      for (const engaged of [false, true]) expect(judged(listed(W), [...before(5), ...now(engaged, other)])).toMatchObject(open());
    });

    test("the same if the records name no model", () => {
      expect(judged(listed(W), [...before(5), ...now(false, { model: undefined })])).toMatchObject(open());
    });

    // Whatever the floor is asked for, also a model that is called like a word for "not known".
    test.each(["unknown", "undefined", "null", ""])("records without a model are of none, also when the model is %j", (model) => {
      for (const none of [{ model: undefined }, { model: null as unknown as undefined }, { model: "" }]) {
        const at = (rows: EvalRecord[], runs = RUNS) => judged(listed(W), rows, 5, runs, model);
        const unusable = { status: "not_judged", cases: [{ verdict: "not_judged", why: `this series has no usable result of ${model} for it`, engaged: 0, measured: 0 }] };
        // In this series, whether it engaged or not, and with a history that would settle it.
        expect(at(FIVE.map((r) => act(r.id, false, none)), FIVE)).toMatchObject({ code: 0, floor: unusable });
        expect(at([act("run 1", true, none)], [RUNS[0]])).toMatchObject({ code: 0, floor: unusable });
        expect(at([...before(9, { model }), ...now(false, none)])).toMatchObject({ code: 0, floor: unusable });
        if (!model) continue; // no record can be of a model without a name
        // In the history: neither do misses break the floor, nor does an engagement hide that it is broken.
        expect(states(at([...before(9, none), ...now(false, { model })]))).toEqual({ status: "not_judged", code: 0, cases: [["not_judged", 0, 2]] });
        expect(states(at([act("long ago", true, none), ...before(3, { model }), ...now(false, { model })]))).toEqual({ status: "breached", code: 3, cases: [["breached", 0, 5]] });
      }
    });

    test("mixed: only the records of the model count, in either direction", () => {
      const mixed = (engaged: boolean) => [act("run 1", engaged), act("run 2", !engaged, other)];
      expect(states(judged(listed(W), [...before(4), ...mixed(false)]))).toEqual({ status: "breached", code: 3, cases: [["breached", 0, 5]] });
      expect(states(judged(listed(W), [...before(3), ...mixed(false)]))).toEqual({ status: "not_judged", code: 0, cases: [["not_judged", 0, 4]] });
      expect(states(judged(listed(W), [...before(9), ...mixed(true)]))).toEqual({ status: "met", code: 0, cases: [["met", 1, 10]] });
    });

    test("mixed: a verdict of the other one does not stand in for a run of the model that was not measured", () => {
      const lost = act("run 1", false, { measurement_error: "the time was up", activated: undefined });
      expect(judged(listed(W), [...before(9), lost, act("run 2", false, other)])).toMatchObject({ code: 2, floor: { status: "not_judged", cases: [{ verdict: "not_judged", why, engaged: 0, measured: 0 }] } });
    });

    test("one case at each model: each is named once, and the breach of the one is not hidden by the other", () => {
      const V = "workflow:x > v";
      const { floor, code } = judged(listed(W, V), [...before(3), ...now(), ...RUNS.map((r) => ({ ...act(r.id, true, other), nodeid: `${FILE} > ${V}`, label: V }))]);
      expect(floor.cases.map((c) => [c.name, c.verdict])).toEqual([[W, "breached"], [V, "not_judged"]]);
      expect({ code, status: floor.status }).toEqual({ code: 3, status: "breached" });
    });
  });

  test("the exit code, for every pair of the two answers", () => {
    const code = (status: RepeatCompletion["status"], floor: ActivationFloor["status"]) => exitCode({ status } as RepeatCompletion, { status: floor } as ActivationFloor);
    for (const floor of ["met", "not_judged", "not_applicable"] as const) {
      expect([code("complete", floor), code("incomplete", floor), code("no_result", floor)]).toEqual([0, 2, 1]);
    }
    expect([code("complete", "breached"), code("incomplete", "breached"), code("no_result", "breached")]).toEqual([3, 3, 1]);
  });
});

test("eval:delta says of each series whether it is whole, and of an older file that this is not known", () => {
  const file: RepeatFile = { label: "x", git_sha: "abc", dirty: true, times: 3, tests: {} };
  expect(heading("A", "x", file)).toBe("A = x  sha abc-dirty  (3 runs)  completeness not known");
  const said = (["complete", "incomplete", "no_result"] as const).map((status) => heading("B", "x", { ...file, dirty: false, completion: { status } }));
  expect(said).toEqual(["COMPLETE", "INCOMPLETE", "NO RESULT"].map((s) => `B = x  sha abc  (3 runs)  ${s}`));
});
