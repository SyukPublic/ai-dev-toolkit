/**
 * What the test files register, without Vitest: neither its search for files, nor its collector, nor its reporters.
 * src/vitest-list.test.ts compares `vitest list` with it.
 *
 *   TSX_TSCONFIG_PATH=src/list-fixture/tsconfig.stub.json node --import tsx src/list-fixture/collect.ts <out.json> [folder]
 *
 * Without a folder it takes the files that vitest.config.ts is meant to select, by a rule written down here a second time, on
 * purpose: a file that the config loses is then missed. A file that does not load ends it with an error. It also says which
 * files make folders while they are loaded: that work belongs into a hook, a list has no use for it.
 */

import { readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { EVALS_DIR } from "../artifacts/paths.js";
import { loading, registered } from "./vitest-stub.js";

const [out, folder] = process.argv.slice(2);

function filesIn(dir: string): string[] {
  return readdirSync(join(EVALS_DIR, dir), { withFileTypes: true }).flatMap((e) => {
    const path = dir ? `${dir}/${e.name}` : e.name;
    return e.name === "node_modules" ? [] : e.isDirectory() ? filesIn(path) : [path];
  });
}
const wanted = (f: string): boolean =>
  folder
    ? f.endsWith(".eval.ts")
    : (f.endsWith(".eval.ts") || /^src\/.*\.test\.ts$/.test(f)) && !/^(workspace-template|src\/[a-z]+-fixture)\//.test(f);

const folders = (): string[] => readdirSync(tmpdir()).filter((f) => /^(marketplace-)?eval-/.test(f));

const files = filesIn(folder ?? "").filter(wanted);
const prepares: string[] = [];
for (const f of files) {
  const before = folders().length;
  loading(f);
  await import(pathToFileURL(join(EVALS_DIR, f)).href);
  if (folders().length > before) prepares.push(f);
}
writeFileSync(out, JSON.stringify({ files, registered, prepares }));
process.exit(0); // whatever a file opened while it was loaded
