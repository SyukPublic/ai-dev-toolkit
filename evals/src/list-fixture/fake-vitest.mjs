/**
 * Vitest as eval:repeat and eval:benchmark see it, for src/run-vitest.test.ts. Preloaded into one of them (`--import`) it
 * puts itself in the place of the real one; started by it, it writes down its command and answers `list` with what
 * LIST says. A `run` does nothing, so a series that starts is seen and costs nothing.
 */
import cp from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);

if (process.argv[1] === self) {
  const command = process.argv[2];
  appendFileSync(process.env.STARTED, `${command}\n`);
  if (command === "list") {
    const { out = "", err = "", code = 0 } = JSON.parse(process.env.LIST);
    process.stdout.write(out);
    process.stderr.write(err);
    process.exitCode = code;
  }
} else {
  for (const name of ["spawn", "spawnSync"]) {
    const real = cp[name];
    cp[name] = (command, args, ...rest) => real(command, args.map((a) => (/vitest\.mjs$/.test(a) ? self : a)), ...rest);
  }
  syncBuiltinESMExports();
}
