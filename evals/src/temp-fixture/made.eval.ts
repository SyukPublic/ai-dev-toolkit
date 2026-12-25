/** Makes every kind of folder a run makes, says where, and then ends in the way FIXTURE names. No model. */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, expect, test } from "vitest";
import { TEMP_ROOT_ENV, tempFolder } from "../temp-root.js";
import { evalPlugins, evalWorkspace } from "../workspace.js";

const { FIXTURE: how, FIXTURE_OUT: out = "" } = process.env;

// While the file is loaded, as some suites do: so `vitest list` and a `-t` that matches nothing make folders too.
const workspace = evalWorkspace();
evalPlugins();
tempFolder("eval-control-");
if (how === "changes a copy") writeFileSync(join(workspace, "docs", "by-a-session.txt"), "x");
writeFileSync(join(out, "made.json"), JSON.stringify({ root: process.env[TEMP_ROOT_ENV], workspace, worker: process.pid }));

if (how === "hook throws") afterAll(() => { throw new Error("the suite's own hook"); });

test("ends", async () => {
  if (how === "fails") throw new Error("a red case");
  if (how === "times out") await new Promise(() => {});
  if (how === "worker dies") process.kill(process.pid, "SIGKILL");
  if (how === "waits" || how === "changes a copy") while (!existsSync(join(out, "go"))) await sleep(50);
  expect(existsSync(join(workspace, "CLAUDE.md"))).toBe(true);
}, how === "times out" ? 500 : 60_000);
