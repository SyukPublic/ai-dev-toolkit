/**
 * What a row proves of the skill its session was given, and which rows may share a comparison or a norm for it. The
 * commits are those of a small repository made here, as the real one has no example of some of them.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { countsFor, flagOf, hadReferences, payloadMatch } from "./payload.js";
import type { EvalRecord } from "./stats.js";

const repo = vi.hoisted(() => ({ root: "" }));
vi.mock("../artifacts/paths.js", async (original) => ({
  ...(await original<typeof import("../artifacts/paths.js")>()),
  get REPO_ROOT() {
    return repo.root;
  },
}));

const CONFIG = "evals/src/config.ts";
const KNEW = "export const EVAL_SKILL_REFS = false;";
const skill = (name: string, ...files: string[]) => ["SKILL.md", ...files].map((f) => `plugins/p/skills/${name}/${f}`);
interface Tree {
  files: string[];
  /** Symbolic links: Git has the path, and says no more of what is behind it. */
  links?: string[];
  [CONFIG]?: string;
}
/** `moving` is the skill whose references came with one commit and went with another. */
const TREES = {
  unswitched: { [CONFIG]: "", files: skill("moving", "references/a.md") },
  without: { [CONFIG]: KNEW, files: skill("moving") },
  with: {
    [CONFIG]: KNEW,
    files: [
      ...skill("moving", "references/a.md"),
      ...skill("several", "references/a.md", "references/b.md", "references/c.txt"),
      ...skill("nested", "references/deep/a.md"),
      ...skill("others", "references/a.txt", "references/a.md.bak", "scripts/a.md", "a.md"),
      ...skill("named", "references/приклад.md"),
      ...skill("dotted", "references/.md"),
      ...skill("folder", "references/archive.md/a.md"),
      ...skill("moving-on"),
      ...skill("link"),
      ...skill("links"),
      ...skill("link-beside", "references/a.md"),
      ...skill("no-folder", "references"), // a file of that name, which the loader cannot read as a folder
      "plugins/p/skills/orphan/references/a.md", // left behind: a folder without SKILL.md is no skill
      "plugins/q/skills/moving-on/references/a.md",
      ...skill("twice"),
      "plugins/q/skills/twice/SKILL.md", // which of the two it was is not known
      "plugins/q/skills/twice/references/a.md",
      "plugins/p/agents/helper.md",
    ],
    links: ["link/references/a.md", "links/references", "link-beside/references/b.md", "linked/SKILL.md"].map((f) => `plugins/p/skills/${f}`),
  },
  gone: { [CONFIG]: KNEW, files: skill("other", "references/a.md") }, // the skill is not in it
  bare: { files: skill("moving", "references/a.md") }, // and here there is no harness
  // Last, so this is what a look at the files of today would find.
  main: { [CONFIG]: KNEW, files: skill("moving") },
} satisfies Record<string, Tree>;
/** The commits as a row names them, and their whole IDs. */
const [sha, full] = [{}, {}] as Record<keyof typeof TREES, string>[];
const git = (input: string, ...args: string[]) => execFileSync("git", args, { cwd: repo.root, input, encoding: "utf8" }).trim();

beforeAll(() => {
  repo.root = mkdtempSync(join(tmpdir(), "payload-"));
  // Such a variable goes before the folder, and a hook of Git sets some: the commands here would write to the repository of
  // whoever started the tests, and the code under test would read it. Git itself names them all.
  for (const name of git("", "rev-parse", "--local-env-vars").split("\n")) vi.stubEnv(name, undefined);
  git("", "init", "-q", "-b", "main");
  const data = (s: string) => `data ${Buffer.byteLength(s)}\n${s}\n`;
  git(
    Object.entries<Tree>(TREES)
      .map(([name, { files, links = [], [CONFIG]: config }]) =>
        [`commit refs/heads/${name}\ncommitter T <t@example.invalid> 0 +0000\n${data(name)}`,
          ...files.map((f) => `M 100644 inline ${f}\n${data("")}`),
          ...links.map((f) => `M 120000 inline ${f}\n${data("elsewhere")}`),
          config === undefined ? "" : `M 100644 inline ${CONFIG}\n${data(config)}`].join(""))
      .join("\n"),
    "fast-import", "--quiet",
  );
  for (const line of git("", "for-each-ref", "--format=%(refname:short) %(objectname:short) %(objectname)").split("\n")) {
    const [name, short, id] = line.split(" ") as [keyof typeof TREES, string, string];
    [sha[name], full[name]] = [short, id];
  }
});
afterAll(() => {
  vi.unstubAllEnvs();
  if (repo.root) rmSync(repo.root, { recursive: true, force: true });
});

type Over = Partial<Record<keyof EvalRecord, unknown>>;
const row = (over: Over, name = "moving", tier = "skill"): EvalRecord =>
  ({ nodeid: `E:/repo/evals/plugins/p/x.eval.ts > ${tier}:${name} > c`, config: "candidate", git_sha: sha.with, dirty: true, ...over }) as EvalRecord;
const at = (name: keyof typeof TREES, over: Over = {}) => ({ git_sha: sha[name], dirty: false, ...over });

/** What a ledger can hold that is no number of files, and no value of the flag. It is no proof, and stands for none. */
const NO_NUMBER = [null, "0", "3", -1, 0.5, 2 ** 53, true, [], {}];
const NO_FLAG = [null, "true", "false", "", 0, 1, [], {}];

/**
 * Every kind of a row, by what is proven of it, and all that a row of the kind can look like. One case has rows of each:
 * the references of its skill came and went.
 */
const KINDS: Record<string, () => Over[]> = {
  "with references": () => [
    { skill_refs: true, skill_ref_files: 3 },
    { skill_refs: true, skill_ref_files: 1 }, // another number is another text of the skill, not another payload
    { skill_refs: true, ...at("without", { skill_ref_files: 2, plugins_digest: "d" }) }, // from EVAL_PLUGINS_DIR
    { skill_refs: true, ...at("with") },
    ...NO_NUMBER.map((skill_ref_files) => ({ skill_refs: true, ...at("with", { skill_ref_files }) })),
    at("unswitched"), // no switch, so they went in
    ...NO_FLAG.map((skill_refs) => at("unswitched", { skill_refs })),
  ],
  "SKILL.md alone, of a skill with references": () => [
    { skill_refs: false, skill_ref_files: 3 },
    { skill_refs: false, skill_ref_files: 1 },
    { skill_refs: false, ...at("without", { skill_ref_files: 2, plugins_digest: "d" }) },
    { skill_refs: false, ...at("with") },
    ...NO_NUMBER.map((skill_ref_files) => ({ skill_refs: false, ...at("with", { skill_ref_files }) })),
  ],
  "no references, flag on": () => [
    { skill_refs: true, skill_ref_files: 0 },
    { skill_refs: true, ...at("with", { skill_ref_files: 0 }) },
    { skill_refs: true, ...at("without") },
  ],
  "no references, flag off": () => [
    { skill_refs: false, skill_ref_files: 0 },
    { skill_refs: false, ...at("with", { skill_ref_files: 0 }) },
    { skill_refs: false, ...at("without") },
    at("without"), // both settings give SKILL.md alone, so whatever it was, it is this
    ...NO_FLAG.flatMap((skill_refs) => [at("without", { skill_refs }), { skill_refs, skill_ref_files: 0 }]),
  ],
  "flag on, references unknown": () => unproven({ skill_refs: true }),
  "flag off, references unknown": () => unproven({ skill_refs: false }),
  "flag unknown": () => [
    ...unproven({}),
    at("with"), // there were references, and the harness could leave them out: the row should have said
    ...NO_FLAG.flatMap((skill_refs) => [{ skill_refs }, { skill_refs, skill_ref_files: 3 }, at("with", { skill_refs })]),
  ],
};
/** What does not prove whether there were references. */
const unproven = (flag: Over): Over[] => [
  { ...flag, git_sha: sha.without, dirty: true }, // a tree with changes can have held them
  { ...flag, git_sha: sha.without, dirty: undefined },
  { ...flag, ...at("without", { plugins_digest: "d" }) }, // the plugins can have come from elsewhere
  { ...flag, ...at("gone") },
  { ...flag, ...at("bare") },
  { ...flag, ...at("without", { git_sha: "0123456789" }) }, // not in this clone
  { ...flag, ...at("without", { git_sha: "main" }) }, // a name, which stands for the commit of today
  { ...flag, ...at("without", { git_sha: "unknown" }) },
  { ...flag, ...at("without", { git_sha: undefined }) },
  ...NO_NUMBER.map((skill_ref_files) => ({ ...flag, skill_ref_files })),
];

const names = Object.keys(KINDS);
/** Every row of one kind against every row of another; the table says what must come out of all of them. */
const each = <T>(a: string, b: string, f: (x: EvalRecord, y: EvalRecord) => T): T[] =>
  [...new Set(KINDS[a]().flatMap((x) => KINDS[b]().map((y) => f(row(x), row(y)))))];

describe("payloadMatch", () => {
  // In the order of KINDS, from both sides.
  const [s, d, u] = ["same", "different", "unknown"];
  it.each([
    [s, d, s, s, s, u, u],
    [d, s, s, s, u, s, u],
    [s, s, s, s, s, s, s],
    [s, s, s, s, s, s, s],
    [s, u, s, s, s, u, u],
    [u, s, s, s, u, s, u],
    [u, u, s, s, u, u, u],
  ].map((want, i) => [names[i], want] as const))("%s", (a, want) => {
    expect(names.map((b) => each(a, b, payloadMatch))).toEqual(want.map((w) => [w]));
  });

  it("finds nothing to tell apart outside the skill tier and in a baseline", () => {
    for (const make of [(o: Over) => row({ ...o, config: "baseline" }), ...["retrieval", "agent", "workflow", "activation"].map((t) => (o: Over) => row(o, "moving", t))]) {
      const [a, b, c] = [{ skill_refs: true, ...at("with") }, { skill_refs: false, ...at("with") }, {}].map(make);
      for (const [x, y] of [[a, b], [b, a], [a, c], [c, b], [c, { ...c }]]) {
        expect(payloadMatch(x, y)).toBe("same");
        expect(countsFor(x, y)).toBe(true);
      }
    }
  });
});

describe("countsFor", () => {
  // Rows by line, the row whose norm it is by column. Not the table above: a row without references goes into every norm,
  // while the norm of such a row takes the others by its flag, or it would hold both payloads.
  const [y, n] = [true, false];
  it.each([
    [y, n, y, n, y, n, n],
    [n, y, n, y, n, y, n],
    [y, y, y, y, y, y, y],
    [y, y, y, y, y, y, y],
    [y, n, y, n, y, n, n],
    [n, y, n, y, n, y, n],
    [n, n, n, n, n, n, n],
  ].map((want, i) => [names[i], want] as const))("%s", (r, want) => {
    expect(names.map((of) => each(r, of, countsFor))).toEqual(want.map((w) => [w]));
  });

  it("puts no two rows of different payloads in one norm, whichever row it is of", () => {
    const all = names.flatMap((k) => KINDS[k]().map((o) => row(o)));
    for (const of of all) {
      const norm = all.filter((r) => countsFor(r, of));
      expect(norm.filter((a) => norm.some((b) => payloadMatch(a, b) === "different"))).toEqual([]);
      expect(norm).toContain(of);
    }
  });

  it("knows the row itself as an object: its equal is another row", () => {
    const [a, b] = [row({}), row({})];
    expect(a).toEqual(b);
    expect([countsFor(a, a), countsFor(b, a), countsFor(a, b), countsFor({ ...a }, a)]).toEqual([true, false, false, false]);
  });
});

describe("hadReferences", () => {
  it.each([
    ["moving", true],
    ["several", true],
    ["named", true], // Git quotes such a name unless told not to
    ["nested", false], // skillPayload() does not look below the folder
    ["others", false],
    ["dotted", true], // a name that is the ending alone
    ["folder", false],
    ["moving-on", false], // the folder of that name in the other plugin is no skill
    ["orphan", undefined],
    ["twice", undefined],
    ["link", undefined],
    ["links", undefined],
    ["link-beside", true],
    ["no-folder", undefined],
    ["linked", undefined],
    ["missing", undefined],
  ] as const)("asks the commit of an older row: %s", (name, want) => {
    expect(hadReferences(row(at("with"), name))).toBe(want);
    expect(hadReferences(row(at("with", { dirty: true }), name))).toBe(undefined);
  });

  describe("asks for the object that the row names, and for nothing else", () => {
    // Every ID is asked for once in this file, as the answer is kept.
    const named = (id: string) => hadReferences(row({ git_sha: id, dirty: false }));
    const point = (...refs: [ref: string, id: string][]) => git(refs.map(([ref, id]) => `create refs/${ref} ${id}\n`).join(""), "update-ref", "--stdin");

    it("whatever branches and tags are called", () => {
      const [branch, tag, both, free] = [8, 9, 10, 11].map((n) => full.with.slice(0, n));
      const unswitched = full.unswitched.slice(0, 8);
      point(...[`heads/${branch}`, `tags/${tag}`, `heads/${both}`, `tags/${both}`, `heads/${full.with}`].map((ref) => [ref, full.without] as [string, string]),
        [`heads/${unswitched}`, full.with], ["heads/deadbeef", full.with], [`tags/${"f".repeat(40)}`, full.with]);
      expect([free, branch, tag, both, full.with].map(named)).toEqual([true, true, true, true, true]);
      expect(flagOf(row({ git_sha: unswitched, dirty: false }))).toBe(true); // its harness, and not that of the branch
      // Such names without an object behind them prove nothing, wherever they point.
      expect(["deadbeef", "f".repeat(40)].map(named)).toEqual([undefined, undefined]);
      // Nor does an ID that is shorter than any the harness writes.
      expect(named(full.with.slice(0, 6))).toBe(undefined);
    });

    it("whatever this clone puts in its place", () => {
      // `git replace`: Git then shows the other object under the ID of the first, to every command that does not decline.
      const [had, unswitched] = [full.with.slice(0, 13), full.unswitched.slice(0, 13)]; // asked for nowhere else, as the answer is kept
      point([`replace/${full.with}`, full.without], [`replace/${full.unswitched}`, full.with]);
      try {
        expect(git("", "ls-tree", "-r", "--name-only", had)).toBe(git("", "ls-tree", "-r", "--name-only", full.without));
        expect(git("", "show", `${unswitched}:${CONFIG}`)).toBe(KNEW);
        expect(named(had)).toBe(true);
        expect(flagOf(row({ git_sha: unswitched, dirty: false }))).toBe(true);
      } finally {
        git("", "replace", "-d", full.with, full.unswitched);
      }
    });

    it("if it is a commit", () => {
      git("", "-c", "user.name=T", "-c", "user.email=t@example.invalid", "tag", "-a", "-m", "with", "noted", full.with);
      const ids = ["with^{tree}", "with:evals/src/config.ts", "noted"].map((name) => git("", "rev-parse", name));
      expect(ids.map((id) => git("", "cat-file", "-t", id))).toEqual(["tree", "blob", "tag"]);
      expect(ids.map(named)).toEqual([undefined, undefined, undefined]);
      const tree = ids[0].slice(0, 12);
      point([`heads/${tree}`, full.with]);
      expect(named(tree)).toBe(undefined);
    });

    it("if there is one that it can be", () => {
      // Two objects whose IDs begin alike, looked for by their hashes: a pair of commits, and a commit and a file.
      const about = `tree ${git("", "rev-parse", "with^{tree}")}\nauthor T <t@example.invalid> 0 +0000\ncommitter T <t@example.invalid> 0 +0000\n\n`;
      const id = (type: string, text: string) => createHash("sha1").update(`${type} ${text.length}\0${text}`).digest("hex");
      const seen = { commit: new Map<string, string>(), blob: new Map<string, string>() };
      const pairs: Partial<Record<"commit" | "blob", string[]>> = {};
      for (let n = 0; !pairs.commit || !pairs.blob; n++) {
        const [commit, blob] = [`${about}${n}\n`, `${n}`];
        const [c, b] = [id("commit", commit).slice(0, 7), id("blob", blob).slice(0, 7)];
        if (seen.commit.has(c)) pairs.commit ??= [commit, seen.commit.get(c)!];
        seen.commit.set(c, commit);
        seen.blob.set(b, blob);
        if (seen.blob.has(c)) pairs.blob ??= [commit, seen.blob.get(c)!];
        else if (seen.commit.has(b)) pairs.blob ??= [seen.commit.get(b)!, blob];
      }
      for (const [type, [commit, other]] of Object.entries(pairs)) {
        const first = git(commit, "hash-object", "-w", "-t", "commit", "--stdin");
        const second = git(other, "hash-object", "-w", "-t", type, "--stdin");
        expect(second.slice(0, 7)).toBe(first.slice(0, 7));
        expect([first.slice(0, 7), first.slice(0, 20), first].map(named)).toEqual([undefined, true, true]);
      }
    });
  });

  it("takes the number on the row before its commit", () => {
    expect(hadReferences(row(at("with", { skill_ref_files: 0 })))).toBe(false);
    expect(hadReferences(row(at("without", { skill_ref_files: 2 })))).toBe(true);
  });
});

describe("flagOf", () => {
  it("is what the row says, and otherwise what its commit leaves possible", () => {
    const of = (o: Over) => flagOf(row(o));
    expect([of({ skill_refs: true, ...at("without") }), of({ skill_refs: false, ...at("unswitched") })]).toEqual([true, false]);
    expect([of(at("unswitched")), of(at("without")), of(at("with")), of(at("unswitched", { dirty: true }))]).toEqual([true, false, undefined, undefined]);
  });
});
