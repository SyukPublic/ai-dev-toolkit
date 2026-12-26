/** What is left under a name, and beside it, when somebody else wants it too or the disk is full. Every test has a folder of its own. */

import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { isTaken, saveNew } from "./save-new.js";

let dir = "";
let file = "";
const FOREIGN = "of somebody else";
const real = { writeFileSync: fs.writeFileSync, unlinkSync: fs.unlinkSync };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "eval-save-"));
  file = join(dir, "results", "repeat-x.json");
});
afterEach(() => {
  Object.assign(fs, real);
  syncBuiltinESMExports();
  rmSync(dir, { recursive: true, force: true });
});
const inResults = () => readdirSync(join(dir, "results")).sort();

/** `then` happens after the first half of the text is written, while the file is open. */
function halfWay(then: () => void) {
  fs.writeFileSync = ((to: number, text: string) => {
    real.writeFileSync(to, text.slice(0, text.length / 2));
    then();
    real.writeFileSync(to, text.slice(text.length / 2));
  }) as typeof fs.writeFileSync;
  syncBuiltinESMExports();
}
const full = () => {
  throw new Error("ENOSPC: no space left on device, write");
};
/** Another file under the name, whatever has it now. That one is moved, as its owner could. */
const takeOver = () => {
  if (existsSync(file)) renameSync(file, join(dir, "moved.json"));
  real.writeFileSync(file, FOREIGN);
};

test("the text is there whole, in a folder that is made if need be, and nothing beside it", () => {
  expect(isTaken(file)).toBe(false);
  saveNew(file, "a series, серія");
  expect(readFileSync(file, "utf8")).toBe("a series, серія");
  expect(isTaken(file)).toBe(true);
  expect(inResults()).toEqual(["repeat-x.json"]);
  expect(fs.statSync(file).nlink).toBe(1);
});

describe("somebody else has the name", () => {
  const nowhere = () => join(dir, "nowhere");
  test.each<[string, () => void]>([
    ["a file", () => writeFileSync(file, FOREIGN)],
    ["a folder", () => mkdirSync(file)],
    ["a link that leads nowhere", () => symlinkSync(nowhere(), file, "junction")], // the kind for which Windows asks no privilege; others ignore it
  ])("%s: seen before, and left as it is", (_, make) => {
    mkdirSync(join(dir, "results"));
    make();
    const before = JSON.stringify(fs.lstatSync(file));
    expect(isTaken(file)).toBe(true);
    expect(() => saveNew(file, "a series")).toThrow(/EEXIST/);
    expect(JSON.stringify(fs.lstatSync(file))).toBe(before);
    expect(existsSync(nowhere())).toBe(false); // nothing was written through the link
    expect(inResults()).toEqual(["repeat-x.json"]);
  });

  test("since the writing began: the text is not saved, and the other file stays", () => {
    halfWay(takeOver);
    expect(() => saveNew(file, "a series")).toThrow(/EEXIST/);
    expect(readFileSync(file, "utf8")).toBe(FOREIGN);
    expect(inResults()).toEqual(["repeat-x.json"]);
  });

  test("since the writing began, and then the disk is full: the other file stays", () => {
    halfWay(() => (takeOver(), full()));
    expect(() => saveNew(file, "a series")).toThrow(/ENOSPC/);
    expect(readFileSync(file, "utf8")).toBe(FOREIGN);
    expect(inResults()).toEqual(["repeat-x.json"]);
  });
});

test("the disk is full half way: no file, not even a part of one", () => {
  halfWay(full);
  expect(() => saveNew(file, "a series")).toThrow(/ENOSPC/);
  expect(inResults()).toEqual([]);
});

test("while the text is written nobody can take a part of it for the whole", () => {
  let seen: boolean | undefined;
  halfWay(() => void (seen = isTaken(file)));
  saveNew(file, "a series");
  expect(seen).toBe(false);
  expect(readFileSync(file, "utf8")).toBe("a series");
});

test("an own file that cannot be removed does not turn a saved text into a lost one", () => {
  fs.unlinkSync = () => {
    throw new Error("EBUSY: resource busy or locked, unlink");
  };
  syncBuiltinESMExports();
  const said: unknown[] = [];
  const say = console.error;
  console.error = (...x) => void said.push(...x);
  try {
    saveNew(file, "a series");
  } finally {
    console.error = say;
  }
  expect(readFileSync(file, "utf8")).toBe("a series");
  expect(said).toEqual([expect.stringMatching(/repeat-x\.json\.[\w-]+\.tmp could not be removed: EBUSY/)]);
});
