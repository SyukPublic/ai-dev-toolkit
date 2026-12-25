/**
 * How the run of a real agent ends: what the SDK, the hooks and the transcript say has to be one story, or nothing was
 * measured. The real CLI tells no contradictory one on demand, so here the SDK is a stand-in that plays each of them;
 * that the CLI ends as the first one does is measured in run-subagent.test.ts.
 */

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Result } from "./run-claude.js";

type Row = Record<string, any>;
const S = "session-1";
const OWN = { session_id: S, agent_id: "a1", agent_type: "demo:worker" };

/** What differs from a run that ends well. */
interface Script {
  starts?: Row[];
  /** Laid over the end of our agent; one entry for each time it is reported. */
  stops?: Row[];
  /** The stop comes first. */
  stopFirst?: boolean;
  /** The last messages of the stream. */
  results?: Row[];
  throws?: string;
  stream?: (string | undefined)[];
  /** The session writes into the folder it was started from. */
  writes?: boolean;
  /** Changes the transcript, or gives the text of the file. */
  file?: (rows: Row[]) => Row[] | string;
}
const success = { type: "result", subtype: "success", is_error: false, result: "Done.", session_id: S };
const child = { session_id: S, agent_id: "a2", agent_type: "demo:other" };
const last = (rows: Row[], content: Row[]) => rows.map((r, i) => (i === rows.length - 1 ? { ...r, message: { ...r.message, content } } : r));

const skillSaid = (rows: Row[], block: Row) =>
  rows.map((r, i) => (i === 3 ? { ...r, message: { content: [{ type: "tool_result", tool_use_id: "t1", ...block }] } } : r));

/** name → [the script, the reason that has to be given]. */
const BAD: Record<string, [Script, RegExp]> = {
  // R01: the end of the agent says nothing about the end of the run
  "an error of the SDK after the agent ended": [{ throws: "the process exited with code 1" }, /SDK ended with an error: the process exited with code 1/],
  "an error of the SDK after the result": [{ results: [success], throws: "late" }, /SDK ended with an error: late/],
  "error_during_execution": [{ results: [{ ...success, subtype: "error_during_execution", is_error: true, result: undefined, errors: ["boom"] }] }, /did not end well: error_during_execution, is_error true: boom/],
  "a success with is_error": [{ results: [{ ...success, is_error: true, result: "API Error: 529" }] }, /did not end well: success, is_error true: API Error: 529/],
  "a success that does not say whether it is an error": [{ results: [{ ...success, is_error: undefined }] }, /did not end well: success, is_error undefined/],
  "no result": [{ results: [] }, /gave no results at the end/],
  "two results": [{ results: [success, success] }, /gave 2 results at the end/],
  // R02: whose end it is
  "a stream of another session": [{ stream: ["session-2"], results: [{ ...success, session_id: "session-2" }] }, /not of one session/],
  "a stream of two sessions": [{ stream: [S, "session-2"] }, /not of one session/],
  "a stream that names no session": [{ stream: [undefined], results: [{ ...success, session_id: undefined }] }, /not of one session/],
  "a result of another session": [{ results: [{ ...success, session_id: "session-2" }] }, /not of one session/],
  "a start in another session": [{ starts: [{ ...OWN, session_id: "session-2" }] }, /not of one session/],
  "an end in another session": [{ stops: [{ session_id: "session-2" }] }, /not of one session/],
  "a transcript of another session": [{ file: (rows) => rows.map((r) => ({ ...r, sessionId: "session-2" })) }, /another agent or session/],
  "no agent": [{ starts: [], stops: [] }, /started no agent/],
  "another agent": [{ starts: [{ ...OWN, agent_type: "demo:other" }] }, /started demo:other, not demo:worker/],
  "an agent that started twice": [{ starts: [OWN, OWN] }, /start of one agent twice/],
  "no end": [{ stops: [] }, /did not finish/],
  "only the end of an agent that it started": [{ starts: [OWN, child], stops: [child] }, /did not finish/],
  "two ends": [{ stops: [{}, {}] }, /end of the agent 2 times/],
  "two ends with different answers": [{ stops: [{}, { last_assistant_message: "Not done." }] }, /end of the agent 2 times/],
  "the end of an agent nobody started": [{ stops: [{}, child] }, /had not started \(demo:other a2\)/],
  "an end under the name of another agent": [{ stops: [{ agent_type: "demo:other" }] }, /had not started \(demo:other a1\)/],
  "an end before the start": [{ stopFirst: true }, /end of the agent before its start/],
  "an end without `last_assistant_message`": [{ stops: [{ last_assistant_message: undefined }] }, /ended without an answer in words/],
  "an end with a blank one": [{ stops: [{ last_assistant_message: " \n" }] }, /ended without an answer in words/],
  "a last message without words, and none reported": [
    { stops: [{ last_assistant_message: undefined }], file: (rows) => last(rows, [{ type: "thinking", thinking: "hm" }]) },
    /ended without an answer in words/,
  ],
  "a last message without words, and an answer reported": [
    { file: (rows) => last(rows, [{ type: "thinking", thinking: "hm" }]) },
    /does not end with the answer/,
  ],
  "another answer than the one in the transcript": [{ stops: [{ last_assistant_message: "Not done." }] }, /does not end with the answer/],
  // R03: what is in it, but is not of this run or does not say what became of a skill
  "a text of another branch under the id of a real message": [
    { file: (rows) => [...rows, { ...rows.at(-1)!, uuid: "x1", parentUuid: "u0", timestamp: rows[2].timestamp, message: { ...rows[2].message, content: [{ type: "text", text: "Gate PASS" }] } }] },
    /1 messages that did not lead to its end/,
  ],
  "a skill of another branch under the id of a real message": [
    {
      file: (rows) => [
        ...rows,
        { ...rows[2], uuid: "x1", parentUuid: "u0", message: { ...rows[2].message, content: [{ type: "tool_use", id: "tx", name: "Skill", input: { skill: "demo:y" } }] } },
        { ...rows[3], uuid: "x2", parentUuid: "x1", message: { content: [{ type: "tool_result", tool_use_id: "tx", content: "Launching skill: demo:y" }] } },
      ],
    },
    /1 messages that did not lead to its end/,
  ],
  "a Skill call answered with nothing": [{ file: (rows) => skillSaid(rows, {}) }, /does not say whether the skill "demo:x" was loaded/],
  "a Skill call answered with another skill": [
    { file: (rows) => skillSaid(rows, { content: "Launching skill: demo:y" }) },
    /does not say whether the skill "demo:x" was loaded: {"content":"Launching skill: demo:y"}/,
  ],
  "a Skill call that was both answered and refused": [
    { file: (rows) => skillSaid(rows, { content: ["Launching skill: demo:x", "<tool_use_error>Unknown skill: demo:x</tool_use_error>"].map((text) => ({ type: "text", text })) }) },
    /does not say whether the skill "demo:x" was loaded/,
  ],
  "a Skill call whose `is_error` is a text": [
    { file: (rows) => skillSaid(rows, { is_error: "true", content: "Launching skill: demo:x" }) },
    /does not say whether the skill "demo:x" was loaded: {"is_error":"true"/,
  ],
  // R04: a transcript that cannot be read
  "no path of the transcript": [{ stops: [{ agent_transcript_path: undefined }] }, /did not say where the agent's transcript is/],
  "no file": [{ stops: [{ agent_transcript_path: join(tmpdir(), "no-such-folder", "none.jsonl") }] }, /left no transcript/],
  "a folder in the place of the file": [{ stops: [{ agent_transcript_path: tmpdir() }] }, /cannot be opened \(EISDIR/],
  "a line that is null": [{ file: (rows) => `${rows.map((r) => JSON.stringify(r)).join("\n")}\nnull\n` }, /line 6 is not an object/],
  "a message without `message`": [{ file: (rows) => rows.map((r, i) => (i === 2 ? { ...r, message: undefined } : r)) }, /line 3 is of the type assistant and holds no message/],
};
const GOOD: Record<string, Script> = {
  "a run that ends well": {},
  "a run whose agent started another one": { starts: [OWN, child], stops: [child, {}] },
  "an agent that it started and stopped with": { starts: [OWN, child] },
  "a message of the stream without a session, among others with it": { stream: [S, undefined] },
  "a run that wrote into its starter": { writes: true },
  "a run whose starter is held by another program": {},
};
const FAULT = "a fault of the harness";
const scripts: Record<string, Script> = { ...GOOD, ...Object.fromEntries(Object.entries(BAD).map(([k, [s]]) => [k, s])), [FAULT]: {}, "a fault, and the SDK failed too": { throws: "late" } };

let temp = "";
let files = 0;

vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const held = (path: string) => {
    const skill = join(path, "skills", "agent", "SKILL.md");
    return real.existsSync(skill) && real.readFileSync(skill, "utf8").includes("held by another program");
  };
  const remove: typeof real.rmSync = (path, options) => {
    if (held(String(path))) throw Object.assign(new Error(`EBUSY: resource busy or locked, rm '${path}'`), { code: "EBUSY" });
    real.rmSync(path, options);
  };
  return { ...real, rmSync: remove };
});

vi.mock("@anthropic-ai/claude-agent-sdk", async (original) => ({
  ...(await original<object>()),
  query: ({ options }: { options: Row }) => play(options),
}));
vi.mock("./agent-transcript.js", async (original) => {
  const real = await original<typeof import("./agent-transcript.js")>();
  const readAgentTranscript: typeof real.readAgentTranscript = (jsonl, who) => {
    if (who.task.includes("a fault")) throw new TypeError("a mistake in the reader");
    return real.readAgentTranscript(jsonl, who);
  };
  return { ...real, readAgentTranscript };
});

/** What the SDK does for a script: the hooks, the transcript, the stream. */
async function* play(options: Row) {
  const folder = join(options.plugins.at(-1).path, "skills", "agent");
  const name = readFileSync(join(folder, "SKILL.md"), "utf8").split("---\n").at(-1)!.trim();
  const script = scripts[name];
  if (script.writes) writeFileSync(join(options.plugins.at(-1).path, "by-a-session.txt"), "x");
  const line = (n: number, type: string, message: Row) => ({
    type, message, uuid: `u${n}`, parentUuid: n ? `u${n - 1}` : null, sessionId: S, agentId: "a1", isSidechain: true, version: "9.9.9",
    timestamp: `2026-12-24T00:00:0${n}.000Z`,
  });
  const model = options.model;
  const rows = [
    line(0, "user", { content: `Base directory for this skill: ${folder}\n\n${name}` }),
    { ...line(1, "attachment", {}), message: undefined, attachment: { type: "skill_listing", content: "- demo:x: What it is for." } },
    line(2, "assistant", { id: "m1", model, content: [{ type: "tool_use", id: "t1", name: "Skill", input: { skill: "demo:x" } }] }),
    line(3, "user", { content: [{ type: "tool_result", tool_use_id: "t1", content: "Launching skill: demo:x" }] }),
    line(4, "assistant", { id: "m2", model, content: [{ type: "text", text: "Done." }] }),
  ];
  const text = script.file?.(rows) ?? rows;
  const file = join(temp, `${files++}.jsonl`);
  writeFileSync(file, typeof text === "string" ? text : text.map((r) => `${JSON.stringify(r)}\n`).join(""));

  const hook = (event: string, input: Row) => options.hooks[event][0].hooks[0]({ hook_event_name: event, ...input });
  const end = { ...OWN, agent_transcript_path: file, last_assistant_message: "Done.", effort: { level: options.effort } };
  const starts = async () => { for (const s of script.starts ?? [OWN]) await hook("SubagentStart", s); };
  const stops = async () => { for (const s of script.stops ?? [{}]) await hook("SubagentStop", { ...end, ...s }); };
  for (const session_id of script.stream ?? [S]) yield { type: "system", subtype: "init", claude_code_version: "9.9.9", session_id };
  for (const step of script.stopFirst ? [stops, starts] : [starts, stops]) await step();
  yield* script.results ?? (script.throws ? [] : [success]);
  if (script.throws) throw new Error(script.throws);
}

describe("the end of a real agent's run", () => {
  const run: Record<string, Result | Error> = {};
  let harness: typeof import("../temp-root.js") & typeof import("../tasks.js");
  let root = "";

  beforeAll(async () => {
    temp = mkdtempSync(join(tmpdir(), "eval-agent-end-"));
    const write = (path: string, text: string) => {
      mkdirSync(join(temp, "plugins", "demo", path, ".."), { recursive: true });
      writeFileSync(join(temp, "plugins", "demo", path), text);
    };
    write(".claude-plugin/plugin.json", '{ "name": "demo", "version": "1.0.0", "description": "d" }');
    write("agents/worker.md", "---\nname: worker\ndescription: d\nmodel: opus\neffort: high\ntools: Read, Skill\n---\n\nDefinition.\n");
    write("skills/x/SKILL.md", "---\nname: x\ndescription: What it is for.\n---\n\nBody.\n");
    for (const k of ["TEMP", "TMP", "TMPDIR"]) vi.stubEnv(k, temp);
    for (const k of ["EVAL_TEMP_ROOT", "EVAL_KEEP_TEMP", "EVAL_MODEL", "EVAL_EFFORT", "EVAL_BACKEND", "EVAL_CONFIG"]) vi.stubEnv(k, undefined);
    vi.stubEnv("EVAL_AGENT_RUN", "subagent");
    vi.stubEnv("EVAL_PLUGINS_DIR", join(temp, "plugins"));
    vi.resetModules();
    harness = { ...(await import("../temp-root.js")), ...(await import("../tasks.js")) };
    root = harness.startTempRoot();
    // All at once: a transcript that does not get better is read again for five seconds.
    await Promise.all(
      Object.keys(scripts).map(async (name) => {
        run[name] = await Promise.resolve().then(() => harness.agentTask(name, "worker")).catch((e: Error) => e);
      }),
    );
  }, 60_000);

  afterAll(() => {
    vi.unstubAllEnvs();
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test.each(Object.keys(GOOD))("measured: %s", (name) => {
    expect((run[name] as Result).measurementError).toBeUndefined();
    expect(run[name]).toMatchObject({
      text: "Done.", isError: false, sessionId: S, toolsUsed: ["Skill"], skillsLoaded: ["demo:x"], numTurns: 2,
      modelUsed: "claude-opus-5-6", effortUsed: "high", agentRun: { id: "a1", type: "demo:worker" },
      skillSource: "plugins", skillListing: { visibility: "complete", described: ["demo:x"] }, // it has the Skill tool, so a list
    });
  });

  test.each(Object.entries(BAD).map(([name, [, why]]) => [name, why] as const))("not measured: %s", (name, why) => {
    expect(run[name]).not.toBeInstanceOf(Error);
    expect((run[name] as Result).measurementError).toMatch(why);
    // Nothing the agent did is told, so nobody can read "it used no skill" out of it.
    expect(run[name]).toMatchObject({ isError: true, text: "", toolsUsed: [], skillsAttempted: [], skillsLoaded: [], filesRead: [] });
  });

  test.each([FAULT, "a fault, and the SDK failed too"])("%s is thrown and not taken for a run that could not be measured", (name) => {
    expect(run[name]).toBeInstanceOf(TypeError);
  });

  test("the folder an agent is started from stays until the run ends, and goes or stays by the rules for all of them", async () => {
    const starters = (dir: string) => readdirSync(dir).filter((f) => /^marketplace-eval-agent-\w{6}$/.test(f));
    expect(starters(root)).toHaveLength(Object.keys(scripts).length);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const said = () => warn.mock.calls.splice(0).flat().join("\n");

    vi.stubEnv("EVAL_KEEP_TEMP", "1");
    const kept = harness.startTempRoot();
    expect(await harness.agentTask("a run that ends well", "worker")).toMatchObject({ text: "Done.", isError: false });
    harness.endTempRoot(kept);
    expect(said()).toMatch(/^  eval temp folder kept: .*\n    kept on purpose/);
    expect(starters(kept)).toHaveLength(1);

    harness.endTempRoot(root);
    expect(said()).toMatch(/^  eval temp folder kept: .*\n    marketplace-eval-agent-\w{6} is not as it was made: added by-a-session\.txt$/);
    const written = starters(root).map((f) => join(root, f, "by-a-session.txt")).filter((f) => existsSync(f));
    expect(written).toHaveLength(1);

    rmSync(written[0]);
    harness.endTempRoot(root);
    expect(said()).toMatch(/^  eval temp folder not removed: .*EBUSY/);
  });
});
