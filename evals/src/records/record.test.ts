/**
 * `deriveOutcome` decides what every rate in this harness counts as a pass. Pinned because its fallback
 * once turned a failed JUDGE into a passed CASE.
 */

import { describe, expect, test } from "vitest";
import { deriveOutcome, type RecordData } from "./record.js";

const result = { isError: false } as RecordData["result"];
const verdict = (score: number): RecordData["verdict"] => ({ results: [], passed: 0, total: 1, score });

describe("deriveOutcome", () => {
  test("a judge that gave no verdict is never a pass", () => {
    // The bug: gate passed, session fine, verdict missing -> fell through to !isError -> true.
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6, judgeError: "no JSON" })).toBe(false);
    expect(deriveOutcome({ result, threshold: 0.6, judgeError: "" })).toBe(false);
  });

  test("a verdict is held against the threshold", () => {
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6, verdict: verdict(0.6) })).toBe(true);
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6, verdict: verdict(0.5) })).toBe(false);
  });

  test("a failed grounding gate fails the case", () => {
    expect(deriveOutcome({ result, grounded: 0.5, threshold: 0.6 })).toBe(false);
  });

  test("a case with only a grounding gate still passes without a verdict", () => {
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6 })).toBe(true);
  });

  test("an explicit outcome of the caller wins", () => {
    // A negative activation case passes although its session ended at the turn cap.
    const capped = { isError: true } as RecordData["result"];
    expect(deriveOutcome({ result: capped, outcome: true })).toBe(true);
    expect(deriveOutcome({ result: capped })).toBe(false);
  });
});
