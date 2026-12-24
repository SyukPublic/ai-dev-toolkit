/** What may be said of a case without a score: what the ledgers prove, by its name, and the rest as not known. */

import { posix, win32 } from "node:path";
import { describe, expect, test } from "vitest";
import { EVALS_DIR } from "../artifacts/paths.js";
import type { EvalRecord } from "./stats.js";
import { historyKey, recordKey, unscored, type HistoryRow, type Unscored } from "./unscored.js";

const CASE = "plugins/p/x.eval.ts > skill:x > does it";
const rec = (over: Partial<EvalRecord> = {}) =>
  ({ run_id: "r", invocation_id: "i", history: true, nodeid: `${EVALS_DIR}/${CASE}`, label: "l", outcome: true, ...over }) as EvalRecord;
const seen = (over: Partial<HistoryRow> = {}): HistoryRow =>
  ({ run_id: "r", invocation_id: "i", git_sha: "s", nodeid: CASE, outcome: "fail", leaves_record: true, ...over });
/** Only what was said. */
const said = (rows: EvalRecord[], history: HistoryRow[]) =>
  Object.fromEntries(Object.entries(unscored(rows, history) satisfies Unscored).filter(([, v]) => Object.keys(v).length));

test("failed without a record: announced one, failed, and left none in the same process", () => {
  expect(said([], [seen()])).toEqual({ failed: [CASE] });
  // Recorded by another process under the same name of the run: this one's is still missing.
  expect(said([rec({ invocation_id: "j", history: false })], [seen()]).failed).toEqual([CASE]);
});

test("a recorded case is accounted for, whatever vitest made of it", () => {
  expect(said([rec()], [seen()])).toEqual({});
  expect(said([rec({ nodeid: `${EVALS_DIR}/plugins/p/x.eval.ts > skill:y > does it` })], [seen()]).failed).toEqual([CASE]);
});

test("a failed judge is a record", () => {
  expect(said([rec({ judge_error: "no JSON" })], [seen()])).toEqual({ judge: [rec().nodeid] });
});

test("skipped, never started and unannounced are something else", () => {
  expect(said([], [seen({ outcome: "skip" })])).toEqual({ skipped: [CASE] });
  expect(said([], [seen({ outcome: "todo" })])).toEqual({ skipped: [CASE] });
  expect(said([], [seen({ outcome: "pass", leaves_record: undefined })])).toEqual({}); // none by design
  for (const over of [{ outcome: "none" }, { leaves_record: undefined }, { outcome: "pass" }] as const) {
    expect(Object.values(unscored([], [seen(over)]).unclear)).toEqual([[CASE]]);
    expect(unscored([], [seen(over)]).failed).toEqual([]);
  }
});

test("two tests of one name and one record: not known which of them it is", () => {
  const u = said([rec()], [seen(), seen({ outcome: "pass" })]);
  expect(Object.keys(u)).toEqual(["unclear"]);
  expect(said([rec(), rec()], [seen(), seen()])).toEqual({});
});

test("rows without the id of their process prove nothing, whatever their run id looks like", () => {
  const old = { invocation_id: undefined };
  for (const run_id of ["20261224T125036", "mine", "20261224T125036-3f9a1c82d7e04b65"]) {
    expect(said([], [seen({ ...old, run_id })])).toEqual({ unknown: [expect.stringContaining("older rows")] });
  }
  expect(Object.keys(said([rec(old)], [seen(old)]))).toEqual(["unknown"]);
  // Nor beside rows that have it, under one name of the run.
  expect(Object.keys(said([rec()], [seen(), seen({ ...old, nodeid: `${CASE} too` })]))).toEqual(["unknown"]);
});

test("no history: by the choice of the reporters, or because vitest did not finish", () => {
  expect(said([rec({ history: false })], [])).toEqual({ unknown: [expect.stringContaining("without the history reporter")] });
  expect(said([rec()], [])).toEqual({ unknown: [expect.stringContaining("did not get to the end")] });
});

test("the unit tests in the history are no cases", () => {
  expect(said([], [seen({ nodeid: "src/a.test.ts > x", outcome: "none" })])).toEqual({});
});

// The drive Windows would put a path without one on, so that such a path really leads into this evals/.
const DRIVE = /^[a-z]:/i.exec(process.cwd())?.[0].toUpperCase() ?? "E:";
describe.each([
  { system: "Windows", p: win32, evals: `${DRIVE}\\repo\\evals`, files: [`${DRIVE}\\repo\\evals\\plugins\\p\\x.eval.ts`, `${DRIVE.toLowerCase()}/repo/evals/plugins/p/x.eval.ts`],
    foreign: ["/repo/evals/plugins/p/x.eval.ts", "/mnt/e/repo/evals/plugins/p/x.eval.ts"] },
  { system: "Linux", p: posix, evals: "/repo/evals", files: ["/repo/evals/plugins/p/x.eval.ts"],
    foreign: ["E:\\repo\\evals\\plugins\\p\\x.eval.ts", "E:/repo/evals/plugins/p/x.eval.ts", "\\\\host\\repo\\evals\\plugins\\p\\x.eval.ts", "//repo/evals/plugins/p/x.eval.ts"] },
])("which record is of which test, on $system", ({ p, evals, files, foreign }) => {
  const FILE = "plugins/p/x.eval.ts";
  const diagnose = (recorded: string[], history: string[]) =>
    unscored(recorded.map((nodeid) => rec({ nodeid })), history.map((nodeid) => seen({ nodeid })), (n) => recordKey(n, evals, p));

  test("the absolute path of a record and the relative one of the history are one file", () => {
    for (const file of files) {
      expect(recordKey(`${file} > s > a \\ b`, evals, p)).toBe(`${FILE} > s > a \\ b`);
      expect(diagnose([`${file} > s > a`], [`${FILE} > s > a`]).failed).toEqual([]);
    }
  });

  test("a slash and a backslash in the name of a case are two cases", () => {
    const [one, two] = ["dir/file", "dir\\file"].map((name) => `skill:one > ${name}`);
    expect(diagnose([`${files[0]} > ${one}`], [`${FILE} > ${one}`, `${FILE} > ${two}`]).failed).toEqual([`${FILE} > ${two}`]);
  });

  test("a file whose path only ends like it is another file", () => {
    const other = p.join(evals, "other", FILE);
    expect(diagnose([`${other} > s > a`], [`${FILE} > s > a`]).failed).toEqual([`${FILE} > s > a`]);
    expect(diagnose([`${other} > s > a`], [`other/${FILE} > s > a`]).failed).toEqual([]);
  });

  test("a ledger of another checkout is not matched, and nothing is claimed of its cases", () => {
    const u = diagnose([`${p.join(evals, "..", "..", "copy", "evals", FILE)} > s > a`], [`${FILE} > s > a`, `${FILE} > s > b`]);
    expect(u).toMatchObject({ failed: [], unclear: {}, unknown: [expect.stringContaining("another checkout")] });
  });

  test("a ledger written on the other system is not matched either, although the ends of the paths are equal", () => {
    for (const file of foreign) {
      expect(recordKey(`${file} > s > a`, evals, p), file).toBeUndefined();
      const u = diagnose([`${file} > s > a`], [`${FILE} > s > a`, `${FILE} > s > b`]);
      expect(u, file).toMatchObject({ failed: [], unclear: {}, skipped: [], unknown: [expect.stringContaining("another system")] });
    }
  });
});

test("the history has relative paths with forward slashes, and nothing else is taken for one", () => {
  expect(historyKey("plugins/p/x.eval.ts > s > a \\ b")).toBe("plugins/p/x.eval.ts > s > a \\ b");
  for (const file of ["/repo/evals/x.eval.ts", "E:/repo/evals/x.eval.ts", "E:\\repo\\x.eval.ts", "../other/x.eval.ts"]) {
    expect(historyKey(`${file} > a`), file).toBeUndefined();
    expect(unscored([], [seen({ nodeid: `${file} > a` })])).toMatchObject({ failed: [], unknown: [expect.any(String)] });
  }
});

test("on Linux a backslash is part of a file name, and another drive of Windows is outside", () => {
  expect(recordKey("/repo/evals/a\\b.eval.ts > x", "/repo/evals", posix)).toBe("a\\b.eval.ts > x");
  expect(recordKey("D:/repo/evals/a.eval.ts > x", "E:\\repo\\evals", win32)).toBeUndefined();
});
