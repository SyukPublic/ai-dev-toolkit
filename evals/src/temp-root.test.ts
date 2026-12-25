/**
 * The throwaway folders of a run are gone when it ends, however it ends, and `eval:clean` removes nothing it cannot
 * account for. The first half are real vitest processes (the suite is in temp-fixture/), each in a temp folder of its own.
 * No model. Everything that is changed, killed or removed here was made here.
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs, { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { EVALS_DIR } from "./artifacts/paths.js";
import { MIN_AGE_MS, TEMP_ROOT_ENV, endTempRoot, leftovers, startTempRoot, tempFolder } from "./temp-root.js";

const VITEST = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
const later = Date.now() + MIN_AGE_MS + 3600_000;
const windows = process.platform === "win32";

let base = ""; // everything below is in here
beforeAll(() => void (base = mkdtempSync(join(tmpdir(), "eval-temp-root-"))));
afterAll(() => {
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** What the harness made. Vitest has a folder of its own there while it runs, and leaves it when it is killed; tsx a cache. */
const left = (temp: string): string[] => readdirSync(temp).filter((f) => /^(marketplace-)?eval-/.test(f)).sort();
/** Follows links, so none may lead back here. */
const files = (dir: string): string[] => (readdirSync(dir, { recursive: true }) as string[]).map((f) => f.replace(/\\/g, "/")).sort();
const contents = (dir: string) => files(dir).map((f) => [f, statSync(join(dir, f), { throwIfNoEntry: false })?.isFile() ? readFileSync(join(dir, f), "latin1") : "folder"]);

const edit = (file: string, change: object) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...change }));

describe("a real run", () => {
  // Nothing of the run this test is part of.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EVAL_|VITEST|TEST$|NODE_ENV$)/.test(k)));

  interface Run {
    /** Its temp folder, and the one for messages. */
    temp: string;
    out: string;
    child: ChildProcess;
    ended: Promise<{ code: number | null; text: string }>;
  }

  function start(how: string, { temp = mkdtempSync(join(base, "temp-")), args = ["run"], more = {} as Record<string, string> } = {}): Run {
    const out = mkdtempSync(join(base, "out-"));
    const child = spawn(process.execPath, [VITEST, ...args, "--config", "src/temp-fixture/vitest.config.ts"], {
      cwd: EVALS_DIR,
      env: { ...env, TEMP: temp, TMP: temp, TMPDIR: temp, EVAL_QUIET: "1", FIXTURE: how, FIXTURE_OUT: out, ...more },
    });
    let text = "";
    child.stdout!.on("data", (d) => (text += d));
    child.stderr!.on("data", (d) => (text += d));
    return { temp, out, child, ended: new Promise((done) => child.on("close", (code) => done({ code, text: text.replace(/\x1b\[[0-9;]*m/g, "") }))) };
  }

  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  async function until(ready: () => boolean, what: string): Promise<void> {
    for (let i = 0; !ready(); i++) {
      if (i > 600) throw new Error(`INCONCLUSIVE: waited 30 s for ${what}`);
      await sleep(50);
    }
  }
  async function made(run: Run): Promise<{ root: string; workspace: string; worker: number }> {
    const file = join(run.out, "made.json");
    await until(() => existsSync(file) && readFileSync(file, "utf8").endsWith("}"), "the folders of the run");
    return JSON.parse(readFileSync(file, "utf8"));
  }
  /** Kill the main process while the suite is at work. */
  async function killed(how: string, more: Record<string, string> = {}): Promise<{ temp: string; root: string }> {
    const run = start(how, { more });
    const { root, worker } = await made(run);
    run.child.kill("SIGKILL");
    await run.ended;
    if (!windows && alive(worker)) process.kill(worker, "SIGKILL");
    await until(() => !alive(worker), "the end of the worker");
    return { temp: run.temp, root };
  }
  const KINDS = ["eval-control", "marketplace-eval-plugins", "marketplace-eval-ws"];
  const kinds = (root: string) => readdirSync(root).filter((f) => !f.endsWith(".json")).map((f) => f.replace(/-[^-]+$/, "")).sort();

  test.concurrent.each([
    ["passes", 0, "1 passed", {}],
    ["fails", 1, "a red case", {}],
    ["times out", 1, "timed out", {}],
    ["worker dies", 1, "", {}],
    ["hook throws", 1, "the suite's own hook", {}],
    ["matches nothing", 0, "1 skipped", { args: ["run", "-t", "no such test"] }],
    ["is only listed", 0, "made.eval.ts > ends", { args: ["list"] }],
  ])("%s: nothing is left", async (how, code, says, options) => {
    const run = start(how, options);
    const { root } = await made(run);
    const end = await run.ended;
    expect([end.code, end.text]).toEqual([code, expect.stringContaining(says)]);
    expect(dirname(root), "INCONCLUSIVE: the folders were made somewhere else").toBe(run.temp);
    expect(left(run.temp)).toEqual([]);
    expect(end.text).not.toContain("eval temp folder");
  }, 90_000);

  test.concurrent("a run that ends does not touch one that is at work, nor the one it was started from", async () => {
    const slow = start("waits");
    const { root, workspace } = await made(slow);
    const before = files(root);
    expect(kinds(root)).toEqual(KINDS);
    const quick = start("passes", { temp: slow.temp, more: { [TEMP_ROOT_ENV]: root } });
    const own = await made(quick);
    expect((await quick.ended).code).toBe(0);
    expect(own.root).not.toBe(root);
    expect(left(slow.temp)).toEqual([basename(root)]);
    expect(files(root)).toEqual(before);
    expect(workspace.startsWith(root)).toBe(true);
    writeFileSync(join(slow.out, "go"), "");
    expect((await slow.ended).code).toBe(0);
    expect(left(slow.temp)).toEqual([]);
  }, 90_000);

  test.concurrent("a copy that a session changed stays, with a warning, and the run is still green", async () => {
    const run = start("changes a copy");
    const { root, workspace } = await made(run);
    writeFileSync(join(run.out, "go"), "");
    const end = await run.ended;
    expect(end.code).toBe(0);
    expect(end.text).toContain(`eval temp folder kept: ${root}`);
    expect(end.text).toContain("not as it was made: added docs/by-a-session.txt");
    expect(existsSync(join(workspace, "docs", "by-a-session.txt"))).toBe(true);
    expect(kinds(root)).toEqual(KINDS);
    expect(leftovers(run.temp, { remove: true, now: later }).runs).toEqual([{ path: root, why: expect.stringContaining("docs/by-a-session.txt") }]);
    expect(kinds(root)).toEqual(KINDS);
  }, 90_000);

  test.concurrent("EVAL_KEEP_TEMP=1 keeps the folder, also from eval:clean and after any time", async () => {
    const run = start("passes", { more: { EVAL_KEEP_TEMP: "1" } });
    const { root } = await made(run);
    const end = await run.ended;
    expect(end.code).toBe(0);
    expect(end.text).toContain(`eval temp folder kept: ${root}\n    kept on purpose`);
    expect(leftovers(run.temp, { remove: true, now: later }).runs).toEqual([{ path: root, why: expect.stringContaining("kept on purpose") }]);
    expect(kinds(root)).toEqual(KINDS);
  }, 90_000);

  (windows ? test.concurrent : test.skip)("a folder that a process stands in stays whole, and the run is still green", async () => {
    const run = start("waits");
    const { root, workspace } = await made(run);
    const before = files(root);
    const session = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { cwd: workspace, stdio: "ignore" });
    try {
      await sleep(500);
      writeFileSync(join(run.out, "go"), "");
      const end = await run.ended;
      expect(end.code).toBe(0);
      expect(end.text).toContain(`eval temp folder not removed: ${root}`);
      expect(files(root)).toEqual(before);
    } finally {
      const gone = new Promise((done) => session.once("exit", done));
      session.kill();
      await gone;
    }
    expect(leftovers(run.temp, { remove: true, now: later }).runs).toEqual([{ path: root, why: undefined }]);
    expect(left(run.temp)).toEqual([]);
  }, 90_000);

  test.concurrent("a link in the place of the root: what it leads to stays whole, and the run is still green", async () => {
    const run = start("waits");
    const { root } = await made(run);
    const target = join(mkdtempSync(join(base, "target-")), "moved");
    renameSync(root, target);
    symlinkSync(target, root, "junction");
    const before = contents(target);
    writeFileSync(join(run.out, "go"), "");
    const end = await run.ended;
    expect(contents(target)).toEqual(before);
    expect(lstatSync(root).isSymbolicLink()).toBe(true);
    expect([end.code, end.text]).toEqual([0, expect.stringContaining(`eval temp folder kept: ${root}\n    not a folder`)]);
  }, 90_000);

  test.concurrent("killed: the folder is left alone for a day and can go then", async () => {
    const { temp, root } = await killed("waits");
    expect(kinds(root)).toEqual(KINDS);
    expect(leftovers(temp, { remove: true }).runs).toEqual([{ path: root, why: "younger than 24 hours" }]);
    expect(leftovers(temp, { now: later }).runs).toEqual([{ path: root, why: undefined }]);
    expect(kinds(root), "listing changed something").toEqual(KINDS);
    leftovers(temp, { remove: true, now: later });
    expect(left(temp)).toEqual([]);
  }, 90_000);

  test.concurrent("killed after a copy was changed, or with EVAL_KEEP_TEMP=1: it stays", async () => {
    const [changed, kept] = await Promise.all([killed("changes a copy"), killed("waits", { EVAL_KEEP_TEMP: "1" })]);
    for (const [run, why] of [[changed, "docs/by-a-session.txt"], [kept, "kept on purpose"]] as const) {
      expect(leftovers(run.temp, { remove: true, now: later }).runs).toEqual([{ path: run.root, why: expect.stringContaining(why) }]);
      expect(kinds(run.root)).toEqual(KINDS);
    }
  }, 90_000);

  // The main process dies at the n-th removal in the renamed root: nothing is gone yet; one folder is, its record is not; both are.
  test.concurrent.each([[1, 3], [2, 2], [3, 2]])("killed between the rename and removal %i: eval:clean goes on", async (at, folders) => {
    const dies = join(mkdtempSync(join(base, "dies-")), "dies.mjs");
    writeFileSync(dies, `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const rm = fs.rmSync;
      let n = 0;
      fs.rmSync = (path, ...rest) => {
        if (String(path).includes(".deleting") && ++n === ${at}) process.kill(process.pid, "SIGKILL");
        return rm(path, ...rest);
      };
      syncBuiltinESMExports();
    `);
    const run = start("passes", { more: { NODE_OPTIONS: `--import ${pathToFileURL(dies)}` } });
    const { root } = await made(run);
    expect((await run.ended).code).not.toBe(0);
    expect(left(run.temp)).toEqual([`${basename(root)}.deleting`]);
    expect(kinds(`${root}.deleting`)).toHaveLength(folders);
    expect(readdirSync(`${root}.deleting`).filter((f) => f.endsWith(".json")), "run.json and the records").toHaveLength(at === 3 ? 3 : 4);
    expect(leftovers(run.temp, { remove: true }).runs).toEqual([{ path: `${root}.deleting`, why: "younger than 24 hours" }]);
    expect(leftovers(run.temp, { remove: true, now: later }).runs).toEqual([{ path: `${root}.deleting`, why: undefined }]);
    expect(left(run.temp)).toEqual([]);
  }, 90_000);
});

describe("what eval:clean leaves alone", () => {
  let temp = "";
  let root = "";
  let copy = "";
  /** A number no process has: that of one that has ended. */
  let ended = 0;

  beforeAll(async () => {
    const child = spawn(process.execPath, ["-e", ""]);
    ended = child.pid!;
    await new Promise((done) => child.on("close", done));
  });
  const entries = () => JSON.parse(readFileSync(join(`${root}.deleting`, `${basename(copy)}.json`), "utf8")).entries;

  beforeEach(() => {
    temp = mkdtempSync(join(base, "clean-"));
    for (const k of ["TEMP", "TMP", "TMPDIR"]) vi.stubEnv(k, temp);
    vi.stubEnv(TEMP_ROOT_ENV, undefined);
    vi.stubEnv("EVAL_KEEP_TEMP", undefined);
    root = startTempRoot();
    copy = tempFolder("marketplace-eval-ws-", (dir) => {
      mkdirSync(join(dir, "docs"));
      writeFileSync(join(dir, "docs", "a.md"), "a");
      writeFileSync(join(dir, "b.md"), "b");
    });
    for (const f of [join(root, "run.json"), `${copy}.json`]) edit(f, { pid: ended });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    syncBuiltinESMExports();
  });

  const clean = (now = later) => leftovers(temp, { remove: true, now });
  /** It is skipped for this reason, and nothing in the temp folder has changed. */
  function stays(why: string, now = later): void {
    const before = contents(temp);
    expect(clean(now).runs.map((r) => r.why)).toEqual([expect.stringContaining(why)]);
    expect(contents(temp)).toEqual(before);
  }
  const reason = (remove: boolean) => leftovers(temp, { remove, now: later }).runs.find((r) => r.path === root)!.why ?? "nothing against it";
  /** Every synchronous call of `node:fs` that `run` makes, with its first argument. */
  function fsCalls(run: () => void): [string, string][] {
    const all = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
    const calls: [string, string][] = [];
    for (const name of Object.keys(all).filter((k) => k.endsWith("Sync"))) {
      const real = all[name];
      vi.spyOn(all, name).mockImplementation((...args) => (calls.push([name, String(args[0])]), real(...args)));
    }
    syncBuiltinESMExports();
    try {
      run();
    } finally {
      vi.restoreAllMocks();
      syncBuiltinESMExports();
    }
    return calls;
  }
  /** Put a link in the place of a file. Windows does not let every account make one; there `lstat` is made to say it is one. */
  function linkInstead(file: string): void {
    const target = join(mkdtempSync(join(base, "target-")), basename(file));
    renameSync(file, target);
    try {
      symlinkSync(target, file);
    } catch (e) {
      if (!windows) throw e;
      renameSync(target, file);
      const real = fs.lstatSync;
      vi.spyOn(fs, "lstatSync").mockImplementation(((path: string, ...rest: []) =>
        path === file ? { isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true } : real(path, ...rest)) as typeof real);
      syncBuiltinESMExports();
    }
  }

  test("control: without any of the reasons below it is removed", () => {
    expect(clean().runs).toEqual([{ path: root, why: undefined }]);
    expect(readdirSync(temp)).toEqual([]);
  });

  test.each([
    ["run.json is missing", () => rmSync(join(root, "run.json"))],
    ["run.json is damaged", () => writeFileSync(join(root, "run.json"), readFileSync(join(root, "run.json"), "utf8").slice(0, -5))],
    ["run.json is damaged", () => edit(join(root, "run.json"), { schema: 2 })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { root: "marketplace-eval-run-Other1" })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { started: "yesterday" })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { started: 0 })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { started: "2021-02-31T12:00:00.000Z" })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { started: "2021-02-28" })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { started: "2021-02-28T12:00:00.000+02:00" })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { started: "-000001-01-01T00:00:00.000Z" })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { keep: undefined })],
    ["run.json is damaged", () => edit(join(root, "run.json"), { invocation_id: "" })],
    ["run.json is damaged", () => { for (const f of [join(root, "run.json"), `${copy}.json`]) edit(f, { invocation_id: "a run" }); }],
    ["run.json is not a regular file", () => linkInstead(join(root, "run.json"))],
    ["has no record", () => rmSync(`${copy}.json`)],
    [".json is damaged", () => writeFileSync(`${copy}.json`, "{")],
    [".json is damaged", () => edit(`${copy}.json`, { invocation_id: "20261224T125036-3f9a1c82d7e04b65" })],
    [".json is damaged", () => edit(`${copy}.json`, { folder: "marketplace-eval-ws-Other1" })],
    [".json is damaged", () => { rmSync(copy, { recursive: true }); mkdirSync(copy); edit(`${copy}.json`, { entries: [] }); }],
    [".json is damaged", () => edit(`${copy}.json`, { entries: undefined })],
    [".json is damaged", () => { rmSync(join(copy, "b.md")); renameSync(root, `${root}.deleting`); edit(join(`${root}.deleting`, `${basename(copy)}.json`), { entries: { ...entries(), "b.md": 1 } }); }],
    [".json is damaged", () => { rmSync(join(copy, "b.md")); renameSync(root, `${root}.deleting`); edit(join(`${root}.deleting`, `${basename(copy)}.json`), { entries: { ...entries(), "gone/": "file" } }); }],
    ["was not made by the harness", () => writeFileSync(join(root, "notes.txt"), "mine")],
    ["was not made by the harness", () => mkdirSync(join(root, "marketplace-eval-ws-Other1.json"))],
    ["is gone", () => rmSync(copy, { recursive: true })],
  ])("%s (%#)", (why, spoil) => {
    spoil();
    stays(why);
  });

  test.each([
    ["changed docs/a.md", () => writeFileSync(join(copy, "docs", "a.md"), "A")],
    ["added c.md", () => writeFileSync(join(copy, "c.md"), "")],
    ["added __proto__", () => writeFileSync(join(copy, "__proto__"), "x")],
    ["added empty/", () => mkdirSync(join(copy, "empty"))],
    ["added link", () => symlinkSync(mkdtempSync(join(base, "target-")), join(copy, "link"), "junction")],
    ["missing b.md", () => rmSync(join(copy, "b.md"))],
  ])("a changed copy: %s", (why, change) => {
    change();
    stays(`${basename(copy)} is not as it was made: ${why}`);
    // The same when the removal had begun, except that things are missing then because they were removed.
    renameSync(root, `${root}.deleting`);
    if (why.startsWith("missing")) expect(clean().runs[0].why).toBeUndefined();
    else stays(why);
  });

  test.each([
    ["not a folder", () => { const target = join(mkdtempSync(join(base, "target-")), "moved"); renameSync(root, target); symlinkSync(target, root, "junction"); }],
    ["not made by this run", () => edit(join(root, "run.json"), { pid: ended })],
    ["not made by this run", () => { for (const f of [join(root, "run.json"), `${copy}.json`]) edit(f, { invocation_id: "20261224T125036-3f9a1c82d7e04b65" }); }],
    ["run.json is missing", () => rmSync(join(root, "run.json"))],
    ["run.json is not a regular file", () => linkInstead(join(root, "run.json"))],
  ])("nor does the end of a run remove it: %s (%#)", (why, spoil) => {
    edit(join(root, "run.json"), { pid: process.pid });
    spoil();
    const before = contents(temp); // through the link, if there is one
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    endTempRoot(root);
    expect(contents(temp)).toEqual(before);
    expect(warn.mock.calls).toEqual([[expect.stringMatching(new RegExp(`^  eval temp folder kept: .*\n    .*${why}`))]]);
  });

  describe.each([
    ["eval:clean", () => reason(false)],
    ["eval:clean --delete", () => reason(true)],
    ["the end of the run", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      endTempRoot(root);
      return warn.mock.calls.flat().join("\n");
    }],
  ])("%s", (way, look) => {
    beforeEach(() => edit(join(root, "run.json"), { pid: way === "the end of the run" ? process.pid : ended }));

    test.each([
      ["a link", (target: string) => symlinkSync(target, copy, "junction")],
      ["a file", () => writeFileSync(copy, "x")],
    ])("%s in the place of a copy: said, and neither followed nor read", (_, put) => {
      const target = mkdtempSync(join(base, "target-"));
      writeFileSync(join(target, "somebody-elses.txt"), "x");
      renameSync(copy, join(mkdtempSync(join(base, "moved-")), "copy"));
      put(target);
      const before = [contents(temp), contents(target)];
      let said = "";
      const calls = fsCalls(() => void (said = look()));
      expect(calls.filter(([, path]) => [copy, target].some((p) => path === p || path.startsWith(join(p, "/"))))).toEqual([]);
      expect(calls, "INCONCLUSIVE: the calls were not seen").toEqual(expect.arrayContaining([["readdirSync", root], ["readFileSync", `${copy}.json`]]));
      expect(said).toContain(`${basename(copy)} is not a folder`);
      expect(said).not.toContain("somebody-elses");
      expect([contents(temp), contents(target)]).toEqual(before);
    });

    test.each([
      ["an empty folder", "is there already", (at: string) => mkdirSync(at)],
      ["a link that leads nowhere", "is there already", (at: string) => symlinkSync(join(base, "nowhere"), at, "junction")],
      ["something that cannot be looked at", "cannot be looked at (EACCES)", (at: string) => {
        const real = fs.lstatSync;
        vi.spyOn(fs, "lstatSync").mockImplementation(((path: string, ...rest: []) => {
          if (path === at) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
          return real(path, ...rest);
        }) as typeof real);
      }],
    ])("%s has the name for the removal: both stay", (_, why, put) => {
      put(`${root}.deleting`);
      const real = fs.renameSync;
      // POSIX puts a folder in the place of an empty one and says nothing. Windows refuses, so here it is made to do the same.
      const rename = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (windows && existsSync(to)) rmdirSync(to);
        real(from, to);
      });
      syncBuiltinESMExports();
      const names = () => readdirSync(temp).sort();
      const before = [names(), contents(root)];
      const said = look();
      expect([names(), existsSync(root) && contents(root)]).toEqual(before);
      expect(said).toContain(`${basename(root)}.deleting ${why}`);
      expect(rename).not.toHaveBeenCalled();
    });
  });

  test("a removal that has begun, without run.json", () => {
    renameSync(root, `${root}.deleting`);
    rmSync(join(`${root}.deleting`, "run.json"));
    stays("run.json is missing");
  });

  test("a run that is at work: its main process, or a worker", () => {
    edit(join(root, "run.json"), { pid: process.pid });
    stays(`process ${process.pid} runs`);
    edit(join(root, "run.json"), { pid: ended });
    edit(`${copy}.json`, { pid: process.pid });
    stays(`process ${process.pid} runs`);
  });

  test("one younger than a day, and one from the future", () => {
    const started = Date.parse(JSON.parse(readFileSync(join(root, "run.json"), "utf8")).started);
    stays("younger", started + MIN_AGE_MS - 1);
    stays("younger", started - 1);
    expect(clean(started + MIN_AGE_MS).runs[0].why).toBeUndefined();
  });

  test("folders from before runs had a root, whatever their age, and everything with another name", () => {
    clean();
    const old = ["eval-control-abc123", "marketplace-eval-agent-abc123", "marketplace-eval-plugins-abc123", "marketplace-eval-ws-abc123"];
    const others = ["b4-cfg-abc123", "marketplace-eval-run-abc123.old", "marketplace-eval-run-abc1234", "marketplace-eval-ws-abc12", "my-marketplace-eval-run-abc123"];
    for (const f of [...old, ...others]) {
      mkdirSync(join(temp, f));
      writeFileSync(join(temp, f, "x"), "x");
    }
    const target = mkdtempSync(join(base, "target-"));
    writeFileSync(join(target, "run.json"), "{}");
    symlinkSync(target, join(temp, "marketplace-eval-run-linked"), "junction");
    writeFileSync(join(temp, "marketplace-eval-run-a1file"), "x");
    const before = files(temp);
    const found = clean();
    expect(found.unowned.map((f) => basename(f)).sort()).toEqual(old);
    expect(found.runs.map((r) => [basename(r.path), r.why])).toEqual([["marketplace-eval-run-a1file", "not a folder"], ["marketplace-eval-run-linked", "not a folder"]]);
    expect(files(temp)).toEqual(before);
    expect(readdirSync(target)).toEqual(["run.json"]);
  });

  test("a link that was in a copy from the start goes, what it points to stays", () => {
    const target = mkdtempSync(join(base, "target-"));
    writeFileSync(join(target, "keep.txt"), "x");
    edit(join(root, "run.json"), { pid: process.pid });
    tempFolder("marketplace-eval-ws-", (dir) => symlinkSync(target, join(dir, "link"), "junction"));
    endTempRoot(root);
    expect(readdirSync(temp)).toEqual([]);
    expect(readdirSync(target)).toEqual(["keep.txt"]);
  });

  test("a copy that could not be finished leaves nothing", () => {
    edit(join(root, "run.json"), { pid: process.pid });
    const before = files(root);
    expect(() => tempFolder("marketplace-eval-ws-", (dir) => { writeFileSync(join(dir, "x"), ""); throw new Error("disk full"); })).toThrow("disk full");
    expect(files(root)).toEqual(before);
  });

  test("the command lists without --delete, removes with it, and refuses anything else", async () => {
    edit(join(root, "run.json"), { started: new Date(Date.now() - 2 * MIN_AGE_MS).toISOString() });
    mkdirSync(join(temp, "marketplace-eval-ws-abc123"));
    const command = (...args: string[]) =>
      new Promise<[number | null, string]>((done) => {
        const child = spawn(process.execPath, ["--import", "tsx", "src/clean.ts", ...args], { cwd: EVALS_DIR });
        let text = "";
        child.stdout.on("data", (d) => (text += d));
        child.stderr.on("data", (d) => (text += d));
        child.on("close", (code) => done([code, text]));
      });
    const before = files(temp);
    expect(await command("--force")).toEqual([2, expect.stringContaining("usage")]);
    expect(await command()).toEqual([0, expect.stringMatching(/can go {3}.*marketplace-eval-run-[\s\S]*skipped {2}1 folder of runs before[\s\S]*1 can go, 1 skipped/)]);
    expect(files(temp).filter((f) => !f.startsWith("tsx-"))).toEqual(before);
    expect(await command("--delete")).toEqual([0, expect.stringContaining("1 removed, 1 skipped")]);
    expect(left(temp)).toEqual(["marketplace-eval-ws-abc123"]);
  }, 60_000);
});

describe("who gets the root of a run", () => {
  let temp = "";
  beforeEach(() => {
    temp = mkdtempSync(join(base, "whose-"));
    for (const k of ["TEMP", "TMP", "TMPDIR"]) vi.stubEnv(k, temp);
    vi.stubEnv(TEMP_ROOT_ENV, undefined);
    vi.stubEnv("EVAL_KEEP_TEMP", undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  /** A script of its own, started from here with everything that is in this environment. Returns the folder it made. */
  async function script(more: Record<string, string>): Promise<string> {
    const file = join(mkdtempSync(join(base, "out-")), "script.mts");
    writeFileSync(file, `import { tempFolder } from ${JSON.stringify(pathToFileURL(join(EVALS_DIR, "src/temp-root.ts")).href)};
      tempFolder("eval-control-"); console.log(tempFolder("eval-control-"));`);
    const child = spawn(process.execPath, ["--import", "tsx", file], { cwd: EVALS_DIR, env: { ...process.env, ...more } });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.stderr.on("data", (d) => (text += d));
    await new Promise((done) => child.on("close", done));
    const folder = text.match(/^\S.*eval-control-\w{6}$/m)?.[0];
    if (!folder) throw new Error(`INCONCLUSIVE: the script made no folder: ${text}`);
    return folder;
  }

  test("a script gets one of its own for all its folders, and it is gone when the script ends", async () => {
    const folder = await script({});
    expect(basename(dirname(folder))).toMatch(/^marketplace-eval-run-\w{6}$/);
    expect(left(temp)).toEqual([]);
  }, 60_000);

  test("also a script that was started by a run, or finds the path of any other folder", async () => {
    const root = startTempRoot(); // made by this process, which is also the parent of the script
    tempFolder("eval-control-");
    const other = mkdtempSync(join(base, "other-"));
    const made: string[] = [];
    for (const given of [root, other]) {
      const before = contents(given);
      made.push(await script({ [TEMP_ROOT_ENV]: given, EVAL_KEEP_TEMP: "1" }));
      expect(contents(given)).toEqual(before);
    }
    endTempRoot(root);
    expect(existsSync(root)).toBe(false);
    expect(made.map((f) => existsSync(f)), "what the scripts wanted to keep").toEqual([true, true]);
    expect(new Set(made.map((f) => dirname(f))).size).toBe(2);
  }, 60_000);

  test.each([
    ["is not set", () => undefined],
    ["it is gone", () => join(base, "no-such-folder")],
    ["run.json is missing", () => mkdtempSync(join(base, "other-"))],
    ["is of another run", (root: string) => (edit(join(root, "run.json"), { invocation_id: "20261224T125036-3f9a1c82d7e04b65" }), root)],
    ["is of another run", (root: string) => (edit(join(root, "run.json"), { pid: 1 }), root)],
  ])("a worker makes no folder where nobody would remove it: %s", (why, other) => {
    const given = other(startTempRoot());
    vi.stubEnv(TEMP_ROOT_ENV, given);
    const before = [contents(temp), given && existsSync(given) && contents(given)];
    expect(() => tempFolder("eval-control-")).toThrow(why);
    expect([contents(temp), given && existsSync(given) && contents(given)]).toEqual(before);
  });
});
