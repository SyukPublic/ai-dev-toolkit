/** What the history ledger says of each test, from the task tree as vitest leaves it (measured on 2.1.9). */

import { expect, test } from "vitest";
import { historyRows, type TaskLike } from "./trend-reporter.js";

const t = (name: string, state?: string, more: Partial<TaskLike> = {}): TaskLike => ({ name, result: state ? { state } : undefined, ...more });
const file = (tasks: TaskLike[], more: Partial<TaskLike> = {}): TaskLike[] => [{ name: "x.eval.ts", tasks, ...more }];
const said = (...args: Parameters<typeof historyRows>) => historyRows(...args).map((r) => `${r.nodeid.split(" > ").slice(1).join("/")}: ${r.outcome}`);

test("one row per test, named with its suites; the suites have none", () => {
  const rows = historyRows(file([t("skill:x", "fail", { tasks: [t("a", "pass", { meta: { leavesRecord: true } }), t("b", "fail")] })]));
  expect(rows).toEqual([
    { nodeid: "x.eval.ts > skill:x > a", outcome: "pass", leaves_record: true },
    { nodeid: "x.eval.ts > skill:x > b", outcome: "fail" },
  ]);
});

test("a test that -t did not select is left out, one that it selected and that is skipped is not", () => {
  const tests = file([t("s", "pass", { tasks: [t("a one", undefined, { mode: "skip" }), t("a two", undefined, { mode: "todo" }), t("b", "skip"), t("a", "pass")] })]);
  expect(said(tests, /s a/)).toEqual(["s/a one: skip", "s/a two: todo", "s/a: pass"]);
  expect(said(tests)).toContain("s/b: skip");
});

test("a test that never started has no result, and that is not a skip", () => {
  const hook = t("s", "fail", { result: { state: "fail", errors: [{}] }, tasks: [t("a", "skip", { mode: "skip" })] });
  expect(said(file([hook]))).toEqual(["s/a: none"]);
  expect(said(file([t("a", "skip")], { result: { state: "fail", errors: [{}] } }))).toEqual(["a: none"]);
  expect(said(file([t("stopped", undefined, { mode: "run" })]))).toEqual(["stopped: none"]);
  expect(historyRows(file([], { result: { state: "fail" } }))).toEqual([{ nodeid: "x.eval.ts", outcome: "none" }]);
});
