/**
 * `deriveOutcome` decides what every rate in this harness counts as a pass. Pinned because its fallback
 * once turned a failed JUDGE into a passed CASE.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { assertAnswered, deriveOutcome, faultOf, faultOfTrace, writeReply, type RecordData } from "./record.js";

const result = { isError: false } as RecordData["result"];
/** A session that wrote no word itself, with or without a tool call. */
const silent = (toolCallCount: number, errorSubtype = "empty_final_message") => ({ isError: false, errorSubtype, silent: true, metrics: { toolCallCount } }) as RecordData["result"];
const verdict = (score: number): RecordData["verdict"] => ({ results: [], passed: 0, total: 1, score, calls: 1 });

describe("deriveOutcome", () => {
  test("a judge that gave no verdict is never a pass", () => {
    // The bug: gate passed, session fine, verdict missing -> fell through to !isError -> true.
    expect(deriveOutcome({ result, grounded: 1, threshold: 0.6, judgeError: "no JSON" })).toBe(false);
    expect(deriveOutcome({ result, threshold: 0.6, judgeError: "" })).toBe(false);
  });

  test("a run that measured nothing is never a pass, whatever else was said of it", () => {
    const lost = { isError: false, measurementError: "" } as RecordData["result"];
    expect(deriveOutcome({ result: lost, outcome: true, grounded: 1, threshold: 0.6, verdict: verdict(1) })).toBe(false);
  });

  test("neither is a session that the model refused", () => {
    const refused = { isError: true, errorSubtype: "refusal" } as RecordData["result"];
    expect(deriveOutcome({ result: refused, outcome: true })).toBe(false);
    expect(deriveOutcome({ result: refused, grounded: 1, threshold: 0.6, verdict: verdict(1) })).toBe(false);
  });

  test("neither is one that said nothing and did nothing, although it did nothing wrong", () => {
    for (const end of ["empty_final_message", "max_output_tokens", "error_max_turns"]) expect(deriveOutcome({ result: silent(0, end), outcome: true })).toBe(false);
    expect(deriveOutcome({ result: silent(1), outcome: true })).toBe(true); // what it did is seen
    expect(deriveOutcome({ result: silent(1), outcome: false })).toBe(false);
    expect(deriveOutcome({ result: { ...silent(0), silent: false }, outcome: true })).toBe(true); // words, and then a blank last message
  });

  test("a stated outcome goes before what the end of the session says: a met gate is met in a cut answer too", () => {
    const cut = { isError: true, errorSubtype: "max_output_tokens" } as RecordData["result"];
    expect(deriveOutcome({ result: cut, grounded: 1, threshold: 0.6, outcome: true })).toBe(true);
    expect(deriveOutcome({ result: cut, grounded: 1, threshold: 0.6 })).toBe(false); // the last resort, for whoever states none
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

test("which ends leave nothing that could speak for a session", () => {
  expect(faultOf({ measurementError: "the API gave no answer", errorSubtype: "error" })).toBe("not measured: the API gave no answer");
  expect(faultOf({ measurementError: "" })).toBe("not measured: ");
  expect(faultOf({ errorSubtype: "refusal" })).toBe("the model refused the task");
  const { metrics } = silent(0);
  for (const errorSubtype of [undefined, "error_max_turns", "max_output_tokens", "empty_final_message"]) {
    expect(faultOf({ errorSubtype })).toBeUndefined();
    expect(() => assertAnswered({ errorSubtype, metrics })).not.toThrow();
  }
  expect(() => assertAnswered({ errorSubtype: "refusal", metrics })).toThrow("the model refused the task");
  expect(() => assertAnswered({ measurementError: "x", metrics })).toThrow("not measured: x");
});

test("a session that said nothing and did nothing speaks for no case that goes by what was done", () => {
  for (const end of ["empty_final_message", "max_output_tokens", "error_max_turns"]) {
    expect(faultOf(silent(0, end))).toBeUndefined(); // a quality case has its own way with it, and its gate still runs
    expect(faultOfTrace(silent(0, end))).toBe("the session said nothing and did nothing");
    expect(() => assertAnswered(silent(0, end))).toThrow("the session said nothing and did nothing");
    expect(faultOfTrace(silent(1, end))).toBeUndefined();
  }
  // The older reasons go first, word for word. A real agent says nothing of its silence, and is not silent then.
  expect(faultOfTrace({ ...silent(0), measurementError: "x" })).toBe("not measured: x");
  expect(faultOfTrace(silent(0, "refusal"))).toBe("the model refused the task");
  expect(faultOfTrace({ ...silent(0), silent: undefined })).toBeUndefined();
});

describe("writeReply", () => {
  test("never writes over a reply: the next one with the name gets a number", () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-replies-"));
    try {
      const names = ["first", "second", "third"].map((text) => writeReply(dir, "case", text));
      expect(names).toEqual(["case.md", "case-2.md", "case-3.md"]);
      expect(names.map((n) => readFileSync(join(dir, n), "utf8"))).toEqual(["first", "second", "third"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("any other error ends it, with the path and the cause", () => {
    const own = mkdtempSync(join(tmpdir(), "eval-replies-"));
    const dir = join(own, "no-such-folder");
    let error: Error | undefined;
    try {
      writeReply(dir, "case", "text");
    } catch (e) {
      error = e as Error;
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
    expect(error?.message).toContain(join(dir, "case.md"));
    expect(error?.cause).toMatchObject({ code: "ENOENT" });
  });
});
