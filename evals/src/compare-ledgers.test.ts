/**
 * `eval:compare` beside a run that is still writing. The other process is made to finish exactly between the two reads,
 * so nothing here depends on timing: the first read of a ledger, whichever it is, is followed by its last writes.
 * And what the whole command says of one test whose rows were written under two drive letters.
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
