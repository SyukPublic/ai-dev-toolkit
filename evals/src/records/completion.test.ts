/**
 * The rules of completion.ts on made-up rows. What the command makes of them, exit code and files included, is in
 * run-vitest.test.ts, and with the real vitest in ledgers.test.ts.
 */

import { describe, expect, test } from "vitest";
import { renderConsole, renderMarkdown, reportOn, type BenchmarkMetadata } from "./benchmark.js";
import { countedRows, ended, inWords, namesakes, noLiftPossible, quoted, rowsOf, sharedNames, type SeriesRun } from "./completion.js";
import type { EvalRecord } from "./stats.js";

const FILE = "C:/r/x.eval.ts";
const listed = (...names: string[]) => names.map((name) => ({ name, file: FILE }));
const LIST = { skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "aaa" } as const;

const row = (invocation_id: string, name: string, outcome = true, over: Partial<EvalRecord> = {}): EvalRecord => ({
  schema: 1, run_id: "same", invocation_id, git_sha: "s", dirty: false, config: invocation_id.split(" ")[0], session_id: "s",
  nodeid: `${FILE} > ${name}`, label: name, outcome, practices: [], num_turns: 1,
  metrics: { durationMs: 1, inputTokens: 1, outputTokens: 1, toolCallCount: 0 }, trace: false, output_file: "o", ...over,
});
const run = (config: SeriesRun["config"], n: number): SeriesRun => ({ config, run: n, id: `${config} ${n}`, code: 1, signal: null, output: "" });
const RUNS = [run("candidate", 1), run("candidate", 2), run("baseline", 1), run("baseline", 2)];
const meta: BenchmarkMetadata = { pattern: "x", task_model: "m", judge_model: "j", runs_per_configuration: 2, git_sha: "s", dirty: false, timestamp: "t" };
const report = (tests: string[], ledger: EvalRecord[]) => reportOn(listed(...tests), RUNS, ledger, meta);
/** A passing row of every test in every run. */
const all = (...tests: string[]) => RUNS.flatMap((r) => tests.map((t) => row(r.id, t)));
const [A, B] = ["skill:x > a", "skill:x > b"];

describe("noLiftPossible: the rule of commonRuns for one side", () => {
  const none = { skill_source: undefined };
  const partial = { ...LIST, skill_listing_mode: "cli", skill_listing_visibility: "partial" } as const;
  const unknown = { ...LIST, skill_listing_visibility: "unknown" } as const;

  test.each<[string, Partial<EvalRecord>]>([
    ["no skills by design", none],
    ["a confirmed list", LIST],
    ["a known list with descriptions missing, which isConfirmed would refuse", partial],
  ])("a baseline can give a lift: %s", (_, over) => {
    expect(noLiftPossible([row("candidate 1", A, false, over)])).toBeUndefined();
    // And it does. Otherwise the stop and the comparison would go by two rules.
    expect(report([A], RUNS.map((r) => row(r.id, A, r.config === "candidate", over))).delta.pass_rate).toBe(1);
  });

  test.each<[string, Partial<EvalRecord>]>([
    ["a list that nobody could confirm", unknown],
    ["the same with an id", { ...unknown, skill_listing_id: "aaa" }],
    ["a row from before the fields", { skill_source: undefined, session_id: undefined, nodeid: `${FILE} > agent:x > a` }],
  ])("no baseline can, although there are verdicts: %s", (_, over) => {
    expect(noLiftPossible([row("candidate 1", A, true, over)])).toMatch(/^the candidate has verdicts, but none in a skill environment that can be compared \(.+\)$/);
    expect(report([(over.nodeid ?? A).replace(`${FILE} > `, "")], RUNS.map((r) => row(r.id, A, true, over))).delta.pass_rate).toBeNull();
  });

  test("no baseline can without a verdict, whatever the environment", () => {
    for (const rows of [[], [row("candidate 1", A, false, { ...LIST, judge_error: "no JSON" }), row("candidate 1", B, false, { measurement_error: "time" })]]) {
      expect(noLiftPossible(rows)).toBe("no candidate run has a verdict");
    }
  });

  test("one run that compares is enough", () => {
    expect(noLiftPossible([row("candidate 1", A, true, unknown), row("candidate 2", A, true, LIST)])).toBeUndefined();
  });
});

describe("every selected test in every run", () => {
  test("rows count under the name of their test, whichever drive letter either side has", () => {
    const lower = all(A, B).map((r) => ({ ...r, nodeid: r.nodeid.replace("C:", "c:") }));
    expect(report([A, B], lower).completion).toMatchObject({ status: "complete", tests: { selected: 2, recorded: 2, compared: 2 }, gaps: [] });
  });

  test("a surplus of one test does not make up for another test, nor for another run", () => {
    const twice = (id: string, name: string) => [row(id, name), row(id, name)];
    const rest = all(A, B).filter((r) => r.invocation_id !== "candidate 1");
    const other = report([A, B], [...twice("candidate 1", A), ...rest]);
    expect(other.completion).toMatchObject({ status: "incomplete", candidate: { expected: 4, verdicts: 3, without_record: 1 } });
    expect(other.completion.gaps).toEqual([{ what: "no_record", test: `${FILE} > ${B}`, name: B, candidate: [1] }]);
    // What the console says of this run and which outputs are kept go by names as well.
    expect(rowsOf(listed(A, B), RUNS[0], twice("candidate 1", A)).missing).toEqual([`${FILE} > ${B}`]);
    expect(other.completion.runs.map((r) => r.output_file)).toEqual(["vitest-candidate-1.log", undefined, undefined, undefined]);

    const later = report([A], [...twice("candidate 1", A), ...all(A).filter((r) => r.config === "baseline")]);
    expect(later.run_summary.candidate.n).toBe(2); // as many rows as there should be
    expect(later.completion).toMatchObject({ status: "incomplete", gaps: [{ what: "no_record", candidate: [2] }] });
  });

  test("another process under the same run id makes up for nothing", () => {
    const { completion, delta } = report([A], [row("candidate 9", A), row("baseline 9", A)]);
    expect(completion).toMatchObject({ status: "no_result", tests: { selected: 1, recorded: 0, compared: 0 } });
    expect(delta.cases).toBe(0);
  });

  test("the attempts of --retry are one test with a verdict, and count in the rates as they did", () => {
    const { completion, run_summary, delta } = report([A], [...all(A), row("candidate 1", A, false), row("candidate 1", A, false, { judge_error: "no JSON" })]);
    expect(completion).toMatchObject({ status: "complete", candidate: { expected: 2, verdicts: 2, in_lift: 2, without_verdict: 0 } });
    expect(run_summary.candidate).toMatchObject({ n: 3, unscored: 1 });
    expect(delta.pass_rate).toBeCloseTo(-1 / 3);
  });

  test("a test that was not selected is named, changes no number, and the benchmark is not complete", () => {
    const planned = all(A); // a lift of 0
    const late = RUNS.map((r) => row(r.id, B, r.config === "candidate")); // of 100%, so 50% with both
    const [without, both] = [report([A], planned), report([A], [...planned, ...late])];
    expect(report([A, B], [...planned, ...late]).delta.pass_rate).toBe(0.5); // the control: it would make a difference
    for (const part of ["delta", "run_summary", "tests", "notes", "flags"] as const) expect(both[part]).toEqual(without[part]);
    expect(without.completion.status).toBe("complete");
    expect(both.completion).toMatchObject({
      status: "incomplete", tests: { selected: 1, recorded: 1, compared: 1 },
      gaps: [{ what: "not_selected", test: `${FILE} > ${B}`, candidate: [1, 2], baseline: [1, 2] }],
    });
    // Nothing is missing, so the status must not say so.
    expect(inWords(both.completion).status).toBe("INCOMPLETE: the lift is over all the selected tests, but others ran too, so this is not the series that was announced.");
    expect(inWords(report([A, B], all(A)).completion).status).toBe("INCOMPLETE: the lift is not over everything that was to be measured.");
    // It cannot give a lift by itself either, nor keep the series going.
    expect(report([A], late).completion).toMatchObject({ status: "no_result", reason: "no candidate run has a verdict" });
    expect(noLiftPossible(countedRows(listed(A), RUNS, late))).toBe("no candidate run has a verdict");
  });

  test("a verdict that is not in the lift is a gap, also when its test is compared", () => {
    const agent = "agent:x > a";
    const ledger = RUNS.map((r, i) => row(r.id, agent, true, i ? LIST : { ...LIST, skill_listing_visibility: "unknown" }));
    const { completion, delta } = report([agent], ledger);
    expect(delta).toMatchObject({ pass_rate: 0, cases_compared: 1 });
    expect(completion).toMatchObject({ status: "incomplete", candidate: { verdicts: 2, in_lift: 1 }, gaps: [{ what: "left_out", candidate: [1] }] });
  });

  test("the parts of a side add up", () => {
    const ledger = [row("candidate 1", A), row("candidate 1", B, false, { judge_error: "no JSON" }), row("candidate 2", B), ...all(A, B).filter((r) => r.config === "baseline")];
    const { candidate } = report([A, B], ledger).completion;
    expect(candidate).toEqual({ expected: 4, verdicts: 2, in_lift: 2, without_verdict: 1, without_record: 1, contradictory: 0, not_run: 0 });
  });
});

describe("the lift and the status go by the same rows", () => {
  /** PASS and FAIL with the artifact, two FAILs without: a lift of 50%, complete. */
  const verdicts = [true, false, false, false];
  const series = (over: (i: number) => Partial<EvalRecord> = () => ({})) => report([A], RUNS.map((r, i) => row(r.id, A, verdicts[i], over(i))));
  const sound = series();

  test("the control", () => {
    expect(sound).toMatchObject({ delta: { pass_rate: 0.5 }, run_summary: { candidate: { n: 2 }, baseline: { n: 2 } }, completion: { status: "complete" } });
  });

  const spelled = (drive: string) => ({ nodeid: `${drive}:/r/x.eval.ts > ${A}` });
  test.each([0, 1, 2, 3])("one test, whichever drive letter run %i of the four has, and whichever the others", (odd) => {
    for (const [one, rest] of ["cC", "Cc"]) {
      for (const list of ["C", "c"]) {
        const ledger = RUNS.map((r, i) => row(r.id, A, verdicts[i], spelled(i === odd ? one : rest)));
        const mixed = reportOn([{ name: A, file: `${list}:/r/x.eval.ts` }], RUNS, ledger, meta);
        expect(Object.keys(mixed.tests)).toEqual([`${list}:/r/x.eval.ts > ${A}`]); // as listed, so it does not depend on the rows
        expect(JSON.parse(JSON.stringify(mixed).replaceAll("c:/r/", "C:/r/"))).toEqual(JSON.parse(JSON.stringify(sound)));
        expect(ledger[odd].nodeid[0]).toBe(one); // the row itself stays as it was
      }
    }
  });

  test.each([
    ["candidate 2", 1, "baseline", { candidate: { n: 1 }, baseline: { n: 2 } }, 1],
    ["baseline 2", 3, "candidate", { candidate: { n: 2 }, baseline: { n: 1 } }, 0.5],
    ["candidate 2", 1, "other", { candidate: { n: 1 }, baseline: { n: 2 } }, 1],
  ])("a row of %s that says another configuration is in neither: run %i says %s", (id, at, says, run_summary, lift) => {
    const torn = series((i) => (i === at ? { config: says } : {}));
    expect(torn).toMatchObject({ run_summary, delta: { pass_rate: lift } });
    const [config, run] = id.split(" ") as [SeriesRun["config"], string];
    expect(torn.completion).toMatchObject({
      status: "incomplete", tests: { recorded: 1, compared: 1 },
      [config]: { expected: 2, verdicts: 1, in_lift: 1, contradictory: 1, without_record: 0, without_verdict: 0 },
      gaps: [{ what: "contradictory", [config]: [Number(run)], says: [says] }],
    });
  });

  test("no lift is left when every row of a side contradicts its process, and the baseline is not even started", () => {
    const torn = (config: string, says: string) => RUNS.map((r) => row(r.id, A, true, r.config === config ? { config: says } : {}));
    expect(report([A], torn("candidate", "baseline")).completion).toMatchObject({ status: "no_result", reason: "no candidate run has a verdict" });
    expect(report([A], torn("baseline", "candidate")).completion).toMatchObject({ status: "no_result", reason: "no baseline run has a verdict" });
    const candidate = RUNS.slice(0, 2);
    expect(noLiftPossible(countedRows(listed(A), candidate, torn("candidate", "baseline")))).toBe("no candidate run has a verdict");
    expect(noLiftPossible(countedRows(listed(A), candidate, torn("baseline", "candidate")))).toBeUndefined();
  });

  test("a second row that contradicts beside a sound one: the verdict counts, the benchmark is not complete, and nothing is called missing", () => {
    const sane = RUNS.map((r, i) => row(r.id, A, verdicts[i]));
    const torn = row("candidate 1", A, false, { config: "baseline" });
    const { completion, delta } = report([A], [...sane, torn]);
    expect(delta.pass_rate).toBe(0.5);
    expect(completion).toMatchObject({ status: "incomplete", candidate: { verdicts: 2, in_lift: 2, contradictory: 0 }, gaps: [{ what: "contradictory", candidate: [1] }] });
    const status = (ledger: EvalRecord[]) => inWords(report([A], ledger).completion).status;
    const CONTRADICTION = "there are records of another configuration than the process that wrote them";
    expect(status([...sane, torn])).toBe(`INCOMPLETE: the lift is over all the selected tests, but ${CONTRADICTION}.`);
    expect(status([...sane, torn, row("baseline 1", B)])).toBe(
      `INCOMPLETE: the lift is over all the selected tests, but ${CONTRADICTION}, and others ran too, so this is not the series that was announced.`,
    );
    // Without the sound one beside it, a measurement is missing.
    expect(status([torn, ...sane.slice(1)])).toBe("INCOMPLETE: the lift is not over everything that was to be measured.");
  });

  test("which run says what stays apart: two series that differ only in that have two reports", () => {
    const three = (["candidate", "baseline"] as const).flatMap((config) => [1, 2, 3].map((n) => run(config, n)));
    const says = (...configs: string[]) => {
      const ledger = three.map((r, i) => row(r.id, A, r.config === "candidate", { config: configs[i] ?? r.config }));
      const made = reportOn(listed(A), three, ledger, { ...meta, runs_per_configuration: 3 });
      return { gaps: made.completion.gaps, delta: made.delta, summary: made.run_summary, texts: [renderConsole(made), renderMarkdown(made)] };
    };
    const [one, other] = [says("candidate", "baseline", "other"), says("candidate", "other", "baseline")];
    expect(one.gaps).toMatchObject([{ what: "contradictory", says: ["baseline"], candidate: [2] }, { what: "contradictory", says: ["other"], candidate: [3] }]);
    expect(other.gaps).toMatchObject([{ what: "contradictory", says: ["other"], candidate: [2] }, { what: "contradictory", says: ["baseline"], candidate: [3] }]);
    for (const text of one.texts) expect(text).toMatch(/\(candidate run 2; it says "baseline"\)[^]*\(candidate run 3; it says "other"\)/);
    for (const text of other.texts) expect(text).toMatch(/\(candidate run 2; it says "other"\)[^]*\(candidate run 3; it says "baseline"\)/);
    expect([other.delta, other.summary]).toEqual([one.delta, one.summary]); // it is a matter of the words only
    // Runs that say the same are one line, of both configurations if need be.
    expect(says("candidate", "other", "other", "baseline", "other").gaps).toMatchObject([{ says: ["other"], candidate: [2, 3], baseline: [2] }]);
    // A run can have several (`--retry`), and then it is named with all of them.
    const attempts = ["other", "baseline", "other"].map((config) => row("candidate 1", A, true, { config }));
    expect(report([A], [...attempts, ...all(A).slice(1)]).completion.gaps).toMatchObject([{ says: ["baseline", "other"], candidate: [1] }]);
  });
});

test("how a process ended: by a signal, which has no exit code to name, or never started", () => {
  expect(ended({ code: null, signal: "SIGKILL" })).toBe("ended by SIGKILL"); // not on Windows, where it is exit code 1
  expect(ended({ code: null, signal: null, error: "spawn node ENOENT" })).toBe("could not be started, spawn node ENOENT");
  expect(ended({ code: 1, signal: null })).toBe("exit code 1");
});

test("tests of one full name are found, and names that only look alike are not", () => {
  expect(sharedNames(listed(A, B, A, A))).toEqual([`${FILE} > ${A}`]);
  expect(sharedNames([...listed(A), { name: A, file: "c:/r/x.eval.ts" }])).toEqual([`${FILE} > ${A}`]); // one file
  // A suite "x > a" with a test "b", and a suite "x" with a test "a > b": the row of either would say the same.
  expect(sharedNames(listed("skill:x > a > b", "skill:x > a > b"))).toHaveLength(1);
  expect(sharedNames([...listed(A, "skill:x > A"), { name: A, file: "C:/r/y.eval.ts" }])).toEqual([]);
});

describe("tests of one name in several files", () => {
  const [one, two, three] = ["/r/x.eval.ts", "/r/sub/x.eval.ts", "/r/y.eval.ts"].map((file) => ({ file, name: A }));
  const id = (t: { file: string; name: string }) => `${t.file} > ${t.name}`;

  test("have as much of the path before them as tells them apart, and a name of its own needs none", () => {
    expect(namesakes([id(one), id(two), `/r/x.eval.ts > ${B}`])).toEqual(new Map([[id(one), `r/x.eval.ts > ${A}`], [id(two), `sub/x.eval.ts > ${A}`]]));
    expect(namesakes([id(one), id(three)])).toEqual(new Map([[id(one), `x.eval.ts > ${A}`], [id(three), `y.eval.ts > ${A}`]]));
    expect(namesakes(["/a/x > t", "/b/a/x > t"])).toEqual(new Map([["/a/x > t", "/a/x > t"], ["/b/a/x > t", "b/a/x > t"]])); // one path ends like the other
  });

  test("so a gap and a note say which of them is meant, in both outputs, also when the other one lacks nothing", () => {
    const rows = (t: typeof one, over: Partial<EvalRecord> = {}) => RUNS.map((r) => row(r.id, A, true, { nodeid: id(t), ...over }));
    const lost = reportOn([one, two], RUNS, rows(one), meta);
    for (const text of [renderConsole(lost), renderMarkdown(lost)]) expect(text).toContain(`no record: sub/x.eval.ts > ${A} (`);
    const unknown = { ...LIST, skill_listing_visibility: "unknown" } as const;
    const apart = reportOn([one, two], RUNS, [...rows(one), ...rows(two, unknown)], meta);
    for (const text of [renderConsole(apart), renderMarkdown(apart)]) expect(text).toMatch(new RegExp(`not compared, .*: sub/x\\.eval\\.ts > ${A}`));
    expect(inWords(report([A, B], all(A)).completion).gaps).toEqual([`no record: ${B} (candidate run 1, 2; baseline run 1, 2)`]);
  });
});

describe("what vitest's output says of a missing test", () => {
  // As Vitest 2.1.9 prints it: the suites first, then the tests, and paths from the root.
  const RUN = " RUN  v2.1.9 C:/r\n\n ❯ src/x.eval.ts (2 tests | 2 failed) 7ms\n\n";
  const RULE = "⎯".repeat(12);
  const SUITES = `${RULE} Failed Suites 1 ${RULE}\n\n`;
  const TESTS = `${RULE} Failed Tests 2 ${RULE}\n\n`;
  const UNHANDLED = `${RULE} Unhandled Errors ${RULE}\n\nVitest caught 1 unhandled error.\n\n${RULE} Unhandled Error ${RULE}\n\x1b[31mError: Worker exited unexpectedly\x1b[39m\n ❯ x\n`;
  const fail = (names: string[], error: string) => `${names.map((n) => ` FAIL  ${n}\n`).join("")}${error}\n ❯ src/dsl/case.ts:185:64\n\n${RULE}[1/2]⎯\n\n`;
  const [x, sub] = ["src/x.eval.ts", "src/sub/x.eval.ts"];
  const own = (output: string, ...missing: string[]) => quoted(output, missing.map((m) => `C:/r/${m}`)).own;

  test("the error below its own line, and not the first one, which is of a test with a record", () => {
    const [a, b] = [fail([`${x} > ${A}`], "AssertionError: expected 0"), fail([`${x} > ${B}`], "Error: the session died")];
    for (const output of [RUN + TESTS + a + b, RUN + TESTS + b + a]) expect(own(output, `${x} > ${B}`)).toEqual([`${B}: Error: the session died`]);
    expect(own(RUN + TESTS + a, `${x} > ${B}`)).toEqual([]);
  });

  test("a namesake in another file has its own error, and gives it to nobody", () => {
    const [here, there] = [fail([`${x} > ${A}`], "Error: of x"), fail([`${sub} > ${A}`], "Error: of sub/x")];
    expect(own(RUN + TESTS + here, `${sub} > ${A}`)).toEqual([]);
    expect(own(RUN + TESTS + there, `${x} > ${A}`)).toEqual([]);
    for (const output of [here + there, there + here]) {
      expect(own(RUN + TESTS + output, `${sub} > ${A}`)).toEqual([`${A}: Error: of sub/x`]);
      const both = [`C:/r/${x} > ${A}`, `C:/r/${sub} > ${A}`];
      expect(quoted(RUN + TESTS + output, both, namesakes(both)).own).toEqual([`src/x.eval.ts > ${A}: Error: of x`, `sub/x.eval.ts > ${A}: Error: of sub/x`]);
    }
  });

  test("a test whose name begins like that of another", () => {
    const longer = `${A} > more`;
    const [a, b] = [fail([`${x} > ${A}`], "Error: of a"), fail([`${x} > ${longer}`], "Error: of a > more")];
    for (const output of [RUN + TESTS + a + b, RUN + TESTS + b + a]) {
      expect(own(output, `${x} > ${longer}`)).toEqual([`${longer}: Error: of a > more`]);
      expect(own(output, `${x} > ${A}`)).toEqual([`${A}: Error: of a`]);
    }
    expect(own(RUN + TESTS + a, `${x} > ${longer}`)).toEqual([]); // a is a test, so it is around nothing
    expect(own(RUN + SUITES + a, `${x} > ${longer}`)).toEqual([`${longer} (the error of the suite ${A}): Error: of a`]);
    expect(own(RUN + SUITES + a, `${x} > ${A}`)).toEqual([]); // and here it is a suite
    expect(own(RUN + TESTS + a, `${x} > ${A}, b`)).toEqual([]);
  });

  test("a name that ends in brackets keeps them, so it is not the test without them", () => {
    const slow = `${A} [ slow ]`;
    const [short, long] = [fail([`${x} > ${A}`], "Error: of a"), fail([`${x} > ${slow}`], "Error: of a [ slow ]")];
    const both = [`${x} > ${A}`, `${x} > ${slow}`];
    expect(own(RUN + TESTS + long, ...both)).toEqual([`${slow}: Error: of a [ slow ]`]);
    expect(own(RUN + TESTS + short, ...both)).toEqual([`${A}: Error: of a`]);
    for (const output of [short + long, long + short]) expect(own(RUN + TESTS + output, ...both)).toEqual([`${A}: Error: of a`, `${slow}: Error: of a [ slow ]`]);
    // Among the suites only a file has something in brackets that is not its name, and that is its name once more.
    expect(own(RUN + SUITES + long, `${x} > ${A} > b`, `${x} > ${slow} > b`)).toEqual([`${slow} > b (the error of the suite ${slow}): Error: of a [ slow ]`]);
    expect(own(RUN + SUITES + fail([`${x} [ ${x} ]`], "Error: does not load"), ...both)).toEqual(
      [A, slow].map((name) => `${name} (the error of its file): Error: does not load`),
    );
    expect(own(RUN + TESTS + fail([`${x} > ${A} `], "Error: of a name that ends in a space"), `${x} > ${A}`)).toEqual([]);
  });

  test("one error that several tests share", () => {
    const output = RUN + TESTS + fail([`${x} > ${A}`, `${x} > ${B}`], "Error: Test timed out in 300ms.");
    expect(own(output, `${x} > ${A}`, `${x} > ${B}`)).toEqual([`${A}: Error: Test timed out in 300ms.`, `${B}: Error: Test timed out in 300ms.`]);
  });

  test("the error of what is around it, the innermost one, and it says so", () => {
    const [file, suite] = [fail([`${x} [ ${x} ]`], "Error: does not load"), fail([`${x} > skill:x`], "Error: the hook failed")];
    expect(own(RUN + SUITES + file, `${x} > ${A}`)).toEqual([`${A} (the error of its file): Error: does not load`]);
    for (const output of [file + suite, suite + file]) {
      expect(own(RUN + SUITES + output, `${x} > ${A}`)).toEqual([`${A} (the error of the suite skill:x): Error: the hook failed`]);
    }
    expect(own(RUN + SUITES + suite + TESTS + fail([`${x} > ${A}`], "Error: its own"), `${x} > ${A}`)).toEqual([`${A}: Error: its own`]);
    expect(own(RUN + SUITES + file + suite, `${sub} > ${A}`)).toEqual([]);
  });

  test("nothing is guessed: no root, no kind, no error below the line", () => {
    const line = fail([`${x} > ${A}`], "Error: of a");
    expect(own(TESTS + line, `${x} > ${A}`)).toEqual([]);
    expect(own(RUN + line, `${x} > ${A}`)).toEqual([]);
    expect(own(`${RUN}${TESTS} FAIL  ${x} > ${A}\n\n${RULE}[1/2]⎯\n\n${fail([`${x} > ${B}`], "Error: of b")}`, `${x} > ${A}`)).toEqual([]);
    expect(own(TESTS + fail([`C:/r/${x} > ${A}`], "Error: of another drive"), `${x} > ${A}`)).toEqual([`${A}: Error: of another drive`]);
  });

  test("an error that nobody handled stands apart, because it names no test", () => {
    const output = RUN + TESTS + fail([`${x} > ${A}`], "Error: of a") + UNHANDLED;
    expect(quoted(output, [`C:/r/${x} > ${B}`])).toEqual({ own: [], unhandled: "Error: Worker exited unexpectedly" });
    expect(quoted(RUN, [`C:/r/${x} > ${B}`])).toEqual({ own: [], unhandled: undefined });
  });
});
