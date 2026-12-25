/**
 * Stands in for "vitest" when collect.ts loads the test files. It writes down what they register and runs nothing, no test
 * and no hook, so it cannot start a session.
 *
 * What it does not know is an error and never ignored: a part of the API it silently skipped could be the one that
 * registers tests. A name that is not exported here fails on import, every other gap throws.
 */

/** What is known of a piece of a title in the list: this very text, or (null) no more than its place, as Vitest prints it its own way. */
export type Shown = string | null;
/** A part of a test's path: a suite or the test itself. */
export interface Part {
  text: string;
  /** Of `.each`: the text is a template, and `shows` is what one row makes of it. */
  template: boolean;
  shows: Shown[];
}
export interface Registered {
  file: string;
  path: Part[];
  /** By `skip`, `todo` or a condition: `vitest list` leaves it out. */
  skipped: boolean;
}

export const registered: Registered[] = [];
let file = "";
let suites: Part[] = [];
let skippedSuites = 0;
export function loading(name: string): void {
  file = name;
  suites = [];
  skippedSuites = 0;
}

/** What Vitest 2.1.9 does not print as it is in a text, and the short forms it has for some of that. */
const ESCAPED =
  /['\u0000-\u001f\u007f-\u009f\u00ad\u0600-\u0604\u070f\u17b4\u17b5\u200c-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff0-\uffff]/g;
const SHORT: Record<string, string> = { "'": "\\'", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r" };

/**
 * The value of a `$key`, whole and as Vitest 2.1.9 prints it, if it is no object: a zero with its sign, a text in quotes and
 * cut when it is longer than 38 characters. Should another Vitest print it differently, a sound list has faults: that is seen.
 */
function printed(value: unknown): Shown {
  if (value === 0) return Object.is(value, -0) ? "-0" : "+0";
  if (value === null || ["number", "boolean", "undefined"].includes(typeof value)) return String(value);
  if (typeof value !== "string") return null;
  const text = value.replace(ESCAPED, (c) => SHORT[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  // Never cut in the middle of a character that takes two places.
  return text.length > 38 ? `'${text.slice(0, 37).replace(/[\ud800-\udbff]$/, "")}…'` : `'${text}'`;
}

/**
 * One row in the title of a table, as far as it is certain without Vitest's own formatter: the text around the
 * placeholders, plain values, JSON and the number of the row. For everything else only the place is known.
 */
function shows(title: string, row: unknown[], index: number): Shown[] {
  const pieces = title.split(/(%[sdifjoOc#]|\$[\w$.]+)/);
  const placeholders = pieces.filter((p, i) => i % 2 && p[0] === "%").length;
  if (title.split("%").length - 1 !== placeholders) return [null]; // `%%` or a bare `%`: Vitest may add values at the end
  const [first] = row;
  let next = 0;
  return pieces.map((piece, i) => {
    if (i % 2 === 0) return piece;
    if (piece === "%#") return String(index);
    if (piece[0] === "$") {
      if (typeof first !== "object" || first === null || Array.isArray(first)) return piece;
      return printed(piece.slice(1).split(".").reduce((value: any, step) => value?.[step], first)); // a dot is a step into the object
    }
    if (next >= row.length) return piece;
    const value = row[next++];
    if (piece === "%j") return JSON.stringify(value) ?? null;
    if (piece === "%s" && (value === null || ["string", "number", "boolean", "undefined"].includes(typeof value))) return String(value);
    if ((piece === "%i" || piece === "%d") && Number.isInteger(value)) return String(value);
    return null;
  });
}

type Body = (...args: unknown[]) => unknown;
type Register = (title: Part, skipped: boolean, body: () => unknown) => void;

const unknownApi = (what: string): never => {
  throw new Error(`list-fixture/vitest-stub.ts does not know ${what}. If it registers tests, teach it; see the comment there.`);
};

/** Only what changes how a test runs. `skip`, `only` and the like in the options are not used here so far. */
const OPTIONS = new Set(["timeout", "retry", "repeats", "concurrent", "sequential"]);
function bodyOf(what: string, args: unknown[]): Body {
  for (const a of args) {
    if (a && typeof a === "object") for (const key of Object.keys(a)) if (!OPTIONS.has(key)) unknownApi(`the option "${key}" of ${what}`);
  }
  return (args.find((a) => typeof a === "function") as Body | undefined) ?? (() => {});
}

function api(what: string, register: Register, skipped = false): any {
  const call = (title: unknown, args: unknown[], table?: { row: unknown[]; index: number }) => {
    if (typeof title !== "string") return unknownApi(`a title of ${what} that is no string`);
    const body = bodyOf(what, args);
    const part = { text: title, template: Boolean(table), shows: table ? shows(title, table.row, table.index) : [title] };
    register(part, skipped, () => body(...(table?.row ?? [])));
  };
  const known: Record<string, () => unknown> = {
    skip: () => api(`${what}.skip`, register, true),
    todo: () => api(`${what}.todo`, register, true),
    // As any other test: a list in which its neighbours are missing is not whole.
    only: () => api(`${what}.only`, register, skipped),
    concurrent: () => api(`${what}.concurrent`, register, skipped),
    sequential: () => api(`${what}.sequential`, register, skipped),
    skipIf: () => (condition: unknown) => api(`${what}.skipIf`, register, skipped || Boolean(condition)),
    runIf: () => (condition: unknown) => api(`${what}.runIf`, register, skipped || !condition),
    each: () => (rows: unknown) => {
      if (!Array.isArray(rows) || "raw" in rows) unknownApi(`${what}.each with a table that is no list`);
      return (title: unknown, ...args: unknown[]) => {
        (rows as unknown[]).forEach((row, index) => call(title, args, { row: Array.isArray(row) ? row : [row], index }));
      };
    },
  };
  return new Proxy((title: unknown, ...args: unknown[]) => call(title, args), {
    get: (_, key) => (known[String(key)] ?? (() => unknownApi(`${what}.${String(key)}`)))(),
  });
}

export const test = api("test", (title, skipped) => {
  registered.push({ file, path: [...suites, title], skipped: skipped || skippedSuites > 0 });
});
export const it = test;
export const describe = api("describe", (title, skipped, body) => {
  suites.push(title);
  if (skipped) skippedSuites++;
  const result = body() as { then?: unknown } | undefined;
  if (typeof result?.then === "function") unknownApi("a describe that is asynchronous");
  if (skipped) skippedSuites--;
  suites.pop();
});

const hook = (): void => {};
export { hook as afterAll, hook as afterEach, hook as beforeAll, hook as beforeEach };

/** Used in tests, which do not run here. Only what a file does with them while it loads is needed. */
export const expect = (): never => unknownApi("expect while a file is loaded");
export const vi = {
  mock: (): void => {}, // the real module is loaded instead: nothing calls it here
  hoisted: <T>(make: () => T): T => make(),
  fn: () => () => undefined,
};
