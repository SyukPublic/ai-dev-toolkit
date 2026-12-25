/**
 * `vitest list` on the configuration of the evals: it works without a filter, and it is whole. Exit code 0 proves neither, so
 * the list is compared with what the files register when they are loaded without Vitest (list-fixture/collect.ts). The
 * second half shows that the comparison finds what it is there for. Real processes, no model. Nearly all of the time is the
 * one list of everything: it loads every file in a process of its own.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EVALS_DIR } from "./artifacts/paths.js";
import { describe as stubDescribe, test as stubTest, type Part, type Registered } from "./list-fixture/vitest-stub.js";

const VITEST = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
const FIXTURES = "src/list-fixture";
const FIXTURE_CONFIG = ["--config", `${FIXTURES}/vitest.config.ts`];
/** Selects some of the tests of `src/scoring`, and not all. */
const NAME = "reply";

// Nothing of the run this test is part of. EVAL_QUIET above all: it switches the print off that once ended the list.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EVAL_|VITEST|TEST$|NODE_ENV$)/.test(k)));

interface Run {
  code: number | null;
  out: string;
  err: string;
  /** What is left of the harness in the temp folder of the process, and in its results folder. */
  left: string[];
}

let base = ""; // everything below is in here
const newDir = (): string => mkdtempSync(join(base, "run-"));

function start(args: string[], more: Record<string, string> = {}): Promise<Run> {
  const temp = newDir();
  const results = join(temp, "results");
  const child = spawn(process.execPath, args, {
    cwd: EVALS_DIR,
    env: { ...env, TEMP: temp, TMP: temp, TMPDIR: temp, EVAL_RESULTS_DIR: results, ...more },
  });
  const said = { out: "", err: "" };
  for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8"); // a character may come in two parts
  child.stdout.on("data", (d) => (said.out += d));
  child.stderr.on("data", (d) => (said.err += d));
  return new Promise((done) =>
    child.on("close", (code) => {
      const left = readdirSync(temp).filter((f) => /^(marketplace-)?eval-/.test(f));
      if (existsSync(results)) left.push(...readdirSync(results).map((f) => `results/${f}`));
      done({ code, out: said.out, err: said.err.replace(/\x1b\[[0-9;]*m/g, ""), left });
    }),
  );
}
const list = (args: string[], more?: Record<string, string>) => start([VITEST, "list", ...args], more);

interface Loaded {
  files: string[];
  registered: Registered[];
  /** The files that make folders while they are loaded. */
  prepares: string[];
}
/** What the files do when they are loaded: all that the main config is meant to select, or those of a folder. */
async function load(folder: string[] = [], more: Record<string, string> = {}): Promise<Loaded> {
  const file = join(newDir(), "registered.json");
  const args = ["--import", "tsx", `${FIXTURES}/collect.ts`, file, ...folder];
  const run = await start(args, { ...more, TSX_TSCONFIG_PATH: `${FIXTURES}/tsconfig.stub.json` });
  if (run.code !== 0) throw new Error(`the test files do not load without Vitest:\n${run.err}`);
  const loaded = JSON.parse(readFileSync(file, "utf8")) as Loaded;
  const { files, registered } = loaded;
  const empty = files.filter((f) => !registered.some((t) => t.file === f));
  if (!files.length || empty.length) throw new Error(`files without a test: ${empty.join(", ") || "there are no files at all"}`);
  return loaded;
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** What Vitest prints its own way may be anything, but for another level of suites. */
const ANY = "(?:(?! > )[^])*";
const pattern = (p: Part) => p.shows.map((s) => (s === null ? ANY : escaped(s))).join("");
const shown = (t: Registered) => t.path.map((p) => p.text).join(" > ");

/**
 * What is wrong with a list; empty when it is whole. Per file every test in its place, under its own suites and with its
 * own title: both sides keep the order of the files.
 *
 * Two things stay unseen. Rows of one table can stand for each other when their titles show nothing but values that Vitest
 * prints its own way, such as objects (vitest-stub.ts says what is known of a title). And a title with " > " in it reads
 * like a suite and a title, because that is how the list joins them.
 */
function faults(run: Run, registered: Registered[]): string[] {
  if (run.code !== 0) return [`exit code ${run.code}`];
  let tests: { file: string; name: string }[];
  if (run.out.startsWith("[")) {
    tests = JSON.parse(run.out).map((t: any) => ({ ...t, file: relative(EVALS_DIR, t.file).replace(/\\/g, "/") }));
  } else {
    tests = linesOf(run).map((l) => ({ file: l.split(" > ")[0], name: l.split(" > ").slice(1).join(" > ") }));
  }
  const expected = registered.filter((t) => !t.skipped);
  const found: string[] = [];
  for (const file of new Set([...expected, ...tests].map((t) => t.file))) {
    const want = expected.filter((t) => t.file === file);
    const got = tests.filter((t) => t.file === file).map((t) => t.name);
    const at = want.findIndex((t, i) => i >= got.length || !new RegExp(`^${t.path.map(pattern).join(" > ")}$`).test(got[i]));
    if (at >= 0) found.push(`${file}: ${got.length} listed, ${want.length} registered; in the place of ${shown(want[at])}: ${got[at] ?? "nothing"}`);
    else if (got.length > want.length) found.push(`${file}: listed and not registered: ${got.slice(want.length).join(", ")}`);
  }
  return found;
}

const linesOf = (r: Run) => r.out.split(/\r?\n/).filter(Boolean);
/** The same list with other lines in it. */
const withLines = (r: Run, lines: string[]): Run => ({ ...r, out: lines.join("\n") });
const put = (lines: string[], at: number, line: string) => lines.map((l, i) => (i === at ? line : l));

const run: Record<string, Run> = {};
const loaded: Record<"all" | "fixture" | "prepares", Loaded> = {} as never;
let all: Registered[] = [];
let fixture: Registered[] = [];

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), "eval-list-"));
  const lists: Record<string, () => Promise<Run>> = {
    path: () => list(["src/scoring", "--json"]),
    name: () => list(["src/scoring", "-t", NAME]),
    fixture: () => list(FIXTURE_CONFIG),
    prints: () => list([...FIXTURE_CONFIG, "--json"], { FIXTURE: "prints" }),
    "a print on load": () => list(FIXTURE_CONFIG, { FIXTURE: "prints", PLAIN: "1" }),
    "a rejection that nobody handles": () => list(FIXTURE_CONFIG, { FIXTURE: "rejects" }),
    "test.only": () => list(FIXTURE_CONFIG, { FIXTURE: "only" }),
    throws: () => list(FIXTURE_CONFIG, { FIXTURE: "throws" }),
    "prints and throws": () => list(FIXTURE_CONFIG, { FIXTURE: "prints and throws" }),
  };
  const short = [
    async () => (loaded.all = await load()),
    async () => (loaded.fixture = await load([FIXTURES])),
    async () => (loaded.prepares = await load([FIXTURES], { FIXTURE: "prepares" })),
    ...Object.entries(lists).map(([key, begin]) => async () => (run[key] = await begin())),
  ];
  // The list of everything takes longest and uses every core, so of the short ones only three at a time go beside it.
  const lane = async () => {
    for (let next = short.shift(); next; next = short.shift()) await next();
  };
  [run.full] = await Promise.all([list([]), lane(), lane(), lane()]);
  all = loaded.all.registered;
  fixture = loaded.fixture.registered;
}, 300_000);

afterAll(() => {
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("the configuration of the evals", () => {
  test("without a filter every test that the files register is listed, and nothing is left behind", () => {
    expect(faults(run.full, all)).toEqual([]);
    expect(run.full.left).toEqual([]);
  });

  test("a suite of a table that is missing is found, although another one has as many tests of the same names", () => {
    const of = (l: string, tool: string) => l.startsWith(`src/run-vitest.test.ts > ${tool} > `);
    const other = linesOf(run.full).filter((l) => of(l, "eval:repeat"));
    let copies = 0;
    const lines = linesOf(run.full).map((l) => (of(l, "eval:benchmark") ? other[copies++] : l));
    expect(copies, "INCONCLUSIVE: there is no such suite").toBeGreaterThan(1);
    expect(copies).toBe(other.length);
    expect(faults(withLines(run.full, lines), all)).toHaveLength(1);
  });

  test("no file makes a folder while it is loaded: copies of the plugins are for tests that run", () => {
    expect(loaded.all.prepares).toEqual([]);
    expect(loaded.prepares.prepares, "INCONCLUSIVE: one that does is not noticed").toEqual([`${FIXTURES}/load.eval.ts`]);
  });

  test("a filter by path selects the files it matches, as JSON too", () => {
    const selected = all.filter((t) => t.file.includes("src/scoring"));
    expect(new Set(selected.map((t) => t.file)).size, "INCONCLUSIVE: the filter has to match some files").toBeGreaterThan(1);
    expect(run.path.out.startsWith("[")).toBe(true);
    expect(faults(run.path, selected)).toEqual([]);
  });

  test("a filter by name selects the tests it matches", () => {
    const files = all.filter((t) => t.file.includes("src/scoring"));
    const selected = files.filter((t) => t.path.map((p) => p.text).join(" ").includes(NAME));
    expect(selected.length, "INCONCLUSIVE: the name has to match some tests").toBeGreaterThan(0);
    expect(selected.length, "INCONCLUSIVE: and not all of them").toBeLessThan(files.length);
    expect(faults(run.name, selected)).toEqual([]);
  });
});

describe("the comparison and the reporter, on suites made for it", () => {
  test("a sound list has no faults, and a test that is skipped is not in it", () => {
    expect(fixture.map((t) => [shown(t), t.skipped])).toContainEqual(["a suite > skipped", true]);
    expect(faults(run.fixture, fixture)).toEqual([]);
  });

  // The first is the defect itself, with Vitest's plain default reporter. Once it is no longer found, default-reporter.ts can go.
  test.each(["a print on load", "a rejection that nobody handles", "test.only"])("negative control: %s is found", (how) => {
    expect(faults(run[how], fixture)).not.toEqual([]);
  });

  test("why these three need more than the exit code", () => {
    expect(run["a print on load"].err).toMatch(/reading 'config'/);
    // Vitest's own behaviour, documented in the README: the error is on stderr, the exit code says nothing of it.
    expect(run["a rejection that nobody handles"]).toMatchObject({ code: 0, out: "" });
    expect(run["a rejection that nobody handles"].err).toContain("CANARY nobody handles this");
    expect(run["test.only"].code).toBe(0);
    expect(run["test.only"].out).not.toContain("first");
  });

  test("one row of a table less or more is found, in every table, and so is a test in another suite", () => {
    const rows = fixture.flatMap((t, i) => (t.path.some((p) => p.template) ? [i] : []));
    expect(new Set(rows.map((i) => shown(fixture[i]))).size).toBe(8);
    for (const i of rows) {
      expect(faults(run.fixture, [...fixture.slice(0, i), fixture[i], ...fixture.slice(i)]), `less: ${shown(fixture[i])}`).toHaveLength(1);
      expect(faults(run.fixture, fixture.filter((_, n) => n !== i)), `more: ${shown(fixture[i])}`).toHaveLength(1);
    }
    const elsewhere: Part = { text: "elsewhere", template: false, shows: ["elsewhere"] };
    const moved = fixture.map((t, i) => (i ? t : { ...t, path: [elsewhere, ...t.path.slice(1)] }));
    expect(faults(run.fixture, moved)).toHaveLength(1);
  });

  test("with the number unchanged: no test can stand for another one, but for the rows that show only an object", () => {
    const lines = linesOf(run.fixture);
    const unseen: string[] = [];
    for (const [i, own] of lines.entries()) {
      for (const other of lines) {
        if (other !== own && !faults(withLines(run.fixture, put(lines, i, other)), fixture).length) unseen.push(own.split(" > ").pop()!);
      }
    }
    expect(unseen).toEqual([expect.stringMatching(/^an object: .*1/), expect.stringMatching(/^an object: .*2/)]);
  });

  test.each([["1", "10"], ["'red'", "'infrared'"], ["'кіт'", "'пес'"]])("with the number unchanged: a row that shows %s is not the one that shows %s", (...values) => {
    const lines = linesOf(run.fixture);
    const [one, other] = values.map((v) => lines.findIndex((l) => l.endsWith(` > a table of ${v} objects`)));
    expect(Math.min(one, other), "INCONCLUSIVE: Vitest prints them in another way").toBeGreaterThan(-1);
    expect(faults(withLines(run.fixture, lines), fixture)).toEqual([]);
    expect(faults(withLines(run.fixture, put(lines, one, lines[other])), fixture)).toHaveLength(1);
    expect(faults(withLines(run.fixture, put(lines, other, lines[one])), fixture)).toHaveLength(1);
  });

  test("with the number unchanged: a stranger is found, also with the same ending, and so is one more level of suites", () => {
    const lines = linesOf(run.fixture);
    const last = lines.findIndex((l) => l.endsWith("b, the end"));
    for (const name of ["a stranger", "a stranger, the end", "a suite > b, the end"]) {
      const line = lines[last].replace("b, the end", name);
      expect(faults(withLines(run.fixture, put(lines, last, line)), fixture), name).toHaveLength(1);
    }
    for (const [i, own] of lines.entries()) {
      const levels = own.split(" > ");
      for (let n = 1; n <= levels.length; n++) {
        const deeper = [...levels.slice(0, n), "one more", ...levels.slice(n)].join(" > ");
        expect(faults(withLines(run.fixture, put(lines, i, deeper)), fixture), deeper).toHaveLength(1);
      }
    }
  });

  test("what the stand-in for vitest does not know is an error", () => {
    expect(() => stubTest.fails("a test", () => {})).toThrow("does not know test.fails");
    expect(() => stubTest("a test", { only: true }, () => {})).toThrow('does not know the option "only" of test');
    expect(() => stubTest.each`a | b`).toThrow("does not know test.each with a table that is no list");
    expect(() => stubDescribe("a suite", async () => {})).toThrow("does not know a describe that is asynchronous");
  });

  test("a print on load goes to stderr, and the JSON stays whole", () => {
    expect(run.prints.err).toContain("CANARY a print on load");
    expect(JSON.parse(run.prints.out)).toBeInstanceOf(Array);
    expect(faults(run.prints, fixture)).toEqual([]);
  });

  test.each(["throws", "prints and throws"])("a file that %s on load is an error with its own message and place", (how) => {
    expect(run[how].code).toBe(1);
    expect(run[how].out).toBe("");
    expect(run[how].err).toContain("CANARY this file does not load");
    expect(run[how].err).toContain("src/list-fixture/load.eval.ts");
  });

  test("no list left anything behind, but for the one that Vitest's own defect ended", () => {
    const { "a print on load": crashed, ...others } = run;
    for (const [how, r] of Object.entries(others)) expect(r.left, how).toEqual([]);
    expect(crashed.left).toHaveLength(1);
  });
});
