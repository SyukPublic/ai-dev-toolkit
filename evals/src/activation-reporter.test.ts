/** What the end-of-run summary says of a case's history: only runs that are known to be like this one. */

import { afterEach, expect, test, vi } from "vitest";
import { EVAL_ACTIVATION_MODEL } from "./config.js";
import type { EvalRecord } from "./records/stats.js";
import { currentInvocationId } from "./run-id.js";

const ledger = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("./records/stats.js", async (original) => ({
  ...(await original<typeof import("./records/stats.js")>()),
  loadRecords: () => ledger.rows,
}));
const { default: ActivationReporter } = await import("./activation-reporter.js");

const row = (over: Partial<EvalRecord>) => ({
  model: EVAL_ACTIVATION_MODEL, nodeid: "f > workflow:x trigger > case", label: "case", outcome: false,
  case_kind: "activation", skill: "s", should_activate: true, activated: false,
  skill_source: "project", skill_listing_mode: "full", skill_listing_visibility: "complete", skill_listing_id: "aaa", skill_described: true,
  ...over,
});
const mine = (over: Partial<EvalRecord> = {}) => row({ invocation_id: currentInvocationId(), ...over });
const summary = (...rows: unknown[]): string => {
  ledger.rows = rows;
  const said: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void said.push(String(line).replace(/\x1b\[[0-9;]*m/g, "")));
  new ActivationReporter().onFinished();
  return said.join("\n");
};
afterEach(() => void vi.restoreAllMocks());

test("runs of the same confirmed list are the history, the others are counted apart", () => {
  const out = summary(row({ activated: true }), row({ skill_listing_id: "bbb" }), mine());
  expect(out).toContain("project/complete#aaa+target): 1/2 50%");
  expect(out).toContain("1 other recorded run(s) not counted");
});

test("a run without a confirmed list has no history, also with runs that look just like it", () => {
  const unknown = { skill_listing_visibility: "unknown", skill_described: undefined } as const;
  const out = summary(row({ ...unknown, activated: true }), row(unknown), mine(unknown));
  expect(out).not.toContain("all recorded");
  expect(out).toContain("2 other recorded run(s) not counted"); // and not this run itself
});

test("a row that another process wrote in the meantime is history and not of this run", () => {
  const out = summary(mine(), row({ invocation_id: "another", activated: true }));
  expect(out).toContain("0/1   0% engaged");
  expect(out).toContain("+target): 1/2 50%");
});
