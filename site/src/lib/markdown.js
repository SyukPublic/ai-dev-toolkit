import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import matter from 'gray-matter';
import { Marked } from 'marked';

// The site is built from main, so a file that only the repository has is linked there.
const BRANCH = 'main';
const DIR_BY_TYPE = { skill: 'skills', agent: 'agents', command: 'commands' };

const marked = new Marked({
  renderer: {
    heading({ depth, id, tokens }) {
      return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
  },
});

/**
 * The Markdown files that the site shows, each with its page, its section there and the variables Claude Code fills in.
 * Only skills, agents and commands have frontmatter: in a README or a changelog a `---` at the top is content.
 */
function publishedDocs(artifacts) {
  const docs = new Map();
  const pluginDir = new Map(artifacts.filter((a) => a.type === 'plugin').map((a) => [a.name, a.path]));
  for (const a of artifacts) {
    const page = `/plugins/${a.plugin}/`;
    if (a.type === 'plugin') {
      docs.set(`${a.path}/README.md`, { page, section: 'readme', vars: {} });
      docs.set(`${a.path}/CHANGELOG.md`, { page, section: 'changelog', vars: {} });
    } else if (DIR_BY_TYPE[a.type]) {
      const vars = { CLAUDE_PLUGIN_ROOT: `/${pluginDir.get(a.plugin)}` };
      if (a.type === 'skill') vars.CLAUDE_SKILL_DIR = `/${path.posix.dirname(a.path)}`;
      docs.set(a.path, { page: `${page}${DIR_BY_TYPE[a.type]}/${a.name}/`, section: 'definition', vars, frontmatter: true });
    }
  }
  return docs;
}

const plainText = (tokens) =>
  tokens.map((t) => (t.tokens ? plainText(t.tokens) : t.type === 'html' ? '' : (t.text ?? ''))).join('');

/** Gives every heading the anchor it has on GitHub. */
function addSlugs(tokens) {
  const used = new Map();
  marked.walkTokens(tokens, (token) => {
    if (token.type !== 'heading') return;
    const plain = plainText(token.tokens)
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replaceAll(' ', '-');
    let slug = plain;
    while (used.has(slug)) {
      used.set(plain, used.get(plain) + 1);
      slug = `${plain}-${used.get(plain)}`;
    }
    used.set(slug, 0);
    token.slug = slug;
  });
  return new Set(used.keys());
}

/**
 * How GitHub addresses a path: `blob` for a file, `tree` for a folder, null if there is none on this disk.
 * Compares the names itself, because Windows and macOS find a file in the wrong case and GitHub does not.
 */
export function kindOf(root, file) {
  let current = root;
  for (const name of file.split('/').filter(Boolean)) {
    if (!fs.statSync(current).isDirectory() || !fs.readdirSync(current).includes(name)) return null;
    current = path.join(current, name);
  }
  return fs.statSync(current).isDirectory() ? 'tree' : 'blob';
}

let localVars;

/**
 * The environment for a git command that shall work on the repository of its folder. GIT_DIR, GIT_INDEX_FILE and the like
 * go before the folder, and git sets some of them for its hooks. Git itself names them all.
 */
export function gitEnv(env = process.env) {
  localVars ??= new Set(execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).trim().split(/\s+/));
  // On Windows git_dir is GIT_DIR.
  return Object.fromEntries(Object.entries(env).filter(([name]) => !localVars.has(name.toUpperCase())));
}

/**
 * The files and folders that git tracks, because `node_modules`, `dist` or a file that nobody has added are on this disk
 * and not on GitHub. Asks git once, so keep the answer. A folder without `.git` (a fixture, an unpacked archive) has no
 * such list: there everything on the disk counts.
 */
export function trackedPaths(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return { has: () => true };
  const paths = new Set(['']);
  // With a .git that is no repository git would go on to one further up.
  const env = { ...gitEnv(), GIT_CEILING_DIRECTORIES: path.dirname(fs.realpathSync(root)) };
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' }).split('\0');
  for (const file of files) {
    for (let p = file; p !== '.' && !paths.has(p); p = path.posix.dirname(p)) paths.add(p);
  }
  return paths;
}

export const NOT_TRACKED = 'git does not track it, so GitHub does not have it';

export const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * Renders the Markdown files of the repository for the site. A browser would resolve a relative link against the
 * address of the page, but it was written relative to its file, so it becomes a link to the page that shows its target,
 * or to GitHub if the site does not show it.
 *
 * `docs` are the files that the site shows. `render(file)` gives the HTML and one line for each link without a target,
 * or null if there is no such file.
 */
export function createRenderer({ root, repo, base, artifacts }) {
  const docs = publishedDocs(artifacts);
  const tracked = trackedPaths(root);

  function parse(file) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const tokens = marked.lexer(docs.get(file)?.frontmatter ? matter(text).content : text);
    return { tokens, slugs: addSlugs(tokens) };
  }

  function resolve({ href, type }, from) {
    if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return { href };
    const { page, vars } = docs.get(from);
    const [, target, query = '', fragment] = /^([^?#]*)(\?[^#]*)?(?:#(.*))?$/s.exec(href);
    const unknown = (target.match(/\$\{\w+\}/g) ?? []).find((v) => !(v.slice(2, -1) in vars));
    if (unknown) return { reason: `${unknown} means nothing in this file` };

    const filled = decode(target.replace(/\$\{(\w+)\}/g, (_, name) => vars[name]));
    let file = from;
    if (filled.startsWith('/')) file = path.posix.normalize(filled.slice(1) || '.');
    else if (filled) file = path.posix.join(path.posix.dirname(from), filled);
    file = file.replace(/^\.?\/?$|\/$/, '');
    if (file.split('/')[0] === '..') return { reason: 'the target is outside the repository' };
    const kind = kindOf(root, file);
    if (!kind) return { reason: `there is no ${file} in the repository` };
    // With a query such as ?plain=1#L10 the link is to the source on GitHub, and the fragment is a line of it.
    const to = query ? null : docs.get(file);
    if (!to && !tracked.has(file)) return { reason: `${file} is on this disk only: ${NOT_TRACKED}` };
    if (fragment && !query && file.endsWith('.md') && !parse(file).slugs.has(decode(fragment))) {
      return { reason: `there is no heading #${fragment} in ${file}` };
    }

    if (to) {
      return { href: `${to.page === page ? '' : base + to.page}#${to.section}${fragment ? `-${fragment}` : ''}` };
    }
    const url = ['https://github.com', repo, type === 'image' ? 'raw' : kind, BRANCH];
    if (file) url.push(...file.split('/').map(encodeURIComponent));
    return { href: url.join('/') + query + (fragment ? `#${fragment}` : '') };
  }

  function render(file) {
    if (!kindOf(root, file)) return null;
    const { tokens } = parse(file);
    const problems = [];
    marked.walkTokens(tokens, (token) => {
      if (token.type === 'heading') token.id = `${docs.get(file).section}-${token.slug}`;
      if (token.type !== 'link' && token.type !== 'image') return;
      const { href, reason } = resolve(token, file);
      if (reason) problems.push(`${file}: ${token.type} "${token.href}": ${reason}`);
      else token.href = href;
    });
    return { html: marked.parser(tokens), problems };
  }

  return { docs: [...docs.keys()], render };
}
