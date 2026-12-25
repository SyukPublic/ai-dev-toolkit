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
  const unit = seen({ nodeid: "src/a.test.ts > x", outcome: "none" });
  expect(said([], [unit])).toEqual({});
  expect(said([rec({ nodeid: `${EVALS_DIR}/${unit.nodeid}` })], [unit, seen()])).toEqual({ failed: [CASE] }); // but files it ran
});

test("paths that do not match concern one process, and there only what matching would have said", () => {
  const bad = { invocation_id: "bad" };
  const unscoredRows = [rec({ ...bad, judge_error: "no JSON" }), rec({ ...bad, measurement_error: "the time was up", nodeid: `${rec().nodeid} b` })];
  const elsewhere = rec({ ...bad, nodeid: `${EVALS_DIR}/../copy/evals/${CASE}` });
  for (const [path, more, named] of [
    [`./${CASE}`, [], "./plugins/p/x.eval.ts"],
    ["p/x.eval.ts > skill:x > does it", [], "plugins/p/x.eval.ts"],
    [CASE, [elsewhere], "/copy/evals/plugins/p/x.eval.ts"],
  ] as const) {
    const history = [seen({ ...bad, nodeid: path }), seen({ ...bad, nodeid: `${path} skipped`, outcome: "skip" }), seen(), seen({ nodeid: `${CASE} too` })];
    expect(said([...unscoredRows, ...more, rec()], history), path).toEqual({
      judge: unscoredRows.map((r) => r.nodeid),
      skipped: [`${path} skipped`],
      failed: [`${CASE} too`], // of the other process
      unknown: [expect.stringMatching(/^bad has /)],
    });
    expect(unscored([...unscoredRows, ...more], history).unknown[0]).toContain(`${named}"`);
  }
});

test("a process without any record has lost its cases, whatever root vitest had", () => {
  const nodeid = "p/x.eval.ts > skill:x > does it";
  expect(said([], [seen({ nodeid })])).toEqual({ failed: [nodeid] });
});

/** Vitest writes none of these. Most of them could be meant for plugins/p/x.eval.ts. */
const NOT_PLAIN = [
  "./plugins/p/x.eval.ts", "plugins/./p/x.eval.ts", "plugins/d/../p/x.eval.ts", "plugins//p/x.eval.ts",
  "../x.eval.ts", "../other/x.eval.ts", "plugins/../../x.eval.ts", "E:plugins/p/x.eval.ts", "e:x.eval.ts",
  "plugins\\p\\x.eval.ts", "plugins/p\\x.eval.ts", ".\\plugins\\p\\x.eval.ts", "..\\x.eval.ts", "plugins/d/..\\p/x.eval.ts",
  "/repo/evals/plugins/p/x.eval.ts", "//host/x.eval.ts", "E:/repo/evals/plugins/p/x.eval.ts", "E:\\repo\\x.eval.ts", "\\\\host\\x.eval.ts",
];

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
    // Vitest ran both and one left a record: the case of the other one is lost.
    expect(diagnose([`${other} > s > a`], [`${FILE} > s > a`, `other/${FILE} > s > a`])).toMatchObject({ failed: [`${FILE} > s > a`], unknown: [] });
    expect(diagnose([`${files[0]} > s > a`], [`${FILE} > s > a`, `other/${FILE} > s > a`])).toMatchObject({ failed: [`other/${FILE} > s > a`], unknown: [] });
    expect(diagnose([`${other} > s > a`], [`other/${FILE} > s > a`]).failed).toEqual([]);
  });

  test("a record of a file that is not in the history: nothing is claimed, and the file is named", () => {
    const nothing = (file: string) => ({ failed: [], judge: [], skipped: [], unclear: {}, unknown: [expect.stringContaining(`"${file}"`)] });
    expect(diagnose([`${p.join(evals, "other", FILE)} > s > a`], [`${FILE} > s > a`])).toEqual(nothing(`other/${FILE}`));
    // As vitest writes it when it is started in evals/plugins.
    expect(diagnose([`${files[0]} > s > a`], ["p/x.eval.ts > s > a", "p/x.eval.ts > s > b"])).toEqual(nothing(FILE));
    // One of several is enough.
    expect(diagnose([`${files[0]} > s > a`, `${p.join(evals, "y.eval.ts")} > s > a`], [`${FILE} > s > a`, `${FILE} > s > b`])).toEqual(nothing("y.eval.ts"));
  });

  test("a path of the history that is not plain is neither matched nor made plain, and it is named", () => {
    for (const file of NOT_PLAIN) {
      expect(historyKey(`${file} > s > a`), file).toBeUndefined();
      for (const recorded of [[`${files[0]} > s > a`], []]) {
        // The plain rows beside it are of the same process, so nothing is said of them either.
        const u = diagnose(recorded, [`${FILE} > s > b`, `${file} > s > a`]);
        expect(u, file).toEqual({ failed: [], judge: [], skipped: [], unclear: {}, unknown: [expect.stringContaining(`"${file}"`)] });
      }
    }
  });

  test("a plain path stays as it is, and a case without a record is still found beside a recorded one", () => {
    for (const file of [FILE, "x.eval.ts", "..p/x.eval.ts", "p/.q/x.eval.ts", "p/.../x.eval.ts", "p q/E:x.eval.ts"]) {
      expect(historyKey(`${file} > s > a`)).toBe(`${file} > s > a`);
      expect(diagnose([`${p.join(evals, file)} > s > a`], [`${file} > s > a`, `${file} > s > b`]), file)
        .toMatchObject({ failed: [`${file} > s > b`], unclear: {}, unknown: [] });
    }
  });

  test("what would be no plain path is a name like any other in a suite or a test", () => {
    for (const name of ["./a", "a//b", "../a", "a/../b", "a\\b", "E:x", "E:/x", "/a"]) {
      const names = `${name} > ${name}`;
      expect(historyKey(`${FILE} > ${names}`)).toBe(`${FILE} > ${names}`);
      expect(diagnose([`${files[0]} > ${names}`], [`${FILE} > ${names}`]), name).toMatchObject({ failed: [], unknown: [] });
    }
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

test("on Linux a backslash is part of a file name, and another drive of Windows is outside", () => {
  expect(recordKey("/repo/evals/a\\b.eval.ts > x", "/repo/evals", posix)).toBe("a\\b.eval.ts > x");
  expect(recordKey("D:/repo/evals/a.eval.ts > x", "E:\\repo\\evals", win32)).toBeUndefined();
});
