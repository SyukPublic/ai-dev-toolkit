/**
 * What killed runs left in the temp folder. A run that ends removes its own folders (temp-root.ts).
 *
 *   pnpm eval:clean             list it, change nothing
 *   pnpm eval:clean --delete    remove what is known to be a finished run's and unchanged
 */

import { tmpdir } from "node:os";
import { leftovers } from "./temp-root.js";

const args = process.argv.slice(2);
if (args.some((a) => a !== "--delete")) {
  console.error("usage: pnpm eval:clean [--delete]");
  process.exit(2);
}
const remove = args.includes("--delete");
const { runs, unowned } = leftovers(tmpdir(), { remove });
const go = runs.filter((r) => !r.why);
const stay = runs.filter((r) => r.why);

for (const r of go) console.log(`${remove ? "removed" : "can go "}  ${r.path}`);
for (const r of stay) console.log(`skipped  ${r.path}\n    ${r.why}`);
if (unowned.length) {
  console.log(
    `skipped  ${unowned.length} folder${unowned.length === 1 ? "" : "s"} of runs before folders had an owner, such as ${unowned[0]}\n` +
      "    the name and the age do not prove whose they are; look at them and remove them by hand",
  );
}
console.log(`${go.length} ${remove ? "removed" : "can go"}, ${stay.length + unowned.length} skipped${go.length && !remove ? "; pnpm eval:clean --delete removes them" : ""}`);
if (stay.some((r) => r.why!.startsWith("not removed"))) process.exitCode = 1;
