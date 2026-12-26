/**
 * Preloaded by src/run-vitest.test.ts into every process that it starts (NODE_OPTIONS, so also into those that these start): the real
 * Vitest may count tests there and do nothing else. Some of those tests give the command under test the names of real evals, to see it
 * refuse them, and one that no longer does must fail them without opening a single model session. So this asks nothing of the command. It
 * sits in the process of Vitest itself and ends it before Vitest is loaded, whoever started it and for whatever reason.
 *
 * What the real Vitest was asked to do is written where fake-vitest.mjs writes what it was asked.
 */
import { appendFileSync } from "node:fs";

if (/[\\/]vitest\.mjs$/.test(process.argv[1] ?? "")) {
  const command = process.argv[2];
  if (command !== "list") {
    console.error(`only-list.mjs: the real vitest was to do "${command}" and was stopped`);
    process.exitCode = 86;
  }
  appendFileSync(JSON.parse(process.env.FAKE_VITEST).STARTED, `${command}\n`);
  if (command !== "list") process.exit();
}
