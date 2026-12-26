/**
 * A result that took sessions to make is saved whole under its name or not at all, and never in the place of another file.
 */

import { randomUUID } from "node:crypto";
import { closeSync, linkSync, lstatSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Whether anything has this name. A link that leads nowhere has it too, and `existsSync`, which follows links, does not see it. */
export const isTaken = (file: string): boolean => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

/**
 * The text goes to a file beside it, which is then linked to the name. To link is one step and replaces nothing: if something has the
 * name by then, it fails with EEXIST. The only file ever removed is the one made here, under a name that no other process can have, so
 * whatever happens to `file` in the meantime is left as it is. Needs a file system with hard links, which FAT and exFAT have not.
 */
export function saveNew(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const own = `${file}.${randomUUID()}.tmp`;
  const fd = openSync(own, "wx");
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    linkSync(own, file);
  } finally {
    try {
      unlinkSync(own);
    } catch (e) {
      // No reason to call a series lost that has its name by now, nor to hide why another has none.
      console.error(`${own} could not be removed: ${e instanceof Error ? e.message : e}`);
    }
  }
}
