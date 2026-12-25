/**
 * `eval:compare` beside a run that is still writing. The other process is made to finish exactly between the two reads,
 * so nothing here depends on timing: the first read of a ledger, whichever it is, is followed by its last writes.
 * And what the whole command says of one test whose rows were written under two drive letters, or that ran at several
 * models, configurations or effort levels.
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
  rows.forEach((r) => appendFileSync(join(dir, `${ledger}.jsonl`), `${JSON.stringify({ run_id: "r", invocation_id: "i", git_sha: "s", ...r })}\n`));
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
