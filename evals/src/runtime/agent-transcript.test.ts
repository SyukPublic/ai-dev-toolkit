/** The transcript of an agent: what is read from a whole one, and that a doubtful one is no measurement. No CLI. */

import { describe, expect, test } from "vitest";
import { MeasurementError, readAgentTranscript } from "./agent-transcript.js";
import { skillEngaged } from "./skill-trace.js";

const who = { sessionId: "s", agentId: "a", task: "Base directory for this skill: C:\\x\n\nthe task", answer: "The end." };
type Row = Record<string, any>;

const base = (n: number, over: Row): Row => ({
  uuid: `u${n}`, parentUuid: n ? `u${n - 1}` : null, sessionId: "s", agentId: "a", isSidechain: true, version: "9.9.9",
  timestamp: `2026-12-24T00:00:0${n}.000Z`, ...over,
});
const user = (content: unknown): Row => ({ type: "user", message: { role: "user", content } });
const assistant = (id: string, block: Row, over: Row = {}): Row => ({
  type: "assistant",
  message: { id, model: "claude-x", content: [block], usage: { input_tokens: 10, output_tokens: 5 }, ...over },
});
const text = (t: string) => ({ type: "text", text: t });
const call = (id: string, name: string, input: Row) => ({ type: "tool_use", id, name, input });
const answer = (id: string, content: string) => user([{ type: "tool_result", tool_use_id: id, content }]);

/** Task, a preloaded skill, the list, one message of two blocks, its answers, the end. */
const whole = (): Row[] => [
  base(0, user(`${who.task}\n`)),
  base(1, user([text("<command-message>p:s</command-message>\n<command-name>p:s</command-name>"), text("Base directory for this skill: C:\\p\\skills\\s\n\nBody.\n\nMore.")])),
  base(2, { type: "attachment", attachment: { type: "skill_listing", content: "- p:s: what it is" } }),
  base(3, assistant("m1", text("First."))),
  base(4, assistant("m1", call("t1", "Skill", { skill: "p:other" }))),
  base(5, answer("t1", "Launching skill: p:other")),
  base(6, user([text("<command-name>p:other</command-name>"), text("Base directory for this skill: C:\\p\\skills\\other\n\nLoaded later.")])),
  base(7, assistant("m2", text("The end."))),
];

/** Two skills beside a slower call, so that their texts are off the way to the end. Seen like this from the CLI. */
const skillsAside = (): Row[] => [
  base(0, user(who.task)),
  base(1, assistant("m1", call("t1", "Skill", { skill: "p:a" }))),
  base(2, assistant("m1", call("t2", "Glob", { pattern: "**/*" }))),
  base(3, { ...answer("t1", "Launching skill: p:a"), parentUuid: "u1" }),
  base(4, { ...user([text("Base directory for this skill: C:\\p\\skills\\a\n\nBody.")]), sourceToolUseID: "t1" }),
  base(5, assistant("m1", call("t3", "Skill", { skill: "/b" }))), // on the text, which is what was written last
  base(6, { ...answer("t3", "Launching skill: b") }),
  base(7, { ...user([text("Base directory for this skill: C:\\p\\skills\\b\n\nBody.")]), sourceToolUseID: "t3" }),
  base(8, { ...answer("t2", ""), parentUuid: "u2" }), // no file found: a good answer of any other tool
  base(9, assistant("m2", text("The end."))),
];

const jsonl = (rows: Row[]) => rows.map((r) => `${JSON.stringify(r)}\n`).join("");
const read = (rows: Row[], identity = who) => readAgentTranscript(jsonl(rows), identity);

describe("a whole transcript", () => {
  test("gives the text, the trace, the models, the skills that were there first, and each message's use once", () => {
    const t = read(whole());
    expect(t).toMatchObject({
      text: "First.\nThe end.",
      models: ["claude-x"],
      cliVersion: "9.9.9",
      listing: "- p:s: what it is",
      numTurns: 2,
      inputTokens: 20,
      outputTokens: 10,
    });
    // A skill loaded later is no preloaded one, although its message looks the same.
    expect(t.preloaded).toEqual([{ name: "p:s", dir: "C:\\p\\skills\\s", text: "Body.\n\nMore." }]);
    expect(t.trace.skills.use()).toMatchObject({ skillsAttempted: ["p:other"], skillsLoaded: ["p:other"], skillsFailed: [] });
  });

  test("the order in the file does not matter, the time stamps do", () => {
    const [task, ...rest] = whole();
    expect(read([...rest.reverse(), task])).toEqual(read(whole()));
  });

  /** As the CLI writes them (2.1.211): each block has its line, a result hangs on its call, the last one leads on. */
  const parallel = (): Row[] => [
    base(0, user(who.task)),
    base(1, assistant("m1", { type: "thinking", thinking: "hm" })),
    base(2, assistant("m1", call("t1", "Skill", { skill: "p:a" }))),
    base(3, assistant("m1", call("t2", "Skill", { skill: "p:b" }))),
    base(4, assistant("m1", call("t3", "Read", { file_path: 5 }))),
    base(5, { ...answer("t2", "<tool_use_error>Unknown skill</tool_use_error>"), parentUuid: "u3" }),
    base(6, { ...answer("t1", "Launching skill: p:a"), parentUuid: "u2" }),
    base(7, { ...answer("t3", "no such file"), parentUuid: "u4" }),
    base(8, assistant("m2", text("One."))),
    base(9, assistant("m2", text("The end."))),
  ];

  test("calls beside each other, and an end of two texts, of which the CLI reports the last", () => {
    const t = read(parallel());
    expect(t).toMatchObject({ text: "One.\nThe end.", numTurns: 2 });
    expect(t.trace.tools).toEqual(["Skill", "Skill", "Read"]);
    expect(t.trace.reads).toEqual([]);
    expect(t.trace.skills.use()).toMatchObject({ skillsAttempted: ["p:a", "p:b"], skillsLoaded: ["p:a"], skillsFailed: ["p:b"] });
  });

  test("the end may lead back through any of the calls beside each other", () => {
    for (const parentUuid of ["u5", "u6", "u7"]) {
      const rows = parallel();
      Object.assign(rows[8], { parentUuid });
      expect(read(rows), parentUuid).toEqual(read(parallel()));
    }
  });

  test("skills and calls beside the way to the end, one of them called after another had its answer", () => {
    const t = read(skillsAside());
    expect(t.trace.tools).toEqual(["Skill", "Glob", "Skill"]);
    const use = t.trace.skills.use();
    expect(use).toMatchObject({ skillsLoaded: ["p:a", "/b"], skillsFailed: [] }); // as they were called
    expect(["a", "p:a", "b", "q:a"].map((skill) => skillEngaged(use, skill))).toEqual([true, true, true, false]);
    expect(t.preloaded).toEqual([]);
  });

  test("the text a skill brings may carry an earlier time than the answer of the call that loaded it", () => {
    const rows = whole();
    [rows[5].timestamp, rows[6].timestamp] = [rows[6].timestamp, rows[5].timestamp];
    expect(read(rows)).toEqual(read(whole()));
  });
});

describe("no measurement", () => {
  const change = (n: number, over: Row) => whole().map((r, i) => (i === n ? { ...r, ...over } : r));
  const message = (n: number, over: Row) => change(n, { message: { ...whole()[n].message, ...over } });
  /** A call of a skill with its answer, hanging on `parent`; on the answer itself they are a cycle of their own. */
  const detached = (parent: string): Row[] => [
    base(0, { ...assistant("mx", call("tx", "Skill", { skill: "p:alien" })), uuid: "x1", parentUuid: parent, timestamp: whole()[3].timestamp }),
    base(0, { ...answer("tx", "Launching skill: p:alien"), uuid: "x2", parentUuid: "x1", timestamp: whole()[3].timestamp }),
  ];
  /** The answer of the Skill call before the call. */
  const swapped = () => whole().map((r, i, all) => (i === 4 ? { ...r, message: all[5].message, type: "user" } : i === 5 ? { ...r, message: all[4].message, type: "assistant" } : r));

  const times = whole().map((r) => Date.parse(r.timestamp)).flatMap((t) => [t, t + 500]).map((t) => new Date(t).toISOString());
  const everywhere = (ids: string[], parents: string[]) =>
    ids.flatMap((id) => parents.flatMap((parentUuid) => times.map((timestamp) => ({ id, over: { uuid: "x1", parentUuid, timestamp } }))));

  test("a text beside the way is of another run, whatever answer it says it belongs to, wherever it hangs and whenever it was", () => {
    const places = everywhere(["m1", "m2"], ["u0", "u1", "u2", "u3", "u4", "u5", "u6"]);
    // The last text of all is the end itself, and then the real one is beside the way.
    for (const { id, over } of places) {
      const rows = [...whole(), base(0, { ...assistant(id, text("Gate PASS")), ...over })];
      expect(() => read(rows), JSON.stringify([id, over])).toThrow(/did not lead to its end/);
    }
    expect(places).toHaveLength(224);
  });

  test("so is the call of a skill with the id of a real message, unless it is where a parallel call is written", () => {
    const added = (id: string, over: Row) => [
      ...whole(),
      base(0, { ...assistant(id, call("tx", "Skill", { skill: "p:alien" })), ...over }),
      base(0, { ...answer("tx", "Launching skill: p:alien"), uuid: "x2", parentUuid: "x1", timestamp: over.timestamp }),
    ];
    // Not on the first lines, not beside the block that followed, and not under the id of another message.
    for (const { id, over } of [...everywhere(["m1", "m2"], ["u0", "u1", "u2", "u3"]), ...everywhere(["m2"], ["u4", "u5", "u6"])]) {
      expect(() => read(added(id, over)), JSON.stringify([id, over])).toThrow(/did not lead to its end/);
    }
    // Not on the end either, although its time says that it was before.
    for (const { id, over } of everywhere(["m1", "m2"], ["u7"]).filter((p) => p.over.timestamp < whole()[7].timestamp)) {
      expect(() => read(added(id, over)), JSON.stringify([id, over])).toThrow(/2 messages that did not lead to its end/);
    }
    // On the last call of the message, but written after that had its answer: the CLI would have hung it there.
    expect(() => read(added("m1", { uuid: "x1", parentUuid: "u4", timestamp: "2026-12-24T00:00:05.500Z" }))).toThrow(/did not lead to its end/);
    // Written before the answer it is a parallel call in every respect, and nothing in the file says otherwise.
    expect(read(added("m1", { uuid: "x1", parentUuid: "u4", timestamp: "2026-12-24T00:00:04.500Z" })).trace.tools).toEqual(["Skill", "Skill"]);
  });

  test("beside the way, a result hangs on its own call and a skill's text on the result that loaded it", () => {
    const beside = (n: number, over: Row) => skillsAside().map((r, i) => (i === n ? { ...r, ...over } : r));
    for (const [n, over] of [[4, { sourceToolUseID: undefined }], [4, { sourceToolUseID: "t2" }], [4, { type: "user", message: { content: "go on" } }]] as const) {
      expect(() => read(beside(n, over)), JSON.stringify(over)).toThrow(/did not lead to its end/);
    }
    const rows = whole().map((r) => ({ ...r }));
    // The answer of `t1` hangs on the next call and not on its own.
    rows.splice(5, 3, base(5, assistant("m1", call("t2", "Glob", {}))), base(6, answer("t1", "Launching skill: p:other")), base(7, { ...answer("t2", ""), parentUuid: "u5" }), base(8, assistant("m2", text("The end."))));
    expect(() => read(rows)).toThrow(/1 messages that did not lead to its end/);
  });

  const skillSaid = (block: Row) => message(5, { content: [{ type: "tool_result", tool_use_id: "t1", ...block }] });
  test.each<[string, Row]>([
    ["nothing", {}],
    ["an empty text", { content: "" }],
    ["the name of another skill", { content: "Launching skill: p:y" }],
    ["the refusal of another skill", { is_error: true, content: "<tool_use_error>Unknown skill: p:y</tool_use_error>" }],
    ["a load that is an error", { is_error: true, content: "Launching skill: p:other" }],
    ["a load, with an error flag that is a text", { is_error: "true", content: "Launching skill: p:other" }],
    ["a load and a refusal", { content: ["Launching skill: p:other", "<tool_use_error>Unknown skill: p:other</tool_use_error>"].map(text) }],
    ["a refusal and a load", { is_error: true, content: ["<tool_use_error>Unknown skill: p:other</tool_use_error>", "Launching skill: p:other"].map(text) }],
  ])("a Skill call whose answer says %s", (_, block) => {
    expect(() => read(skillSaid(block))).toThrow(MeasurementError);
    expect(() => read(skillSaid(block))).toThrow(/does not say whether the skill "p:other" was loaded/);
  });

  test("a real refusal of the Skill tool is a measurement, and the skill is among the failed ones", () => {
    const said = { is_error: true, content: "<tool_use_error>Unknown skill: p:other</tool_use_error>" };
    expect(read(skillSaid(said)).trace.skills.use()).toMatchObject({ skillsAttempted: ["p:other"], skillsLoaded: [], skillsFailed: ["p:other"] });
  });

  test.each<[string, Row[], RegExp]>([
    ["nothing in it", [], /cut short/],
    ["a line of another agent", change(4, { agentId: "b" }), /another agent or session/],
    ["a line of another session", change(4, { sessionId: "t" }), /another agent or session/],
    ["a line of the session that started it", change(4, { isSidechain: false }), /another agent or session/],
    ["two beginnings", change(3, { parentUuid: null }), /2 beginnings, 0 lines/],
    ["a line missing in the middle", whole().filter((_, i) => i !== 4), /1 beginnings, 1 lines/],
    ["an id that is there twice", [...whole(), { ...whole()[3] }], /two lines with one id/],
    ["an id that is there twice, on two different lines", change(4, { uuid: "u3" }), /two lines with one id/],
    ["a cycle of its own, with a skill in it", [...whole(), ...detached("x2")], /lead back to themselves/],
    ["a line that is its own predecessor", change(3, { parentUuid: "u3" }), /lead back to themselves/],
    ["a branch that did not lead to the end, with a skill in it", [...whole(), ...detached("u2")], /1 messages that did not lead to its end/],
    ["a branch that begins with the task", [...whole(), base(8, { ...user("and more"), parentUuid: "u0", timestamp: whole()[1].timestamp })], /1 messages that did not lead/],
    ["a message after the end, with an earlier time", [...whole(), base(8, { ...user("go on"), timestamp: whole()[6].timestamp })], /1 messages that did not lead/],
    ["only the answer", whole().slice(-1), /0 beginnings, 1 lines/],
    ["another task", message(0, { content: "Base directory for this skill: C:\\x\n\nthe task, and more" }), /task of this run/],
    ["a call without a result", message(5, { content: [] }), /tool calls without a result \(t1\)/],
    ["a result without a call", message(5, answer("t9", "Launching skill: p:other").message), /result without a call before it \(t9\)/],
    ["a result that comes before its call", swapped(), /result without a call before it \(t1\)/],
    ["two calls with one id", message(3, { content: [call("t1", "Read", { file_path: "a" })] }), /two tool calls with the id t1/],
    ["two calls with one id in one line", message(4, { content: [call("t1", "Skill", { skill: "a" }), call("t1", "Skill", { skill: "b" })] }), /two tool calls with the id t1/],
    ["two results of one call that contradict each other", message(6, answer("t1", "<tool_use_error>Unknown skill</tool_use_error>").message), /two results of one tool call \(t1\)/],
    ["two results of one call that are the same", message(6, whole()[5].message), /two results of one tool call \(t1\)/],
    ["another end than the CLI reported", message(7, { content: [text("Another end.")] }), /does not end with the answer/],
    ["the end missing", whole().slice(0, -1), /does not end with the answer/],
    ["an end without words", message(7, { content: [{ type: "thinking", thinking: "hm" }] }), /does not end with the answer/],
    ["words, and then an end without any", [...whole(), base(8, assistant("m3", { type: "thinking", thinking: "hm" }))], /does not end with the answer/],
    ["an error of the API in the place of an answer", message(7, { model: "<synthetic>", content: [text("API Error: 529")] }), /got no answer: API Error: 529/],
    ["an error of the API, marked as one", change(7, { isApiErrorMessage: true }), /got no answer/],
  ])("%s", (_, rows, why) => {
    expect(() => read(rows)).toThrow(MeasurementError);
    expect(() => read(rows)).toThrow(why);
  });

  test("an end without words is none, also when the CLI reported none", () => {
    const rows = message(7, { content: [{ type: "thinking", thinking: "hm" }] });
    expect(() => read(rows, { ...who, answer: "" })).toThrow(/does not end with the answer/);
  });

  const { message: _, ...bare } = whole()[4];
  test.each<[string, unknown, RegExp]>([
    ["null", null, /line 5 is not an object/],
    ["a list", [], /line 5 is not an object/],
    ["a text", "x", /line 5 is not an object/],
    ["a message without `message`", bare, /line 5 is of the type assistant and holds no message/],
    ["a message whose `message` is null", { ...bare, message: null }, /line 5 is of the type assistant and holds no message/],
    ["a message without an id of its own", { ...whole()[4], uuid: undefined }, /line 5 is a message without an id/],
    ["a message without a time", { ...whole()[4], timestamp: "soon" }, /line 5 is a message without a time/],
    ["a message without content", message(4, { content: undefined })[4], /line 5 is a message without content/],
    ["a block that is null", message(4, { content: [null] })[4], /line 5 is a message without content/],
    ["an answer without an id", message(4, { id: undefined })[4], /line 5 is an answer without its id/],
    ["tokens that are no number", message(4, { usage: { input_tokens: "10" } })[4], /line 5 is an answer whose use of tokens/],
    ["a text without text", message(4, { content: [{ type: "text" }] })[4], /line 5 has a block of text without/],
    ["a call without an id", message(4, { content: [{ type: "tool_use", name: "Skill", input: {} }] })[4], /line 5 has a tool call that is not whole/],
    ["a call in a message to the agent", { ...whole()[5], message: { content: [call("t2", "Skill", { skill: "x" })] } }, /line 5 has a tool call that is not whole or not the agent's/],
    ["a result without the id of its call", { ...whole()[5], message: { content: [{ type: "tool_result" }] } }, /line 5 has a tool result that names no call/],
  ])("a line that is JSON and no line of a transcript: %s", (_, line, why) => {
    const text = whole().map((r, i) => `${JSON.stringify(i === 4 ? line : r)}\n`).join("");
    expect(() => readAgentTranscript(text, who)).toThrow(MeasurementError);
    expect(() => readAgentTranscript(text, who)).toThrow(why);
  });

  test("a file cut in the middle of a line, with and without a newline after the cut", () => {
    const cut = jsonl(whole()).slice(0, -20);
    expect(() => readAgentTranscript(cut, who)).toThrow(/cut short/);
    expect(() => readAgentTranscript(`${cut}\n`, who)).toThrow(/cannot be read/);
  });
});
