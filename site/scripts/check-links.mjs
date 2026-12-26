#!/usr/bin/env node
/**
 * Checks the `href` and `src` addresses in the HTML of the built site without the network: an internal one needs its
 * file and its fragment, none may be relative, and a link to a file of this repository on GitHub needs that file in git.
 * Not checked: other sites, other pages of GitHub (it counts both), and addresses inside JavaScript and CSS.
 *
 * Usage: node scripts/check-links.mjs [--dist <dir>] [--root <repoRoot>]
 *
 * Exits non-zero and names page, address and reason, so CI fails before deploying a dead link.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import config from '../astro.config.mjs';
import { argValue } from '../../scripts/lib/release-utils.mjs';
import { NOT_TRACKED, decode, kindOf, trackedPaths } from '../src/lib/markdown.js';

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dist = path.resolve(argValue(args, '--dist', path.join(siteDir, 'dist')));
const repoRoot = path.resolve(argValue(args, '--root', path.join(siteDir, '..')));
const tracked = trackedPaths(repoRoot);
const { marketplace } = JSON.parse(fs.readFileSync(path.join(dist, 'api', 'index.json'), 'utf8'));

function readPage(file) {
  const page = { ids: [], links: [] };
  // What a <template> holds is not on the page: its links count, its ids are no targets.
  const visit = (node, inTemplate) => {
    for (const { name, value } of node.attrs ?? []) {
      if (name === 'id' && !inTemplate) page.ids.push(value);
      if (name === 'href' || name === 'src') page.links.push(value);
    }
    for (const child of node.childNodes ?? []) visit(child, inTemplate);
    if (node.content) visit(node.content, true);
  };
  // Without scripting <noscript> holds elements, with it only text.
  visit(parse(fs.readFileSync(path.join(dist, file), 'utf8'), { scriptingEnabled: false }), false);
  return page;
}

const files = fs.readdirSync(dist, { recursive: true }).map((f) => f.split(path.sep).join('/'));
const pages = new Map(files.filter((f) => f.endsWith('.html')).map((f) => [f, readPage(f)]));

const NOT_CHECKED = Symbol('not checked');

/** What is wrong with the address, null if nothing is, or NOT_CHECKED if only the network could tell. */
function problemOf(link, from) {
  const github = `https://github.com/${marketplace.repo}/`;
  if (link.startsWith(github)) {
    const [, kind, file] = /^(blob|tree|raw)\/main\/?([^?#]*)/.exec(link.slice(github.length)) ?? [];
    if (!kind) return NOT_CHECKED;
    const found = kindOf(repoRoot, decode(file));
    if (!found) return 'the repository has no such file';
    if (!tracked.has(decode(file).replace(/\/$/, ''))) return NOT_TRACKED;
    return found === kind || (found === 'blob' && kind === 'raw') ? null : `on GitHub this is /${found}/, not /${kind}/`;
  }
  if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(link)) return NOT_CHECKED;

  const [address, fragment] = link.split('#');
  let target = from;
  if (address) {
    if (!address.startsWith(`${config.base}/`)) return `relative, or outside ${config.base}/`;
    target = decode(address.slice(config.base.length + 1).split('?')[0]);
    if (target === '' || target.endsWith('/')) target += 'index.html';
    if (!files.includes(target)) return 'the site has no such file';
  }
  if (fragment && !pages.get(target)?.ids.includes(decode(fragment))) return `there is no #${fragment} on the page`;
  return null;
}

const problems = [];
let count = 0;
let notChecked = 0;
for (const [file, { ids, links }] of pages) {
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push(`${file}: the id "${id}" is there twice`);
  for (const link of links) {
    count++;
    const problem = problemOf(link, file);
    if (problem === NOT_CHECKED) notChecked++;
    else if (problem) problems.push(`${file}: "${link}": ${problem}`);
  }
}
if (!count) problems.push(`no links found in ${dist}`);

if (problems.length) {
  console.error('Dead links in the built site:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`${count} links on ${pages.size} pages: ${count - notChecked} checked, ${notChecked} to other sites or other pages of GitHub not checked.`);
