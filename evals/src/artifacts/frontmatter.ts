/** Frontmatter read the way Claude Code tolerates it, not as strict YAML. */

import matter from "gray-matter";

/**
 * Each top-level `key: value` line becomes key → the rest of the line, so an unquoted value containing ": "
 * (e.g. "Trigger terms: x") is kept verbatim instead of throwing. gray-matter's default js-yaml engine rejects
 * such a plain scalar. This covers the flat, single-line frontmatter every SKILL.md uses; it does NOT support
 * folded / multiline (`>` / `|`) values.
 */
export function tolerantYaml(block: string): Record<string, any> {
  const fm: Record<string, any> = {};
  for (const line of block.split(/\r?\n/)) {
    const i = line.indexOf(": ");
    if (i > 0 && /^[A-Za-z][\w-]*$/.test(line.slice(0, i))) fm[line.slice(0, i)] = line.slice(i + 2);
  }
  return fm;
}

/** YAML where the block is YAML, line by line where it is not. */
export function frontmatter(md: string): Record<string, any> {
  try {
    return matter(md, {}).data; // the empty options keep gray-matter from caching a failed parse as `{}`
  } catch {
    return matter(md, { engines: { yaml: { parse: tolerantYaml } }, language: "yaml" }).data;
  }
}
