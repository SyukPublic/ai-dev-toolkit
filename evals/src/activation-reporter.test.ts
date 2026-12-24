/** What the end-of-run summary says of a case's history: only runs that are known to be like this one. */

import { afterEach, expect, test, vi } from "vitest";
import { EVAL_ACTIVATION_MODEL } from "./config.js";
import type { EvalRecord } from "./records/stats.js";

const ledger = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("./records/stats.js", async (original) => ({
  ...(await original<typeof import("./records/stats.js")>()),
  recordCount: () => ledger.rows.length - 1, // the last row is of this run
  loadRecords: (since = 0) => ledger.rows.slice(since),
}));
const { default: ActivationReporter } = await import("./activation-reporter.js");

const row = (over: Partial<EvalRecord>) => ({
  model: EVAL_ACTIVATION_MODEL, nodeid: "f > workflow:x trigger > case", label: "case", outcome: false,
  case_kind: "activation", skill: "s", should_activate: true, activated: false,
  skill_source: "project", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "aaa", skill_described: true,
  ...over,
});
const summary = (...rows: unknown[]): string => {
  ledger.rows = rows;
  const said: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void said.push(String(line).replace(/\x1b\[[0-9;]*m/g, "")));
  const reporter = new ActivationReporter();
  reporter.onInit();
  reporter.onFinished();
  return said.join("\n");
};
afterEach(() => void vi.restoreAllMocks());

test("runs of the same confirmed list are the history, the others are counted apart", () => {
  const out = summary(row({ activated: true }), row({ skill_listing_id: "bbb" }), row({}));
  expect(out).toContain("project/complete#aaa+target): 1/2 50%");
  expect(out).toContain("1 other recorded run(s) not counted");
});

test("a run without a confirmed list has no history, also with runs that look just like it", () => {
  const unknown = { skill_listing_visibility: "unknown", skill_described: undefined } as const;
  const out = summary(row({ ...unknown, activated: true }), row(unknown), row(unknown));
  expect(out).not.toContain("all recorded");
  expect(out).toContain("2 other recorded run(s) not counted"); // and not this run itself
});
