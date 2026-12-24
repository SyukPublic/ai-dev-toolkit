/** Which old row a transcript may speak for, and what it can say. A wrong link would turn a guess into evidence. */

import { describe, expect, test } from "vitest";
import { listingId } from "../runtime/skill-listing.js";
import { factsOf, linkSessions, runStart, type Session, type Trail } from "./listing-evidence.js";

const T = runStart("20261220T100000");
const session = (over: Partial<Session> = {}): Session => ({
  id: "s",
  prompt: "p",
  model: "claude-haiku-4-5-20251001",
  start: T + 5_000,
  text: "",
  list: "- a: x",
  ...over,
});
let n = 0;
const row = (over: Partial<Trail> = {}): Trail => ({ key: `k${n++}`, prompt: "p", model: "claude-haiku-4-5", start: T, end: T + 60_000, text: "", ...over });
/** Per row the id of its session, or the reason there is none. */
const link = (rows: Trail[], sessions: Session[]) => linkSessions(rows, sessions).map((l) => (typeof l === "string" ? l : l.id));

test("a run id is read as UTC", () => expect(new Date(T).toISOString()).toBe("2026-12-20T10:00:00.000Z"));

describe("linkSessions", () => {
  test("the only session of that prompt and model, begun between the run's start and the writing of the row", () => {
    expect(link([row()], [session(), session({ id: "x", prompt: "q" })])).toEqual(["s"]);
  });

  test.each<[string, Session[], string]>([
    ["two candidates", [session(), session({ id: "t" })], "several possible sessions"],
    ["two candidates, one of them without a list", [session(), session({ id: "t", list: undefined })], "several possible sessions"],
    ["two candidates, one with another reply", [session({ text: "said" }), session({ id: "t", text: "other" })], "several possible sessions"],
    ["a second one that names no model", [session(), session({ id: "t", model: "" })], "several possible sessions"],
    ["a second one without a readable time", [session(), session({ id: "t", start: NaN })], "several possible sessions"],
    ["another model", [session({ model: "claude-sonnet-5" })], "no transcript"],
    ["before the run", [session({ start: T - 1 })], "no transcript"],
    ["after the row was written", [session({ start: T + 60_001 })], "no transcript"],
    ["none", [], "no transcript"],
  ])("%s: no link", (_, sessions, why) => expect(link([row({ text: "said" })], sessions)).toEqual([why]));

  test("one session never speaks for two rows it may belong to", () => {
    const shared = "its session may be another row's";
    expect(link([row(), row({ start: T + 1_000 })], [session()])).toEqual([shared, shared]);
    // Also when the other row could not be linked itself, but may well be the one.
    expect(link([row(), row({ model: undefined })], [session()])).toEqual([shared, "the row names no model"]);
    expect(link([row(), row({ prompt: "q" })], [session(), session({ id: "t", prompt: "q" })])).toEqual(["s", "t"]);
  });

  test("rows that share a key get nothing, since evidence for one would be read for the others", () => {
    const shared = "several rows share its run id and case";
    const sonnet = { model: "claude-sonnet-5" };
    const sessions = [session(), session({ id: "t", ...sonnet })];
    expect(link([row({ key: "k" }), row({ key: "k", ...sonnet })], sessions)).toEqual([shared, shared]);
    expect(link([row(), row(sonnet)], sessions)).toEqual(["s", "t"]);
  });

  test("two runs of one case that overlapped are not told apart by which began first", () => {
    const early = row({ end: T + 90_000 });
    const late = row({ start: T + 10_000, end: T + 90_000 });
    expect(link([early, late], [session({ start: T + 12_000 })])).toEqual(Array(2).fill("its session may be another row's"));
  });

  test("a recorded reply has to agree; a row without one does not lose its link", () => {
    expect(link([row({ text: "said" })], [session({ text: "said" })])).toEqual(["s"]);
    expect(link([row({ text: "said" })], [session({ text: "other" })])).toEqual(["the reply differs"]);
    expect(link([row()], [session({ text: "said before it was stopped" })])).toEqual(["s"]);
  });

  test("the only session is linked even if it holds no list: that there is no evidence comes after", () => {
    expect(link([row()], [session({ list: undefined })])).toEqual(["s"]);
  });
});

describe("factsOf", () => {
  const none = new Set<string>();

  test("a list without gaps is not called complete: skills of that day may be missing from it", () => {
    expect(factsOf("- a: A", ["a", "security"], none)).toEqual({ visibility: "unknown", described: ["a"], gaps: [] });
  });

  test("it is complete when a session confirmed the very same list", () => {
    const confirmed = new Set([listingId("- a: A\n- init: x")]);
    expect(factsOf("- a: A\n- init: x", ["a"], confirmed)?.visibility).toBe("complete");
    expect(factsOf("- a: A\n- init: y", ["a"], confirmed)?.visibility).toBe("unknown");
  });

  test("a skill by name only or cut short is a gap, and a list without any skill of ours proves nothing", () => {
    expect(factsOf("- a\n- b: y", ["a", "b"], none)).toEqual({ visibility: "partial", described: ["b"], gaps: ["a"] });
    expect(factsOf("- a: x …\n- b: y", ["a", "b"], none)).toEqual({ visibility: "partial", described: ["b"], gaps: ["a"] });
    expect(factsOf("- init: x", ["a"], none)).toBeUndefined();
  });
});
