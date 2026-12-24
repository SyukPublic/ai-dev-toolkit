/** The pure half of the skill list check; session-skills.test.ts runs it against the real CLI. */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseListingMode } from "../config.js";
import { describedIn } from "../dsl/case.js";
import {
  FULL_LISTING_BUDGET,
  LISTING_BUDGET_ENV,
  checkListing,
  confirmListing,
  expectedSkills,
  listingGaps,
  listingInTranscript,
  withListingBudget,
} from "./skill-listing.js";

let dir = "";
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "listing-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the limit of a mode", () => {
  const inherited = { PATH: "x", [LISTING_BUDGET_ENV]: "8000" };

  test("full sets its own value, cli removes an inherited one", () => {
    expect(withListingBudget(inherited, "full")).toEqual({ PATH: "x", [LISTING_BUDGET_ENV]: String(FULL_LISTING_BUDGET) });
    expect(withListingBudget(inherited, "cli")).toEqual({ PATH: "x" });
    expect(inherited[LISTING_BUDGET_ENV]).toBe("8000");
  });

  test("EVAL_SKILL_LISTING: full by default, and a misspelled value stops the run", () => {
    expect([undefined, "", "full", "cli"].map(parseListingMode)).toEqual(["full", "full", "full", "cli"]);
    expect(() => parseListingMode("default")).toThrow(/EVAL_SKILL_LISTING/);
  });
});

describe("the expected skills", () => {
  const skill = (name: string, frontmatter: string) => {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "SKILL.md"), `---\n${frontmatter}\n---\n\n# ${name}\n`);
  };

  test("come from the copy the session loads, in the ways its frontmatter can be written", () => {
    skill("folded", "name: folded\ndescription: >\n  one\n  two");
    skill("loose", "name: loose\ndescription: Use it. Terms: a, b"); // no valid YAML, and the CLI takes it
    skill("hidden", "name: hidden\ndescription: d\ndisable-model-invocation: true");
    mkdirSync(join(dir, "no-skill-file"));
    expect(expectedSkills(dir, "p:")).toEqual([
      { name: "p:folded", description: "one two" },
      { name: "p:loose", description: "Use it. Terms: a, b" },
    ]);
    expect(expectedSkills(join(dir, "absent"))).toEqual([]);
  });
});

describe("the list against the expectation", () => {
  const expected = [
    { name: "a", description: "What a does." },
    { name: "p:b", description: "What b does, at length." },
  ];
  const whole = "- a: What a does.\n- p:b: What b does, at length.\n- built-in: x";

  test.each([
    ["whole", whole, []],
    ["the last entry", "- x\n- p:b: What b does, at length.\n- a: What a does.", []],
    ["Windows line ends", whole.replace(/\n/g, "\r\n"), []],
    ["by name only", "- a\n- p:b: What b does, at length.", ["a"]],
    ["cut short", "- a: What a does.\n- p:b: What b does…", ["p:b"]],
    ["another skill's text under the name", "- a: What b does, at length.\n- p:b: What b does, at length.", ["a"]],
    ["missing", "- built-in: x", ["a", "p:b"]],
  ])("%s", (_, list, gaps) => expect(listingGaps(list, expected)).toEqual(gaps));

  test("without a list, or without anything to look for, nothing is confirmed", () => {
    expect(checkListing(undefined, expected).visibility).toBe("unknown");
    expect(checkListing(whole, []).visibility).toBe("unknown");
  });

  test("a skill that was not given is in neither list, however complete it is", () => {
    const check = checkListing("- a: What a does.", [expected[0]]);
    expect(check).toMatchObject({ visibility: "complete", described: ["a"], gaps: [] });
    const listed = (skill: string) => describedIn({ skillListing: { mode: "full", ...check } }, skill);
    expect(listed("a")).toBe(true);
    expect(listed("security")).toBe(false); // the revision under test has no such skill
    expect(describedIn({ skillListing: { mode: "full", ...checkListing(undefined, expected) } }, "a")).toBeUndefined();
    expect(describedIn({}, "a")).toBeUndefined();
  });

  test("the target's description is judged by itself, under its full name too", () => {
    const check = checkListing("- a\n- p:b: What b does, at length.", expected);
    expect(check).toMatchObject({ visibility: "partial", described: ["p:b"], gaps: ["a"] });
    expect(["a", "b"].map((s) => describedIn({ skillListing: { mode: "cli", ...check } }, s))).toEqual([false, true]);
  });

  test("the id is that of the list, not of the expectation, and any other text is another list", () => {
    const id = checkListing(whole, expected).id;
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(checkListing(whole.replace(/\n/g, "\r\n"), [expected[0]]).id).toBe(id);
    expect(checkListing(whole.replace("built-in: x", "built-in: y"), expected).id).not.toBe(id);
    expect(checkListing(undefined, expected).id).toBeUndefined();
  });

  test("a skill without a description is a gap: there is nothing the model could have been shown", () => {
    expect(listingGaps("- a", [{ name: "a", description: "" }])).toEqual(["a"]);
  });
});

describe("the transcript", () => {
  const line = (content: string) => JSON.stringify({ type: "attachment", attachment: { type: "skill_listing", content } });
  const savedConfig = process.env.CLAUDE_CONFIG_DIR;
  afterEach(() => {
    if (savedConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = savedConfig;
  });

  test("holds the list among other lines, also when its last line is cut", () => {
    expect(listingInTranscript(`{"type":"user"}\n${line("- a: x")}\n{"type":"assis`)).toBe("- a: x");
    expect(listingInTranscript('{"type":"user","message":{"content":"\\"skill_listing\\""}}')).toBeUndefined();
    expect(listingInTranscript('{"attachment":{"type":"skill_listing","conte')).toBeUndefined();
  });

  test("is found by the session's id, also in a folder with another name than the cwd's", async () => {
    process.env.CLAUDE_CONFIG_DIR = dir;
    mkdirSync(join(dir, "projects", "resolved-elsewhere"), { recursive: true });
    writeFileSync(join(dir, "projects", "resolved-elsewhere", "id-1.jsonl"), line("- a: x"));
    const expected = [{ name: "a", description: "x" }];
    expect(await confirmListing("id-1", "/some/cwd", expected)).toMatchObject({ visibility: "complete", described: ["a"], gaps: [] });
    expect((await confirmListing("id-2", "/some/cwd", expected)).visibility).toBe("unknown");
    expect((await confirmListing(undefined, "/some/cwd", expected)).visibility).toBe("unknown");
  });
});
