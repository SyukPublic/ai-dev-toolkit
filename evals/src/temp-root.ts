/**
 * The throwaway folders of a run, and how they go away again.
 *
 *   <tmp>/marketplace-eval-run-XXXXXX/          one per run; made and removed by its main process (global-setup.ts)
 *   ├── run.json                                whose it is: invocation id, pid, start, EVAL_KEEP_TEMP
 *   ├── marketplace-eval-ws-XXXXXX/             a copy that sessions work with
 *   └── marketplace-eval-ws-XXXXXX.json         what was in it when it was finished
 *
 * The main process does it because nothing in a worker is sure to run (vitest 2.1.9 on Windows): the `exit` event never
 * came, and an `afterAll` is left out when the worker dies, another hook throws, or `-t` matches nothing.
 *
 * Everything that decides whether a folder may go is on disk, so `eval:clean` decides the same after a run was killed.
 * What is not known for certain stays: a record that is missing or damaged, anything the harness did not make, and a copy
 * that has changed. Files that a session wrote have been the only sign that a tool was not blocked.
 */

import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, rmdirSync, writeFileSync, type Stats } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { currentInvocationId } from "./run-id.js";

/** How the main process tells its workers where to make folders. Everything a run starts inherits it: `currentTempRoot`. */
export const TEMP_ROOT_ENV = "EVAL_TEMP_ROOT";
const RUN_FILE = "run.json";
/** Added to the name of a root whose removal has begun. */
const DELETING = ".deleting";
const ROOT = /^marketplace-eval-run-[A-Za-z0-9]{6}(\.deleting)?$/;
const COPY = /^(marketplace-eval-(ws|plugins|agent)|eval-control)-[A-Za-z0-9]{6}$/;
const HOURS = 3600_000;
/** `eval:clean` leaves a younger run alone, whatever its processes look like. */
export const MIN_AGE_MS = 24 * HOURS;

interface RunRecord {
  schema: 1;
  root: string;
  invocation_id: string;
  pid: number;
  started: string;
  keep: boolean;
}

/** Written when a copy is finished, so a folder without one was never given to a session, or its record is lost. */
interface CopyRecord {
  schema: 1;
  folder: string;
  invocation_id: string;
  /** The worker that made it. */
  pid: number;
  entries: Record<string, string>;
}

/** Make the root of this run and tell the workers. */
export function startTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "marketplace-eval-run-"));
  const run: RunRecord = {
    schema: 1,
    root: basename(root),
    invocation_id: currentInvocationId(),
    pid: process.pid,
    started: new Date().toISOString(),
    keep: process.env.EVAL_KEEP_TEMP === "1",
  };
  writeFileSync(join(root, RUN_FILE), JSON.stringify(run));
  process.env[TEMP_ROOT_ENV] = root;
  return root;
}

const ofThisRun = (run: RunRecord, pid: number): boolean => run.pid === pid && run.invocation_id === currentInvocationId();

/**
 * The root this process made, or, in a worker, the one its vitest process made. A script gets one of its own, whatever
 * started it and whatever it inherited: there is no main process to remove it, and there the `exit` event does come.
 *
 * Vitest sets the global in the worker itself. Its environment variables would not do, a script started by a test has them too.
 */
function currentTempRoot(): string {
  const given = process.env[TEMP_ROOT_ENV];
  const run = given ? readRun(given) : "it is not set";
  const worker = "__vitest_worker__" in globalThis;
  if (typeof run !== "string" && (ofThisRun(run, process.pid) || (worker && ofThisRun(run, process.ppid)))) return given!;
  // Nobody would remove what a worker makes elsewhere.
  if (worker) throw new Error(`${TEMP_ROOT_ENV} is not the temp folder of this run (${given}): ${typeof run === "string" ? run : "it is of another run"}`);
  const own = startTempRoot();
  process.once("exit", () => endTempRoot(own));
  return own;
}

const REMOVE = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;

/** With the patience of REMOVE, which `renameSync` has no option for: a file closed just now can still be held. */
function rename(from: string, to: string): void {
  for (let left = REMOVE.maxRetries; ; left--) {
    try {
      return renameSync(from, to);
    } catch (e) {
      if (!left) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, REMOVE.retryDelay);
    }
  }
}

/** Make a folder for sessions, fill it, and record what is in it. */
export function tempFolder(prefix: string, fill: (dir: string) => void = () => {}): string {
  const dir = mkdtempSync(join(currentTempRoot(), prefix));
  try {
    fill(dir);
  } catch (e) {
    try {
      rmSync(dir, REMOVE);
    } catch {
      // It stays without a record, and the reason why it was not finished matters more.
    }
    throw e;
  }
  const copy: CopyRecord = {
    schema: 1,
    folder: basename(dir),
    invocation_id: currentInvocationId(),
    pid: process.pid,
    entries: entriesOf(dir),
  };
  writeFileSync(`${dir}.json`, JSON.stringify(copy));
  return dir;
}

/** Everything below a folder: the hash of a file, the target of a link (not followed), and the directories. */
function entriesOf(dir: string, below = ""): Record<string, string> {
  const out: Record<string, string> = Object.create(null); // a file can have any name, `__proto__` too
  for (const e of readdirSync(join(dir, below), { withFileTypes: true })) {
    const name = below + e.name;
    if (e.isSymbolicLink()) out[name] = `link ${readlinkSync(join(dir, name))}`;
    else if (e.isDirectory()) Object.assign(out, { [`${name}/`]: "directory" }, entriesOf(dir, `${name}/`));
    else out[name] = e.isFile() ? createHash("sha256").update(readFileSync(join(dir, name))).digest("hex") : "neither file nor directory";
  }
  return out;
}

/** Exactly what `newRunId` and `toISOString` write. `Date` alone takes 31 February for 3 March, and 0 for 1970. */
const isId = (id: unknown): boolean => typeof id === "string" && /^\d{8}T\d{6}-[0-9a-f]{16}$/.test(id);
const isTime = (t: unknown): boolean => typeof t === "string" && t.length === 24 && new Date(t).toISOString() === t;
/** Exactly what `entriesOf` returns. */
const areEntries = (entries: unknown): boolean =>
  typeof entries === "object" && entries !== null && !Array.isArray(entries) &&
  Object.entries(entries).every(([name, what]) =>
    name.endsWith("/") ? what === "directory" : typeof what === "string" && /^([0-9a-f]{64}$|link |neither file nor directory$)/.test(what),
  );

/** A record, or why there is none. A half-written one does not parse. `valid` may throw. */
function readRecord<T extends RunRecord | CopyRecord>(file: string, valid: (r: T) => boolean): T | string {
  let text: string;
  try {
    if (!lstatSync(file).isFile()) return `${basename(file)} is not a regular file`;
    text = readFileSync(file, "utf8");
  } catch (e) {
    return `${basename(file)} ${(e as NodeJS.ErrnoException).code === "ENOENT" ? "is missing" : `cannot be read (${e})`}`;
  }
  try {
    const r = JSON.parse(text) as T;
    if (r.schema === 1 && isId(r.invocation_id) && Number.isInteger(r.pid) && r.pid > 0 && valid(r)) return r;
  } catch {
    // the same as one that says something else
  }
  return `${basename(file)} is damaged or not a record of this folder`;
}

/** What is at a path, or why that is not known; undefined when nothing is. A link is not followed. */
function at(path: string): Stats | string | undefined {
  try {
    return lstatSync(path);
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    return code === "ENOENT" ? undefined : `cannot be looked at (${code})`;
  }
}

/** Whose a root is, or why it is not known. What a link leads to is somebody else's. */
function readRun(root: string): RunRecord | string {
  const here = at(root);
  if (typeof here === "string") return here;
  if (!here?.isDirectory()) return here ? "not a folder" : "it is gone";
  return readRecord<RunRecord>(
    join(root, RUN_FILE),
    (r) => r.root === basename(root).replace(DELETING, "") && isTime(r.started) && typeof r.keep === "boolean",
  );
}

const some = (names: string[]): string => names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "");

/**
 * Look at everything in a root. `why`: the reason it has to stay, or undefined when all of it is known, was made by this
 * one run, and is as it was made. `pids`: the processes that worked with it. `run`: whose it is, if that is known.
 *
 * In a root whose removal has begun things are missing because they were removed. What is still there has to be as it was.
 */
function inspect(root: string): { why?: string; run?: RunRecord; pids: number[] } {
  const run = readRun(root);
  if (typeof run === "string") return { why: run, pids: [] };
  const pids = [run.pid];
  if (run.keep) return { why: "kept on purpose (EVAL_KEEP_TEMP=1)", run, pids };
  const begun = root.endsWith(DELETING);
  const there = new Map(readdirSync(root, { withFileTypes: true }).map((e) => [e.name, e]));
  there.delete(RUN_FILE);
  const problems: string[] = [];

  for (const [name, entry] of there) {
    if (COPY.test(name)) {
      if (!entry.isDirectory()) problems.push(`${name} is not a folder`);
      else if (!there.has(`${name}.json`)) problems.push(`${name} has no record: not finished, or the record is lost`);
      continue;
    }
    const folder = name.replace(/\.json$/, "");
    if (folder === name || !COPY.test(folder) || !entry.isFile()) {
      problems.push(`${name} was not made by the harness`);
      continue;
    }
    const copy = readRecord<CopyRecord>(
      join(root, name),
      (r) => r.folder === folder && r.invocation_id === run.invocation_id && areEntries(r.entries),
    );
    if (typeof copy === "string") {
      problems.push(copy);
      continue;
    }
    pids.push(copy.pid);
    const made = there.get(folder);
    if (!made) {
      if (!begun) problems.push(`${folder} is gone`);
      continue;
    }
    if (!made.isDirectory()) continue; // told above; a link is not followed
    const now = entriesOf(join(root, folder));
    const added = Object.keys(now).filter((f) => !Object.hasOwn(copy.entries, f));
    const changed = Object.keys(now).filter((f) => Object.hasOwn(copy.entries, f) && copy.entries[f] !== now[f]);
    const missing = begun ? [] : Object.keys(copy.entries).filter((f) => !Object.hasOwn(now, f));
    const parts = Object.entries({ added, changed, missing }).flatMap(([what, files]) => (files.length ? `${what} ${some(files)}` : []));
    if (parts.length) problems.push(`${folder} is not as it was made: ${parts.join("; ")}`);
  }
  if (!begun) {
    // On POSIX `rename` puts a folder in the place of an empty one and says nothing.
    const taken = at(root + DELETING);
    if (taken) problems.push(`${basename(root)}${DELETING} ${typeof taken === "string" ? taken : "is there already"}`);
  }
  return { why: problems.length ? problems.join("\n    ") : undefined, run, pids };
}

/**
 * Remove a root that `inspect` has nothing against; it has also seen that the new name is free. Renamed first: on Windows
 * that fails and touches nothing while a process stands in the folder, where a removal would empty it before it fails.
 * That it succeeds proves nothing.
 *
 * Every folder goes before its record and run.json goes last, so what a crash leaves still says whose it is and what it
 * was, and `eval:clean` can go on.
 */
function removeRoot(root: string): void {
  const dir = root.endsWith(DELETING) ? root : root + DELETING;
  if (dir !== root) rename(root, dir);
  for (const name of readdirSync(dir)) {
    if (!COPY.test(name)) continue;
    rmSync(join(dir, name), REMOVE);
    rmSync(join(dir, `${name}.json`), REMOVE);
  }
  for (const name of readdirSync(dir)) if (COPY.test(name.replace(/\.json$/, ""))) rmSync(join(dir, name), REMOVE);
  const left = readdirSync(dir).filter((name) => name !== RUN_FILE);
  if (left.length) throw new Error(`something else is in it now: ${some(left)}`);
  rmSync(join(dir, RUN_FILE), REMOVE);
  rmdirSync(dir);
}

/**
 * The end of a run, in the process that made the root: only that one removes it without being asked. Whatever happens
 * here, the result of the run stays what it is.
 */
export function endTempRoot(root: string): void {
  try {
    const { why: found, run } = inspect(root);
    const why = found ?? (ofThisRun(run!, process.pid) ? undefined : "not made by this run");
    if (why) console.warn(`  eval temp folder kept: ${root}\n    ${why}`);
    else removeRoot(root);
  } catch (e) {
    console.warn(`  eval temp folder not removed: ${root} (${e instanceof Error ? e.message : e})\n    pnpm eval:clean lists what is left`);
  }
}

/** Does a process with this number run? It can be another one by now; then the folder stays, which is the safe mistake. */
function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export interface Leftover {
  path: string;
  /** Why it stays. Undefined: it can go, or has gone. */
  why?: string;
}

export interface Leftovers {
  /** The roots of runs. */
  runs: Leftover[];
  /** Folders made before runs had a root. A name and an age do not prove whose they are, so they are only counted. */
  unowned: string[];
}

/** What other runs left in a temp folder. With `remove`, those that may go are removed, each right after it was looked at. */
export function leftovers(dir: string, { remove = false, now = Date.now() } = {}): Leftovers {
  const out: Leftovers = { runs: [], unowned: [] };
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (COPY.test(e.name) && e.isDirectory()) out.unowned.push(path);
    if (!ROOT.test(e.name)) continue;
    let why: string | undefined;
    try {
      why = reasonToLeave(path, now);
      if (!why && remove) removeRoot(path);
    } catch (error) {
      why = `not removed: ${error instanceof Error ? error.message : error}`;
    }
    out.runs.push({ path, why });
  }
  return out;
}

function reasonToLeave(root: string, now: number): string | undefined {
  const { why, run, pids } = inspect(root);
  if (why) return why;
  if (!(now - Date.parse(run!.started) >= MIN_AGE_MS)) return "younger than 24 hours";
  const alive = pids.filter(runs);
  return alive.length ? `process ${alive.join(", ")} runs: this run, or another program under its number` : undefined;
}
