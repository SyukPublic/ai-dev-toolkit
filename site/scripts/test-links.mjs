#!/usr/bin/env node
/** Link tests: how Markdown links become links of the site, and that check-links.mjs notices a dead one. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRenderer, gitEnv } from '../src/lib/markdown.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
// Only 7 gives an argument, the variable that it has set. The folder is deleted, so no argument may name it.
const RERUNS = new Map([['GIT_DIR', 'links-git-dir'], ['GIT_INDEX_FILE', 'links-git-index-file']]);
const args = process.argv.slice(2);
const [rerun] = args;
if (args.length > 1 || (args.length === 1 && !RERUNS.has(rerun))) {
  console.error('test-links.mjs takes no arguments');
  process.exit(2);
}
const outDir = path.resolve(scriptDir, '..', '.test-output', RERUNS.get(rerun) ?? 'links');
fs.rmSync(outDir, { recursive: true, force: true });

function write(dir, files) {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(outDir, dir, file)), { recursive: true });
    fs.writeFileSync(path.join(outDir, dir, file), content);
  }
  return path.join(outDir, dir);
}

const README = 'plugins/demo/README.md';
const SKILL = 'plugins/demo/skills/tidy/SKILL.md';
const AGENT = 'plugins/demo/agents/reader.md';
const COMMAND = 'plugins/demo/commands/sweep.md';
const files = {
  [README]: '',
  [SKILL]: '',
  [AGENT]: '---\nname: reader\n---\n# Reader\n',
  'plugins/demo/CHANGELOG.md': '# Changelog\n\n## 1.1.0 - 2026-01-02\n\n### Fixed\n\n## 1.0.0 - 2026-01-01\n\n### Fixed\n',
  'plugins/demo/skills/tidy/references/two words.md': '# Two words\n\n## The `end` & more\n',
  'plugins/demo/logo.png': '',
  'docs/RELEASES.md': '# Releases\n',
};
const root = write('repo', files);
const child = { plugin: 'demo' };
const site = {
  repo: 'owner/repo',
  base: '/base',
  artifacts: [
    { type: 'plugin', name: 'demo', path: 'plugins/demo', ...child },
    { type: 'skill', name: 'tidy', path: SKILL, ...child },
    { type: 'agent', name: 'reader', path: AGENT, ...child },
    { type: 'command', name: 'sweep', path: COMMAND, ...child },
  ],
};
const { render } = createRenderer({ root, ...site });
const renderText = (file, text) => {
  write('repo', { [file]: text });
  return render(file);
};

// 1. Links with a target: file, address in Markdown, address on the site.
const github = 'https://github.com/owner/repo';
const tidy = `${github}/blob/main/plugins/demo/skills/tidy`;
for (const [file, from, to] of [
  // on the site already
  [README, 'CHANGELOG.md', '#changelog'],
  [README, './CHANGELOG.md#110---2026-01-02', '#changelog-110---2026-01-02'],
  [README, 'CHANGELOG.md#fixed-1', '#changelog-fixed-1'],
  [README, 'skills/tidy/SKILL.md', '/base/plugins/demo/skills/tidy/#definition'],
  [SKILL, '../../README.md', '/base/plugins/demo/#readme'],
  [SKILL, '${CLAUDE_PLUGIN_ROOT}/agents/reader.md#reader', '/base/plugins/demo/agents/reader/#definition-reader'],
  [README, '#own-heading', '#readme-own-heading'],
  // in the repository only
  [SKILL, '${CLAUDE_SKILL_DIR}/references/two%20words.md', `${tidy}/references/two%20words.md`],
  [SKILL, '<references/two words.md#the-end--more>', `${tidy}/references/two%20words.md#the-end--more`],
  [SKILL, 'references/', `${github}/tree/main/plugins/demo/skills/tidy/references`],
  [README, '../../docs/RELEASES.md', `${github}/blob/main/docs/RELEASES.md`],
  [README, '/docs/RELEASES.md', `${github}/blob/main/docs/RELEASES.md`],
  [README, '../..', `${github}/tree/main`],
  [README, 'CHANGELOG.md?plain=1#L3', `${github}/blob/main/plugins/demo/CHANGELOG.md?plain=1#L3`],
  // not relative
  [README, 'https://example.com/a.md?b=c#d', 'https://example.com/a.md?b=c#d'],
  [README, `${github}/tree/main/plugins/demo`, `${github}/tree/main/plugins/demo`],
  [README, '//example.com/a', '//example.com/a'],
  [README, 'mailto:a@example.com', 'mailto:a@example.com'],
]) {
  const { html, problems } = renderText(file, `## Own heading\n\n| a |\n| --- |\n| [x](${from}) |\n\n[y][ref]\n\n[ref]: ${from}\n`);
  assert.deepEqual(problems, [], from);
  assert.deepEqual([...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), [to, to], from);
}
assert.match(renderText(README, '![logo](logo.png)').html, new RegExp(`src="${github}/raw/main/plugins/demo/logo\\.png"`));

// 2. Links without a target: the line names file, link and reason.
for (const [file, from, reason] of [
  [README, 'gone.md', 'there is no plugins/demo/gone.md in the repository'],
  [README, 'changelog.md', 'there is no plugins/demo/changelog.md in the repository'],
  [README, 'CHANGELOG.md/x', 'there is no plugins/demo/CHANGELOG.md/x in the repository'],
  [README, 'CHANGELOG.md#120', 'there is no heading #120 in plugins/demo/CHANGELOG.md'],
  [README, '#gone', `there is no heading #gone in ${README}`],
  [README, '../../../x.md', 'the target is outside the repository'],
  [README, '${CLAUDE_SKILL_DIR}/x.md', '${CLAUDE_SKILL_DIR} means nothing in this file'],
]) {
  assert.deepEqual(renderText(file, `[x](${from})`).problems, [`${file}: link "${from}": ${reason}`]);
}

// 3. Code is not touched, headings get GitHub's anchors, and a missing file is no error.
const code = '`[x](CHANGELOG.md)`\n\n```md\n[x](${CLAUDE_SKILL_DIR}/x.md) # Heading\n```\n\n    [x](gone.md)\n';
assert.deepEqual(renderText(SKILL, code), {
  html: '<p><code>[x](CHANGELOG.md)</code></p>\n<pre><code class="language-md">[x](${CLAUDE_SKILL_DIR}/x.md) # Heading\n</code></pre>\n<pre><code>[x](gone.md)\n</code></pre>\n',
  problems: [],
});
assert.deepEqual(
  [...renderText(README, '# A\n\n## A\n\n## A-1\n\n## `x_y` — *C++* & [z](#a)\n').html.matchAll(/id="([^"]*)"/g)].map((m) => m[1]),
  ['readme-a', 'readme-a-1', 'readme-a-1-1', 'readme-x_y--c--z'],
);
fs.rmSync(path.join(root, README));
assert.equal(render(README), null);

// 4. Only definitions have frontmatter. The same lines at the top of a README or a changelog are content.
for (const [file, section] of [[README, 'readme'], ['plugins/demo/CHANGELOG.md', 'changelog']]) {
  const { html } = renderText(file, '---\n\n# Intro\n\nWelcome.\n\n---\n\nMore.\n');
  assert.equal(html, `<hr>\n<h1 id="${section}-intro">Intro</h1>\n<p>Welcome.</p>\n<hr>\n<p>More.</p>\n`);
}
for (const file of [SKILL, AGENT, COMMAND]) {
  assert.equal(renderText(file, '---\nname: x\ndescription: y\n---\n\n# Body\n').html, '<h1 id="definition-body">Body</h1>\n');
}

// 5. In a git checkout GitHub has only what git tracks. (Without .git, as above, everything on the disk counts.)
const tree = {
  '.gitignore': 'node_modules/\n',
  'docs/tracked.md': '',
  'docs/new.md': '',
  'node_modules/lib/package.json': '',
  [README]: '[a](/docs/tracked.md) [b](/docs) [c](/) [d](/node_modules/lib/package.json) [e](/node_modules) [f](/docs/new.md) [g](CHANGELOG.md)',
  'plugins/demo/CHANGELOG.md': 'Not added yet, but the site shows it.',
};
// Whoever starts the tests may have the variables of a repository set, and these commands write: see that they are gone first.
assert.deepEqual(gitEnv({ PATH: 'x', GIT_DIR: 'y', git_index_file: 'z' }), { PATH: 'x' });
const newRepo = (name, ...add) => {
  const cwd = write(name, tree);
  for (const args of [['init', '-q'], ['add', ...add]]) execFileSync('git', args, { cwd, env: gitEnv(), stdio: 'pipe' });
  return cwd;
};
const checkout = newRepo('checkout', '.gitignore', 'docs/tracked.md', README);
const untracked = (file) => `${file} is on this disk only: git does not track it, so GitHub does not have it`;
const fromGit = createRenderer({ root: checkout, ...site }).render(README);
assert.deepEqual(fromGit.problems, ['node_modules/lib/package.json', 'node_modules', 'docs/new.md'].map(
  (file) => `${README}: link "/${file}": ${untracked(file)}`,
));
assert.deepEqual([...fromGit.html.matchAll(/href="(h[^"]*|#[^"]*)"/g)].map((m) => m[1]),
  [`${github}/blob/main/docs/tracked.md`, `${github}/tree/main/docs`, `${github}/tree/main`, '#changelog']);
// A .git that is no repository, inside one that is: git fails, in whatever language, and does not answer for the outer one.
const broken = write('checkout/broken', { '.git/x': '' });
assert.throws(() => createRenderer({ root: broken, ...site }), ({ pid, status }) => pid > 0 && status > 0);

// 6. The built site: every kind of dead link is found, and a sound page passes.
const check = (name, html, repoRoot = root, env = {}) => {
  const dist = write(name, {
    'api/index.json': '{"marketplace":{"repo":"owner/repo"}}',
    'plugins/demo/index.html': '<h2 id=changelog>Changelog</h2>',
    '_astro/list.js': '',
    'index.html': html,
  });
  return spawnSync(process.execPath, [path.join(scriptDir, 'check-links.mjs'), '--dist', dist, '--root', repoRoot], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
};
const good = check('good', `<a title="a > b" href="/ai-dev-toolkit/plugins/demo/?q=1#changelog">x</a> <a href = '#top' id = top>x</a>
  <a href="${github}/blob/main/docs/RELEASES.md#releases">x</a> <script type="module" src=/ai-dev-toolkit/_astro/list.js></script>
  <a href="${github}/releases/tag/x">x</a> <a href="https://example.com/?a=1&amp;b=2">x</a>
  <span title="Example href='gone.md'" data-href="gone.md">x</span> <code>&lt;a href=&quot;gone.md&quot;&gt;</code>
  <template><p id="top"></p></template> <!-- <a href="gone.md">x</a> --> <script>'<a href="gone.md">'</script> <style>/* <a href="gone.md"> */</style>`);
assert.equal(good.status, 0, good.stderr);
assert.match(good.stdout, /^6 links on 2 pages: 4 checked, 2 to other sites or other pages of GitHub not checked\.$/m);
const RELATIVE = 'relative, or outside /ai-dev-toolkit/';
const dead = [
  ['<a href="CHANGELOG.md">x</a>', 'CHANGELOG.md', RELATIVE],
  ['<a href=gone1.md>x</a>', 'gone1.md', RELATIVE],
  ['<a href = "gone2.md">x</a>', 'gone2.md', RELATIVE],
  ['<img alt="" SRC=\'gone3.png\'>', 'gone3.png', RELATIVE],
  ['<noscript><a href="gone4.md">x</a></noscript>', 'gone4.md', RELATIVE],
  ['<template><a href="gone5.md">x</a></template>', 'gone5.md', RELATIVE],
  ['<script type="module" src="/ai-dev-toolkit/_astro/gone.js"></script>', '/ai-dev-toolkit/_astro/gone.js', 'the site has no such file'],
  ...[
    ['/plugins/demo/', RELATIVE],
    ['/ai-dev-toolkit/plugins/gone/', 'the site has no such file'],
    ['/ai-dev-toolkit/plugins/demo/#gone', 'there is no #gone on the page'],
    ['#gone', 'there is no #gone on the page'],
    ['#inside', 'there is no #inside on the page'],
    [`${github}/blob/main/docs/GONE.md`, 'the repository has no such file'],
    [`${github}/blob/main/docs`, 'on GitHub this is /tree/, not /blob/'],
  ].map(([link, reason]) => [`<a href="${link}">x</a>`, link, reason]),
];
const problemsOf = ({ stderr }) => stderr.trim().split(/\r?\n\s*- /).slice(1);
const bad = check('bad', `<p id="a"></p><p id="a"></p><template><p id="inside"></p></template>${dead.map(([html]) => html).join('')}`);
assert.equal(bad.status, 1);
assert.deepEqual(problemsOf(bad), [
  'index.html: the id "a" is there twice',
  ...dead.map(([, link, reason]) => `index.html: "${link}": ${reason}`),
]);
const notInGit = `${github}/blob/main/node_modules/lib/package.json`;
const local = check('local', `<a href="${github}/tree/main/docs/">x</a> <a href="${github}/blob/main/docs/tracked.md">x</a> <a href="${notInGit}">x</a>`, checkout);
assert.equal(local.status, 1);
assert.deepEqual(problemsOf(local), [`index.html: "${notInGit}": git does not track it, so GitHub does not have it`]);
// Git still refuses the repository of another user. The first variable is the one of git's own tests for that.
const owner = (other) => check('owner', `<a href="${github}/blob/main/docs/tracked.md">x</a>`, checkout, {
  GIT_TEST_ASSUME_DIFFERENT_OWNER: other,
  GIT_CONFIG_GLOBAL: '/dev/null', // no safe.directory of whoever runs this
  GIT_CONFIG_NOSYSTEM: '1',
}).status;
if (!rerun) assert.deepEqual([owner('0'), owner('1')], [0, 1]);
const empty = check('empty', '');
assert.equal(empty.status, 1);
assert.match(empty.stderr, /no links found/);

// 7. All of it again with a variable that leads to another repository, one that tracks everything: it gives no answer and
// stays as it is.
const self = fileURLToPath(import.meta.url);
if (!rerun) {
  const other = path.join(newRepo('other', '--force', '.'), '.git');
  const state = () => Object.fromEntries(fs.readdirSync(other, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => [file, fs.readFileSync(file, 'base64')]));
  const before = state();
  for (const [name, value] of [['GIT_DIR', other], ['GIT_INDEX_FILE', path.join(other, 'index')]]) {
    const { status, stderr } = spawnSync(process.execPath, [self, name], {
      env: { ...gitEnv(), [name]: value },
      encoding: 'utf8',
    });
    assert.deepEqual(state(), before, `${name}: the tests have changed another repository`);
    assert.equal(status, 0, `${name}:\n${stderr}`);
  }
}

// 8. Any other argument ends this script before it deletes or writes. In these runs such a call does nothing but exit with 99.
if (!rerun) {
  const trap = "import fs from 'node:fs'; for (const f of ['rmSync', 'mkdirSync', 'writeFileSync']) fs[f] = () => process.exit(99);";
  const start = (...args) =>
    spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(trap)}`, self, ...args]).status;
  assert.equal(start(), 99, 'the trap does not work');
  for (const args of [[''], ['../demo'], [path.join(outDir, 'demo')], ['GIT_DIR', 'GIT_INDEX_FILE']]) {
    assert.equal(start(...args), 2, JSON.stringify(args));
  }
}

console.log('All link tests passed.');
