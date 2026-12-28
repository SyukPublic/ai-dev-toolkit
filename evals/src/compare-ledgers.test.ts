/**
 * `eval:compare` beside a run that is still writing. The other process is made to finish exactly between the two reads,
 * so nothing here depends on timing: the first read of a ledger, whichever it is, is followed by its last writes.
 * And what the whole command says of one test whose rows were written under two drive letters, or that ran at several
 * models, configurations or effort levels or with several skill payloads, and what it says of the conditions behind the
 * results and of the commit of the runs.
 */

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const other = vi.hoisted(() => ({ finish: undefined as (() => void) | undefined, reads: [] as string[] }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const readFileSync = (file: string, ...rest: [BufferEncoding]) => {
    const text = fs.readFileSync(file, ...rest);
    const ledger = /(records|history)\.jsonl$/.exec(String(file))?.[1];
    if (ledger) {
      other.reads.push(ledger);
      other.finish?.();
      other.finish = undefined;
    }
    return text;
  };
  return { ...fs, readFileSync };
});

let dir = ""; // the results folder, made by this run and by nobody else
let evals = "";
let main: (args: string[]) => void;
const FILE = "plugins/p/x.eval.ts";
const write = (ledger: string, ...rows: object[]) =>
  rows.forEach((r) => appendFileSync(join(dir, `${ledger}.jsonl`), `${JSON.stringify({ run_id: "r", invocation_id: "i", git_sha: "s", skill_refs: false, ...r })}\n`));
const record = (name: string) => ({ nodeid: `${evals}/${FILE} > skill:x > ${name}`, label: name, outcome: true, history: true });
const seen = (name: string) => ({ nodeid: `${FILE} > skill:x > ${name}`, outcome: "pass", leaves_record: true });
const compare = (...ids: string[]): string => {
  const said: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((line) => void said.push(String(line)));
  main(ids.length ? ids : ["r", "r"]);
  log.mockRestore();
  return said.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
};

beforeAll(async () => {
  // Here and not above: `vitest list` loads this file and runs no afterAll. The harness reads the variable on loading.
  dir = mkdtempSync(join(tmpdir(), "eval-compare-"));
  process.env.EVAL_RESULTS_DIR = dir;
  const paths = await import("./artifacts/paths.js");
  expect(paths.RESULTS_DIR).toBe(dir); // or this test would write to the real ledgers
  evals = paths.EVALS_DIR;
  ({ main } = await import("./compare.js"));
});
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("a case recorded between the two reads is not one without a record", () => {
  write("records", record("first"));
  write("history", { run_id: "earlier", ...seen("first") });
  other.finish = () => {
    write("records", record("second"));
    write("history", seen("first"), { ...seen("second"), outcome: "fail" }); // red in vitest, and recorded
  };
  const during = compare();
  expect(other.finish).toBeUndefined();
  expect([...new Set(other.reads)]).toHaveLength(2);
  expect(during).not.toMatch(/without a record|no record/);
  expect(during).toContain("or not yet"); // its history came too late for this look
  expect(compare()).not.toMatch(/without a record|no record|not yet/);
});

test.each([["E", "e"], ["e", "E"]])("a flip between runs under %s: and %s: is found, and judged by all rows of the test", (before, after) => {
  for (const [usual, news, none, lifetime] of [
    [true, "regressed (pass→fail)", "improved (fail→pass)", "10/11 91%"],
    [false, "improved (fail→pass)", "regressed (pass→fail)", "1/11 9%"],
  ] as const) {
    const name = `${before} usually ${usual}`;
    const row = (run_id: string, drive: string, outcome: boolean) =>
      ({ run_id, model: "m", nodeid: `${drive}:/repo/evals/${FILE} > skill:x > ${name}`, label: name, outcome });
    write("records", ...Array.from({ length: 10 }, (_, i) => row(`${name} ${i}`, before, usual)), row(`${name} last`, after, !usual));
    const said = compare(`${name} 9`, `${name} last`);
    expect(said).toContain(`${news}: 1\n   ${usual ? "-" : "+"} x.eval.ts > ${name}  lifetime ${lifetime}`);
    expect(said).toContain(`${none}: 0`);
  }
});

/** Ten runs of a case and one more, which ends the other way. */
const series = (name: string, model: string, usual: boolean, over: object = {}) =>
  Array.from({ length: 10 }, (_, i) => ({ run_id: `${name} ${i}`, config: "candidate", model, nodeid: `E:/repo/evals/${FILE} > skill:x > ${name}`, label: name, outcome: usual, ...over }));

test("a flip is judged at the model of its own row, wherever the run has rows of another one", () => {
  const said = [["a", "first"], ["a", "last"], ["z", "first"], ["z", "last"]].map(([other, place]) => {
    const name = `own model, ${other} ${place}`;
    const rows = series(name, "m", true);
    const beside = (run_id: string) => ({ ...rows[0], run_id, model: other, nodeid: `${rows[0].nodeid} beside`, label: "beside" });
    const run = (id: string, outcome: boolean) => {
      const both = [{ ...rows[0], run_id: `${name} ${id}`, outcome }, beside(`${name} ${id}`)];
      return place === "first" ? both.reverse() : both;
    };
    write("records", ...rows.slice(1), ...run("A", true), ...run("B", false));
    return compare(`${name} A`, `${name} B`);
  });
  for (const s of said) expect(s).toMatch(/regressed \(pass→fail\): 1\n {3}- x\.eval\.ts > own model, \w \w+ {2}lifetime 10\/11 91%/);
});

test("a norm at another model of the run is not that of the case, also when the case has none yet", () => {
  const name = "steady elsewhere";
  const mixed = series(name, "m", true).map((r, i) => ({ ...r, outcome: i % 2 === 0 }));
  write("records", ...mixed, ...series(name, "z", true).map((r) => ({ ...r, run_id: `${r.run_id} z` })));
  write("records", { ...mixed[0], run_id: `${name} B`, model: "z", nodeid: "E:/repo/evals/x > skill:x > beside", label: "beside" }, { ...mixed[0], run_id: `${name} B`, outcome: false });
  const said = compare(`${name} 0`, `${name} B`);
  expect(said).toContain("regressed (pass→fail): 0");
  expect(said).toContain("lifetime 5/11 45%");

  const young = "young here";
  const [here, there] = [series(young, "m", true)[0], series(young, "z", true).slice(0, 5)];
  write("records", ...there.map((r) => ({ ...r, run_id: `${r.run_id} z` })), here);
  write("records", { ...here, run_id: `${young} B`, model: "z", nodeid: "E:/repo/evals/x > skill:x > beside", label: "beside" }, { ...here, run_id: `${young} B`, outcome: false });
  const flip = compare(`${young} 0`, `${young} B`);
  expect(flip).toContain("regressed (pass→fail): 0");
  expect(flip).toContain("lifetime 1/2 50%");
});

test("a flip is judged by the runs with the effort of its own row", () => {
  const name = "two efforts";
  const [high, medium] = [series(name, "m", true, { effort: "high" }), series(name, "m", false, { effort: "medium" }).map((r) => ({ ...r, run_id: `${r.run_id} medium` }))];
  write("records", ...high, ...medium, { ...medium[0], run_id: `${name} medium B`, outcome: true }, { ...high[0], run_id: `${name} B`, outcome: false });
  expect(compare(`${name} 9`, `${name} B`)).toMatch(/regressed \(pass→fail\): 1\n.* lifetime 10\/11 91%/);
  expect(compare(`${name} 9 medium`, `${name} medium B`)).toMatch(/improved \(fail→pass\): 1\n.* lifetime 1\/11 9%/);
});

test("a flip with the artifact is judged without the baseline runs, and one of the baseline by them alone", () => {
  const [name, over] = ["with and without", { config: "baseline" }];
  const rows = series(name, "m", true);
  const base = series(name, "m", false, over).map((r) => ({ ...r, run_id: `${r.run_id} base` }));
  write("records", ...rows, ...base, { ...rows[0], run_id: `${name} B`, outcome: false }, { ...base[0], run_id: `${name} base B`, outcome: true });
  expect(compare(`${name} 9`, `${name} B`)).toMatch(/regressed \(pass→fail\): 1\n.* lifetime 10\/11 91%/);
  expect(compare(`${name} 9 base`, `${name} base B`)).toMatch(/improved \(fail→pass\): 1\n.* lifetime 1\/11 9%/);
  // Between the two, the later run is the one that is judged: failing is what the baseline does.
  const across = compare(`${name} 9`, `${name} 1 base`);
  expect(across).toContain("regressed (pass→fail): 0");
  expect(across).toContain("lifetime 1/11 9%");
});

test("a flip between two models is marked, and stays what it was", () => {
  const name = "moved to z";
  const rows = series(name, "z-1", true);
  const beside = (run_id: string) => ({ ...rows[0], run_id, model: "m-1", nodeid: `${rows[0].nodeid} beside`, label: `${name} beside` });
  write("records", ...rows, { ...rows[0], run_id: `${name} A`, model: "m-1" }, beside(`${name} A`), { ...rows[0], run_id: `${name} B`, outcome: false }, beside(`${name} B`));
  const said = compare(`${name} A`, `${name} B`);
  expect(said).toContain(`A ${name} A  sha s  m-1\nB ${name} B  sha s  m-1,z-1\n`);
  expect(said).toContain(
    "warning: different models for 1 of 2 shared case(s) (m-1 vs z-1). Model differences may affect these results; " +
      `the effect of the evaluated change cannot be isolated.\n   ~ x.eval.ts > ${name}\n`,
  );
  expect(said).toContain(`regressed (pass→fail): 1\n   - x.eval.ts > ${name}  lifetime 10/11 91% [different models: m-1 vs z-1]`);
  expect(compare(`${name} 9`, `${name} B`)).toContain(`regressed (pass→fail): 1\n   - x.eval.ts > ${name}  lifetime 10/11 91%\n`);
  const back = compare(`${name} B`, `${name} A`);
  expect(back).toContain("(z-1 vs m-1)");
  expect(back).toContain("lifetime 1/1 100% [different models: z-1 vs m-1]");
});

test("flips at the same model, at another and at one not known are told apart, whatever the order of the rows", () => {
  const said = [false, true].map((reversed) => {
    const name = `three states ${reversed}`;
    const run = (id: string, outcome: boolean, models: Record<string, string | undefined>) =>
      Object.entries(models).map(([label, model]) => ({ ...series(`${name} ${label}`, "z-1", outcome)[0], run_id: `${name} ${id}`, model }));
    const rows = [
      ...["other", "same", "unnamed"].flatMap((label) => series(`${name} ${label}`, "z-1", true)),
      ...run("A", true, { other: "m-1", same: "z-1", unnamed: undefined }),
      ...run("B", false, { same: "z-1", unnamed: "z-1", other: "z-1" }),
    ];
    write("records", ...(reversed ? rows.reverse() : rows));
    return compare(`${name} A`, `${name} B`).replaceAll(name, "3");
  });
  expect(said[1]).toBe(said[0]);
  expect(said[0]).toMatch(/different models for 1 of 3 shared case\(s\) \(m-1 vs z-1\)\..*\n {3}~ x\.eval\.ts > 3 other\nwarning/);
  expect(said[0]).toMatch(/could not be established for 1 of 3 shared case\(s\) \(not recorded vs z-1\)\..*\n {3}~ x\.eval\.ts > 3 unnamed\n\n/);
  expect(said[0]).toContain(
    "regressed (pass→fail): 3\n" +
      "   - x.eval.ts > 3 other  lifetime 10/11 91% [different models: m-1 vs z-1]\n" +
      "   - x.eval.ts > 3 same  lifetime 11/12 92%\n" +
      "   - x.eval.ts > 3 unnamed  lifetime 10/11 91% [model unconfirmed: not recorded vs z-1]\n",
  );
});

test("two cases of one file name and label are told apart in the warnings and at their flips", () => {
  const [name, tests] = ["same name", { p: "plugins/p/x.eval.ts > skill:p", q: "plugins/q/x.eval.ts > skill:q" }];
  const run = (id: string, outcome: boolean, models: { p?: string; q?: string }) =>
    (["p", "q"] as const).map((t) => ({ ...series(name, "", outcome)[0], run_id: `${name} ${id}`, model: models[t], nodeid: `E:/repo/evals/${tests[t]} > ${name}` }));
  const [both, moved] = [{ p: "m-1", q: "m-1" }, { p: "m-1", q: "z-1" }];
  const runs = {
    A: run("A", true, both), P: run("P", false, { p: "z-1", q: "m-1" }), Q: run("Q", false, moved), U: run("U", false, { p: "z-1" }),
    calmP: run("calmP", true, { p: "z-1", q: "m-1" }), calmQ: run("calmQ", true, moved), // the same without a flip
  };
  const said = [false, true].map((reversed) => {
    write("records", ...Object.values(runs).flatMap((rows) => (reversed ? [...rows].reverse() : rows)).map((r) => ({ ...r, run_id: `${r.run_id} ${reversed}` })));
    return ["P", "Q", "U", "calmP", "calmQ"].map((id) => compare(`${name} A ${reversed}`, `${name} ${id} ${reversed}`).replaceAll(` ${reversed}`, "").replaceAll(`${name} ${id}`, "run"));
  });
  // The lifetime counts what the ledger holds by then, which is more in the second round.
  const lines = said.map((texts) => texts.map((s) => s.replace(/lifetime \S+ \S+/g, "lifetime")));
  expect(lines[1]).toEqual(lines[0]);
  const [p, q, unknown, calmP, calmQ] = lines[0];
  expect(p).toContain("1 of 2 shared case(s) (m-1 vs z-1). Model differences");
  expect(p).toContain("\n   ~ x.eval.ts > skill:p > same name\n");
  expect(p).toContain("   - x.eval.ts > skill:p > same name  lifetime [different models: m-1 vs z-1]\n   - x.eval.ts > skill:q > same name  lifetime\n");
  expect(q).toContain("\n   ~ x.eval.ts > skill:q > same name\n");
  expect(q).toContain("   - x.eval.ts > skill:p > same name  lifetime\n   - x.eval.ts > skill:q > same name  lifetime [different models: m-1 vs z-1]\n");
  expect(calmP).toContain("\n   ~ x.eval.ts > skill:p > same name\n");
  expect(calmQ).toBe(calmP.replace("~ x.eval.ts > skill:p", "~ x.eval.ts > skill:q")); // the name is all that tells them apart
  expect(unknown).toMatch(/different models for 1 of 2 .*\n {3}~ x\.eval\.ts > skill:p > same name\n.*could not be established for 1 of 2 .*\n {3}~ x\.eval\.ts > skill:q > same name\n/);
  expect(unknown).toContain("skill:p > same name  lifetime [different models: m-1 vs z-1]\n   - x.eval.ts > skill:q > same name  lifetime [model unconfirmed: m-1 vs not recorded]\n");
});

test("another model is said also when nothing flipped, and runs that share no result have no flips to speak of", () => {
  const name = "no flip";
  const row = series(name, "m-1", true)[0];
  const elsewhere = { ...row, model: "z-1", nodeid: `${row.nodeid} other` };
  write("records", { ...row, run_id: `${name} A` }, { ...row, run_id: `${name} B`, model: "z-1" }, { ...elsewhere, run_id: `${name} C` });
  write("records", { ...row, run_id: `${name} D`, outcome: undefined, judge_error: "no reply" }, { ...elsewhere, run_id: `${name} D` });
  const said = compare(`${name} A`, `${name} B`);
  expect(said).toContain("warning: different models for 1 of 1 shared case(s) (m-1 vs z-1).");
  expect(said).toContain("(no flips between these runs)");
  for (const [a, b] of [["A", "C"], ["C", "A"], ["A", "D"], ["D", "A"]]) {
    const apart = compare(`${name} ${a}`, `${name} ${b}`);
    expect(apart).toContain("note: no case has a result in both runs, so nothing is compared here.");
    expect(apart).not.toMatch(/warning:|no flips/);
  }
});

const [REFS, ALONE] = [{ skill_refs: true, skill_ref_files: 3 }, { skill_refs: false, skill_ref_files: 3 }];

test("a flip is judged by the runs with the payload of its own row", () => {
  const name = "two kinds";
  const [refs, alone] = [series(name, "m-1", false, REFS), series(name, "m-1", true, ALONE).map((r) => ({ ...r, run_id: `${r.run_id} alone` }))];
  write("records", ...refs, ...alone, { ...alone[0], run_id: `${name} alone B`, outcome: false }, { ...refs[0], run_id: `${name} B`, outcome: true });
  const same = compare(`${name} 9 alone`, `${name} alone B`);
  expect(same).toMatch(/regressed \(pass→fail\): 1\n.* lifetime 10\/11 91%\n/);
  expect(same).not.toContain("payload");
  expect(compare(`${name} 9`, `${name} B`)).toMatch(/improved \(fail→pass\): 1\n.* lifetime 1\/11 9%\n/);
  // From one to the other it stays the flip it was, by the norm of the second row, and says what else changed.
  const across = compare(`${name} B`, `${name} alone B`);
  expect(across).toContain("warning: different skill payloads for 1 of 1 shared case(s) (with references vs SKILL.md alone).");
  expect(across).toMatch(/regressed \(pass→fail\): 1\n.* lifetime 10\/11 91%.* \[different payloads: with references vs SKILL\.md alone\]\n/);
});

test("a flip of a row that proves no payload has no norm to be judged by", () => {
  const name = "nothing proven";
  const rows = series(name, "m-1", true, { skill_refs: undefined, dirty: true });
  write("records", ...rows, { ...rows[0], run_id: `${name} B`, outcome: false });
  const said = compare(`${name} 9`, `${name} B`);
  expect(said).toContain("warning: the skill payload could not be established for 1 of 1 shared case(s) (not recorded vs not recorded). Payload comparability is unconfirmed.");
  expect(said).toContain("regressed (pass→fail): 0");
  expect(said).toMatch(/lifetime 0\/1 0% .*\[payload unconfirmed: not recorded vs not recorded\]/);
});

test("a flip of such a row is judged by the runs of a skill without references, which fit it whatever it was", () => {
  const name = "fits either";
  const rows = series(name, "m-1", true, { skill_refs: false, skill_ref_files: 0 });
  write("records", ...rows, { ...rows[0], run_id: `${name} B`, outcome: false, skill_refs: undefined, skill_ref_files: undefined });
  const said = compare(`${name} 9`, `${name} B`);
  expect(said).toMatch(/regressed \(pass→fail\): 1\n.* lifetime 10\/11 91%\n/);
  expect(said).not.toContain("payload");
});

test("another payload is said of the cases that have it, also without a flip, and not of what the runs do not share", () => {
  const name = "one of two";
  const row = (run: string, label: string, over: object) => ({ ...series(label, "m-1", true, over)[0], run_id: `${name} ${run}` });
  write("records", row("A", "c", ALONE), row("A", "d", REFS), row("B", "c", ALONE), row("C", "c", ALONE), row("C", "d", ALONE));
  expect(compare(`${name} A`, `${name} B`)).not.toContain("payload");
  const said = compare(`${name} A`, `${name} C`);
  expect(said).toContain("warning: different skill payloads for 1 of 2 shared case(s) (with references vs SKILL.md alone).");
  expect(said).toMatch(/cannot be isolated\.\n {3}~ x\.eval\.ts > d\n/);
  expect(said).toContain("(no flips between these runs)");
});

/** The flips by the heading they stand under, in the order of the output. None may stand under no heading, and each heading has to count its own. */
const groups = (said: string): Record<string, string[]> => {
  const [found, counts, astray] = [{} as Record<string, string[]>, {} as Record<string, number>, [] as string[]];
  let group = "";
  for (const line of said.split("\n")) {
    const head = /^(improved|regressed|not enough history|within known variance)\b[^:]*: (\d+)/.exec(line);
    if (head) {
      group = head[1];
      if (found[group]) astray.push(line); // a second heading of one name
      [found[group], counts[group]] = [[], Number(head[2])];
    } else if (/^ {3}[+-] /.test(line)) (found[group] ?? astray).push(line.trim());
    else if (/^\S/.test(line)) group = "";
  }
  expect(astray).toEqual([]);
  expect(Object.fromEntries(Object.entries(found).map(([g, lines]) => [g, lines.length]))).toEqual(counts);
  return found;
};
const [THIN, KNOWN] = ["not enough history", "within known variance"];
const advice = (said: string) => said.match(/`pnpm eval:repeat <pattern>/g)?.length ?? 0; // another line names the command as well

/**
 * The rows of one case, written as P and F, "?" for one without a verdict. The last two are the results of `<runs> A` and
 * `<runs> B`; the ones before have runs of their own. `a` and `b` are what these two have beside `over`.
 */
const rowsOf = (runs: string, name: string, ends: string, { over = {}, a = {}, b = {} }: Record<string, object> = {}) =>
  [...ends].map((end, i) => {
    const left = ends.length - 1 - i; // 0 is B, 1 is A
    const verdict = end === "?" ? { outcome: false, ...(i % 2 ? { judge_error: "no reply" } : { measurement_error: "refused" }) } : { outcome: end === "P" };
    const row = { ...series(name, "z-1", true)[0], run_id: `${runs} ${["B", "A"][left] ?? i}`, ...verdict };
    return { ...row, ...over, ...(left === 1 ? a : left === 0 ? b : {}) };
  });
const mirrored = (ends: string) => ends.replace(/[PF]/g, (end) => (end === "P" ? "F" : "P"));

test.each([["a fail", "-", (s: string) => s], ["a pass", "+", mirrored]])("nine rows are not enough history and ten are, for %s", (what, sign, turned) => {
  const place = (name: string, ends: string) => {
    write("records", ...rowsOf(`${what}, ${name}`, `${what}, ${name}`, turned(ends)));
    const said = compare(`${what}, ${name} A`, `${what}, ${name} B`);
    const filled = Object.entries(groups(said)).filter(([, lines]) => lines.length);
    expect(filled).toEqual([[expect.any(String), [expect.stringContaining(`${sign} x.eval.ts > ${what}, ${name}  lifetime `)]]]);
    const [group] = filled[0];
    if (group === THIN) expect(said).toContain("fewer than 10 comparable scored rows");
    return group;
  };
  expect(place("alone among 9", "PPPPPPPPF")).toBe(THIN);
  expect(place("alone among 10", "PPPPPPPPPF")).toBe(sign === "-" ? "regressed" : "improved");
  expect(place("mixed, 9", "FFFPPPFPF")).toBe(THIN);
  expect(place("mixed, 10", "FFFFPPPFPF")).toBe(KNOWN);
  // Thirteen rows, but only those with a verdict count.
  expect(place("9 of 13", "P??P??PPPPPPF")).toBe(THIN);
  expect(place("10 of 14", "P??P??PPPPPPPF")).toBe(sign === "-" ? "regressed" : "improved");
});

test("every flip stands once in its own group, with its sign, name, lifetime and marks", () => {
  const unlisted = (name: string) => ({ over: { nodeid: `E:/repo/evals/${FILE} > agent:x > ${name}` } }); // no list of skills on record, so it compares with nothing
  const broke = { error_subtype: "error" }; // as before 2026-12-26: a technical failure that is a FAIL
  const cases: [name: string, ends: string, more?: Record<string, object>][] = [
    // Not in the order in which they are printed.
    ["t alone, a pass", "FFFFFFFFFP"],
    ["s alone, a fail", "PPPPPPPPPF"],
    ["r steady", "PPPPPPPPPPP"],
    ["q mixed", "PPPPFFFFPF"],
    ["p other payload", "PPPPPFFFFFPF", { over: ALONE, a: REFS }],
    ["o broke", "PPPPPPPPPPF", { a: { model: "m-1" }, b: broke }],
    ["n as usual", "PPPPPPPPPFP"],
    ["m two marks", "PPPF", { over: ALONE, a: { ...REFS, model: "m-1" } }],
    ["l mixed, nine", "PPPFFFFFP"],
    ["k alone, nine", "PPPPPPPPF"],
    ["c no norm, broke", "PPPPPPPPPPPF", { ...unlisted("c no norm, broke"), b: broke }],
    ["b no norm, a pass", "FFFFFFFFFFFP", unlisted("b no norm, a pass")],
    ["a no norm, a fail", "PPPPPPPPPPPF", unlisted("a no norm, a fail")],
  ];
  for (const [name, ends, more] of cases) write("records", ...rowsOf("mixed", name, ends, more));
  const said = compare("mixed A", "mixed B");
  const line = (sign: string, name: string, rest: string) => `${sign} x.eval.ts > ${name}  lifetime ${rest}`;
  const [none, session] = ["unknown, no comparable rows", "[session errored, not a bad answer]"];
  const [model, payload] = ["[different models: m-1 vs z-1]", "[different payloads: with references vs SKILL.md alone]"];
  const noList = "[skill environment unconfirmed: unrecorded vs unrecorded]";
  const found = groups(said);
  expect(found).toEqual({
    improved: [line("+", "t alone, a pass", "1/10 10%")],
    regressed: [line("-", "s alone, a fail", "9/10 90%")],
    [THIN]: [
      line("-", "a no norm, a fail", `${none} ${noList}`),
      line("+", "b no norm, a pass", `${none} ${noList}`),
      line("-", "c no norm, broke", `${none} ${session} ${noList}`),
      line("-", "k alone, nine", "8/9 89%"),
      line("+", "l mixed, nine", "4/9 44%"),
      line("-", "m two marks", `2/3 67% ${model} ${payload}`),
    ],
    [KNOWN]: [
      line("+", "n as usual", "10/11 91%"),
      line("-", "o broke", `9/10 90% ${session} ${model}`),
      line("-", "p other payload", `5/11 45% ${payload}`),
      line("-", "q mixed", "5/10 50%"),
    ],
  });
  expect(Object.keys(found)).toEqual(["improved", "regressed", THIN, KNOWN]);
  expect(advice(said)).toBe(1);
  expect(said).not.toMatch(/not away from the norm|usual behaviour|no flips/);
});

test("the group is that of the norm of B, whatever norm A has", () => {
  for (const [name, a, b, mark] of [
    ["two models", { model: "m-1" }, { model: "z-1" }, "different models: m-1 vs z-1"],
    ["two payloads", REFS, ALONE, "different payloads: with references vs SKILL.md alone"],
  ] as const) {
    // Twelve rows under one condition, the last a lone pass, and four under the other, the last a lone fail.
    const [long, short] = [rowsOf(`${name} long`, name, "FFFFFFFFFFFP", { over: a }), rowsOf(`${name} short`, name, "PPPF", { over: b })];
    write("records", ...long, ...short);
    const [there, back] = [compare(`${name} long B`, `${name} short B`), compare(`${name} short B`, `${name} long B`)];
    expect(groups(there)).toEqual({ improved: [], regressed: [], [THIN]: [`- x.eval.ts > ${name}  lifetime 3/4 75% [${mark}]`] });
    expect(groups(back)).toEqual({ improved: [`+ x.eval.ts > ${name}  lifetime 1/12 8% [${mark.replace(/: (.*) vs (.*)/, ": $2 vs $1")}]`], regressed: [] });
  }
});

test("a group without a flip is not printed, and the advice stands once beside those that are", () => {
  const [thin, known, news, calm] = ["PPF", "PFPFPFPFPF", "PPPPPPPPPPF", "PP"];
  const look = (runs: string, ...cases: string[]) => {
    cases.forEach((ends, i) => write("records", ...rowsOf(runs, `${runs} case ${i}`, ends)));
    const said = compare(`${runs} A`, `${runs} B`);
    return [...Object.entries(groups(said)).map(([group, lines]) => `${group} ${lines.length}`), `advice ${advice(said)}`, ...(said.includes("(no flips between these runs)") ? ["no flips"] : [])];
  };
  expect(look("only thin", thin, calm)).toEqual(["improved 0", "regressed 0", `${THIN} 1`, "advice 1"]);
  expect(look("only known", known, calm)).toEqual(["improved 0", "regressed 0", `${KNOWN} 1`, "advice 1"]);
  expect(look("both", known, thin)).toEqual(["improved 0", "regressed 0", `${THIN} 1`, `${KNOWN} 1`, "advice 1"]);
  expect(look("only news", news, calm)).toEqual(["improved 0", "regressed 1", "advice 0"]);
  expect(look("no flip at all", calm)).toEqual(["improved 0", "regressed 0", "advice 0", "no flips"]);
  write("records", ...rowsOf("nothing shared", "in A alone", "PP").slice(0, 1), { ...rowsOf("nothing shared", "in B alone", "PP")[1] });
  expect(look("nothing shared")).toEqual(["improved 0", "regressed 0", "advice 0"]);
});

/** A row of the workflow or agent tier, with a confirmed list of skills. */
const listed = (tier: string, name: string, over: object = {}) =>
  ({ nodeid: `E:/repo/evals/${FILE} > ${tier}:x > ${name}`, session_id: "s", skill_source: "plugins", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "aaa", ...over });
const REAL = { agent_run: "subagent", cli_version: "2.1.211", model_used: "z-1", effort: "high", effort_used: "high" };
const INJECTED = { agent_run: undefined, cli_version: undefined, model_used: undefined, effort_used: undefined };

test("another way to run the agent is called that at a regression, and the regression stays one", () => {
  const name = "run mode";
  const rows = rowsOf(name, name, "PPPPPPPPPPPF", { over: listed("agent", name, REAL), a: { ...INJECTED, git_sha: "aaaaaaa" }, b: { git_sha: "bbbbbbb" } });
  write("records", ...rows);
  expect(compare(`${name} A`, `${name} B`)).toContain(
    `A ${name} A  sha aaaaaaa  z-1
B ${name} B  sha bbbbbbb  z-1
warning: different agent runs for 1 of 1 shared case(s) (injected vs subagent, CLI 2.1.211). How the agent was run may affect these results; the effect of the evaluated change cannot be isolated.

improved (fail→pass): 0
regressed (pass→fail): 1
   - x.eval.ts > ${name}  lifetime 10/11 91% [different agent runs: injected vs subagent, CLI 2.1.211]
`,
  );
});

// The line itself, in every group and with both signs where a group has both. A never counts for B here.
test.each<[group: string, ends: string, start: string]>([
  ["improved", "FFFFFFFFFFP", "+ x.eval.ts > NAME  lifetime 1/10 10%"],
  ["regressed", "PPPPPPPPPPF", "- x.eval.ts > NAME  lifetime 9/10 90%"],
  [KNOWN, "PPPPFFFFFFP", "+ x.eval.ts > NAME  lifetime 5/10 50%"],
  [KNOWN, "PPPPPFFFFPF", "- x.eval.ts > NAME  lifetime 5/10 50%"],
  [THIN, "PFFP", "+ x.eval.ts > NAME  lifetime 2/3 67%"],
  [THIN, "PFPF", "- x.eval.ts > NAME  lifetime 1/3 33%"],
])("the line of a flip has every mark of its case: %s, %s", (group, ends, start) => {
  const look = (kind: string, a: object) => {
    const name = `${kind} ${group} ${ends}`;
    write("records", ...rowsOf(name, name, ends, { over: listed("agent", name, REAL), a }));
    const found = groups(compare(`${name} A`, `${name} B`));
    expect(Object.entries(found).filter(([, lines]) => lines.length).map(([g]) => g)).toEqual([group]);
    return [found[group], start.replace("NAME", name)] as const;
  };
  const [other, line] = look("other", { ...INJECTED, model: "m-1", effort: "low", config: "baseline", skill_listing_mode: "cli", skill_listing_visibility: "partial", skill_listing_id: "bbb" });
  expect(other).toEqual([
    `${line} [different models: m-1 vs z-1] [different requested effort: low vs high, reported high] [different configurations: baseline vs candidate] ` +
      "[different agent runs: injected vs subagent, CLI 2.1.211] [different skill environments: plugins/cli/partial#bbb vs plugins/complete#aaa]",
  ]);
  const [open, line_] = look("open", { ...REAL, model_used: undefined, model: undefined, effort: undefined, effort_used: undefined, config: undefined, cli_version: undefined, session_id: undefined, skill_source: undefined });
  expect(open).toEqual([
    `${line_} [model unconfirmed: not recorded vs z-1] [effort unconfirmed: default vs high, reported high] [configuration unconfirmed: not recorded vs candidate] ` +
      "[agent run unconfirmed: subagent, CLI not recorded vs subagent, CLI 2.1.211] [skill environment unconfirmed: unrecorded vs plugins/complete#aaa]",
  ]);
});

test("two incomplete lists stand in the order of the runs at the flip, from either side", () => {
  const name = "two lists";
  const partial = { skill_source: "project", skill_listing_mode: "cli", skill_listing_visibility: "partial" };
  write("records", ...rowsOf(name, name, "PF", { over: listed("workflow", name, partial), b: { skill_listing_id: "bbb" } }));
  const flip = (...ids: string[]) => groups(compare(...ids.map((id) => `${name} ${id}`)))[THIN];
  expect(flip("A", "B")).toEqual([`- x.eval.ts > ${name}  lifetime 0/1 0% [different skill environments: project/cli/partial#aaa vs project/cli/partial#bbb]`]);
  expect(flip("B", "A")).toEqual([`+ x.eval.ts > ${name}  lifetime 1/1 100% [different skill environments: project/cli/partial#bbb vs project/cli/partial#aaa]`]);
});

test("each flip has the marks of its own case, beside one without any", () => {
  const runs = "side by side";
  write("records",
    ...rowsOf(runs, "effort asked", "PF", { a: { effort: "high" }, b: { effort: "low" } }),
    ...rowsOf(runs, "effort not asked", "PF", { b: { effort: "low" } }),
    ...rowsOf(runs, "other config", "PF", { a: { config: "baseline" } }),
    ...rowsOf(runs, "same", "PF"),
  );
  const said = compare(`${runs} A`, `${runs} B`);
  expect(said).toContain(`warning: different requested effort for 1 of 4 shared case(s) (high vs low). The levels that ran are not confirmed on both sides; the effect of the evaluated change cannot be isolated.
   ~ x.eval.ts > effort asked
warning: the reasoning effort could not be established for 1 of 4 shared case(s) (default vs low). Effort comparability is unconfirmed.
   ~ x.eval.ts > effort not asked
warning: different configurations for 1 of 4 shared case(s) (baseline vs candidate). The configuration may affect these results; the effect of the evaluated change cannot be isolated.
   ~ x.eval.ts > other config

`);
  expect(groups(said)[THIN]).toEqual([
    "- x.eval.ts > effort asked  lifetime 0/1 0% [different requested effort: high vs low]",
    "- x.eval.ts > effort not asked  lifetime 0/1 0% [effort unconfirmed: default vs low]",
    "- x.eval.ts > other config  lifetime 0/1 0% [different configurations: baseline vs candidate]",
    "- x.eval.ts > same  lifetime 1/2 50%",
  ]);
});

test("one commit is said of the runs and beside their plugins, and nothing where the runs share no result", () => {
  const name = "one commit";
  const [sha, note] = [{ git_sha: "abc1234" }, "note: Both runs record the same Git SHA."];
  const look = (id: string, a: object, b: object) => {
    write("records", ...rowsOf(`${name} ${id}`, name, "PP", { over: sha, a, b }));
    return compare(`${name} ${id} A`, `${name} ${id} B`);
  };
  const other = look("plugins", { plugins_digest: "p1" }, { plugins_digest: "p2", dirty: true });
  expect(other).toContain(`\nplugins under test: p1 vs p2\n${note} Run B reports uncommitted changes.\n\nimproved`);
  expect(look("unnamed", { plugins_digest: "p1" }, {})).toContain(`\nplugins under test: p1 vs not recorded\n${note} Neither run reports uncommitted changes.\n`);
  expect(look("same", {}, {})).not.toMatch(/plugins under test|warning:|noise|version/);
  const apart = look("apart", { nodeid: "E:/repo/evals/y > skill:x > y", effort: "high" }, { config: "baseline" });
  expect(apart).toContain("nothing is compared here");
  expect(apart).not.toMatch(/Git SHA|warning:/);
  // Several revisions in one run, written in another order.
  const beside = (id: string, plugins_digest: string) => ({ ...rowsOf(`${name} ${id}`, "beside", "P", { over: { ...sha, plugins_digest } })[0] });
  write("records", { ...beside("x", "p2"), run_id: `${name} several A` }, { ...beside("x", "p1"), run_id: `${name} several B` });
  expect(look("several", { plugins_digest: "p1" }, { plugins_digest: "p2" })).not.toContain("plugins under test");
});
