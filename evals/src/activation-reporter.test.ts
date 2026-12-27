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

test("runs without a result are named and are in no rate: not measured, and refused by the model before the skill", () => {
  const lost = { activated: undefined, measurement_error: "the API gave no answer", error_subtype: "error" };
  const refused = { activated: undefined, error_subtype: "refusal" };
  const negative = { nodeid: "f > workflow:x trigger > negative", should_activate: false };
  const out = summary(
    row({ activated: true, outcome: true }), row(lost), row(refused),
    mine({ activated: true, outcome: true }), mine(lost), mine(refused),
    ...[lost, refused, lost].map((over) => mine({ ...negative, ...over })),
  );
  expect(out).toContain("1/1 100% engaged  s  (positive)\n      case\n      1 run(s) not measured");
  expect(out).toContain("all recorded (" + EVAL_ACTIVATION_MODEL + ", project/complete#aaa+target): 2/2 100%");
  expect(out).toMatch(/no result {2}s {2}\(negative[^]*2 run\(s\) not measured[^]*1 run\(s\) refused by the model/);
  expect(out).toContain("1/1 activation outcome(s) as intended this run (positives engaging, negatives staying out), 5 run(s) without a result");
  expect(out).not.toMatch(/other recorded run|never engaged|\b0%/);
});

test("runs that said and did nothing are named apart, are in no rate, and are counted at the end", () => {
  const silent = { activated: undefined, error_subtype: "empty_final_message" };
  const refused = { activated: undefined, error_subtype: "refusal" };
  const negative = { nodeid: "f > workflow:x trigger > negative", should_activate: false };
  const out = summary(mine({ activated: true, outcome: true }), mine(silent), mine(refused), mine({ ...negative, ...silent }), mine({ ...negative, ...silent, error_subtype: "max_output_tokens" }));
  expect(out).toContain("1/1 100% engaged  s  (positive)\n      case\n      1 run(s) refused by the model — a FAIL, and not known whether the skill would have engaged\n      1 run(s) said and did nothing — a FAIL, and not known");
  expect(out).toMatch(/no result {2}s {2}\(negative[^]*2 run\(s\) said and did nothing/);
  expect(out).toContain("1/1 activation outcome(s) as intended this run (positives engaging, negatives staying out), 4 run(s) without a result, 3 of them said and did nothing");
  // Alone they are neither a green summary nor a skill that never engages.
  const alone = summary(...Array.from({ length: 6 }, () => mine({ ...silent, indicative: true })));
  expect(alone).toContain("0/0 activation outcome(s) as intended this run (positives engaging, negatives staying out), 6 run(s) without a result, 6 of them said and did nothing");
  expect(alone).not.toContain("never engaged");
});

test("five refused runs are no skill that never engages", () => {
  const lost = { activated: undefined, measurement_error: "the API gave no answer", indicative: true };
  expect(summary(...Array.from({ length: 6 }, () => mine(lost)))).not.toContain("never engaged");
  expect(summary(...Array.from({ length: 6 }, () => mine({ indicative: true })))).toContain("never engaged"); // the control
  // Nor is one a miss of a skill that engages at other times, and there is nothing to say about a skill list it never got.
  const before = row({ activated: true, outcome: true });
  expect(summary(before, mine(lost))).not.toMatch(/missed this run|not counted|not known whether the description/);
  expect(summary(before, mine({ indicative: true }))).toContain("missed this run"); // the control
});
