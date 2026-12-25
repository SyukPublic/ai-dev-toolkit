/** Loads in the way FIXTURE names. No model. */
import { describe, test } from "vitest";
import { tempFolder } from "../temp-root.js";

const how = process.env.FIXTURE ?? "";

if (how.includes("prints")) console.log("CANARY a print on load");
if (how.includes("prepares")) tempFolder("eval-control-");
if (how.includes("rejects")) void Promise.reject(new Error("CANARY nobody handles this"));

describe("a suite", () => {
  test("first", () => {});
  (how === "only" ? test.only : test)("second", () => {});
  test.each([1, 2, 3])("row %i", () => {});
  test.skip("skipped", () => {});
});

// Rows that differ in one thing only: the suite, a value of the object, JSON, the number of the row. Of the last of these
// tables only the place is known.
describe.each([["one", 1], ["two", 2]])("%s", () => {
  test("the same in both", () => {});
});
// Values with another one in them, values that are not Latin, and those that Vitest escapes or cuts.
const LONG = "a text of more than 38 characters: ";
const VALUES = [0, 1, 10, "1", "red", "infrared", "кіт", "пес", "it's", "it's\nmore", `${LONG}a, cut`, `${LONG}b, cut`, true, false];
test.each(VALUES.map((of) => ({ of })))("a table of $of objects", () => {});
test.each([{ a: { b: 1 } }, { a: { b: 10 } }])("a path to $a.b", () => {});
test.each(["a", "b"])("JSON %j", () => {});
test.each([{ id: 1 }, { id: 2 }])("row %# is an object: %o", () => {});
test.each([{ id: 1 }, { id: 2 }])("an object: %o", () => {});

// The easiest group to lose a row of unseen: nothing of the title is fixed at its beginning, and nothing comes after it.
test.each(["a", "b"])("%s, the end", () => {});

if (how.includes("throws")) throw new Error("CANARY this file does not load");
