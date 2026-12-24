/** A skill call is a request. Only the tool's answer says whether the skill was used. */

import { describe, expect, test } from "vitest";
import { SkillTrace, isSkill, skillAnswer, skillEngaged, skillName } from "./skill-trace.js";

const skill = (id: string, name: string) => ({ id, name: "Skill", input: { skill: name } });
const read = (id: string, file_path: string) => ({ id, name: "Read", input: { file_path } });
const answer = (tool_use_id: string, over = {}) => ({ type: "tool_result", tool_use_id, content: "ok", ...over });

describe("SkillTrace", () => {
  test("keeps the call, the load, the refusal and the read apart", () => {
    const t = new SkillTrace();
    for (const c of [skill("1", "p:a"), skill("2", "p:b"), skill("3", "c"), read("4", "C:\\ws\\.claude\\skills\\d\\SKILL.md")]) t.call(c);
    t.result(answer("1"));
    t.result(answer("2", { is_error: true, content: "<tool_use_error>Unknown skill: p:b</tool_use_error>" }));
    t.result(answer("4"));
    expect(t.use()).toEqual({
      skillsAttempted: ["p:a", "p:b", "c"], // c was never answered: attempted, and nothing more
      skillsLoaded: ["p:a"],
      skillsFailed: ["p:b"],
      skillFilesRead: ["C:/ws/.claude/skills/d/SKILL.md"],
    });
  });

  test("an error text is a refusal even without the error flag", () => {
    const t = new SkillTrace();
    t.call(skill("1", "a"));
    t.result(answer("1", { content: "<tool_use_error>Unknown skill: a</tool_use_error>" }));
    expect(t.use()).toMatchObject({ skillsLoaded: [], skillsFailed: ["a"] });
  });

  test.each([
    ["a list of text blocks", [{ type: "text", text: "<tool_use_error>Unknown skill: a</tool_use_error>" }], false],
    ["not in the first block", [{ type: "text", text: "" }, { type: "text", text: "\n<tool_use_error>denied</tool_use_error>" }], false],
    ["a list of text blocks without the tag", [{ type: "text", text: "Launching skill: a" }], true],
    ["the tag quoted inside a text", [{ type: "text", text: "Launching skill: a, see <tool_use_error>" }], true],
  ])("the answer as %s", (_, content, loads) => {
    const t = new SkillTrace();
    t.call(skill("1", "a"));
    t.call(read("2", "/ws/skills/a/SKILL.md"));
    t.result(answer("1", { content }));
    t.result(answer("2", { content }));
    expect(t.use()).toMatchObject({ skillsLoaded: loads ? ["a"] : [], skillsFailed: loads ? [] : ["a"] });
    expect(skillEngaged(t.use(), "a")).toBe(loads);
  });

  test("a failed read of a skill's file, and the read of any other file, are not listed", () => {
    const t = new SkillTrace();
    t.call(read("1", "/ws/.claude/skills/a/SKILL.md"));
    t.call(read("2", "/ws/docs/skills.md"));
    expect(t.result(answer("1", { is_error: true }))).toBe(true);
    expect(t.result(answer("2"))).toBe(false);
    expect(t.use().skillFilesRead).toEqual([]);
  });
});

describe("what the Skill tool answered", () => {
  const refusal = (text: string) => ({ is_error: true, content: `<tool_use_error>${text}</tool_use_error>` });
  const blocks = (...texts: string[]) => ({ content: texts.map((text) => ({ type: "text", text })) });

  test.each<[string, unknown, object, "loaded" | "failed" | undefined]>([
    // Word for word what CLI 2.1.211 answers.
    ["a full name", "p:a", { content: "Launching skill: p:a" }, "loaded"],
    ["a bare name", "a", { content: "Launching skill: a" }, "loaded"],
    ["a slash in front", "/p:a", { content: "Launching skill: p:a" }, "loaded"],
    ["spaces around it", " p:a ", { content: "Launching skill: p:a" }, "loaded"],
    ["a skill that forks", "p:a", { content: 'Skill "p:a" completed (forked execution).\n\nResult:\ndone' }, "loaded"],
    ["unknown", "p:b", refusal("Unknown skill: p:b"), "failed"],
    ["unknown, with a slash in front", "/p:b", refusal("Unknown skill: p:b"), "failed"],
    ["unknown, with a hint", "nope", refusal("Unknown skill: nope. Did you mean copy?"), "failed"],
    ["not for the model", "p:h", refusal("Skill p:h cannot be used with Skill tool due to disable-model-invocation"), "failed"],
    ["unknown here, but there are others", "a", refusal("Unknown skill: a. Directory-scoped variants exist: web:a, api:a — invoke the variant whose directory contains the files you are working on."), "failed"],
    ["not among the skills of the session", "p:a", refusal("Skill p:a is not in this session's skills allowlist"), "failed"],
    ["a command", "compact", refusal("compact is a built-in CLI command, not a skill. Ask the user to run it."), "failed"],
    ["no name", "", refusal("Invalid skill format: "), "failed"],
    ["a call that was denied", "p:a", { is_error: true, content: "Permission to use Skill has been denied." }, "failed"],
    ["a call without the parameter", undefined, refusal("InputValidationError: Skill failed due to the following issue:"), "failed"],
    // The same skill, in other words.
    ["a bare name, answered with the full one", "a", { content: "Launching skill: p:a" }, "loaded"],
    ["a full name, answered with the bare one", "p:a", { content: "Launching skill: a" }, "loaded"],
    ["a list of text blocks", "a", { content: [{ type: "text", text: "Launching skill: a" }] }, "loaded"],
    ["the error flag alone", "a", { is_error: true }, "failed"],
    ["a refusal without the flag", "a", { content: "<tool_use_error>Unknown skill: a</tool_use_error>" }, "failed"],
    ["a load that says it is no error", "a", { is_error: false, content: "Launching skill: a" }, "loaded"],
    ["an empty text beside it", "a", blocks("", "Launching skill: a"), "loaded"],
    // A quote is no answer.
    ["a result that quotes a refusal and a load", "p:a", { content: `Skill "p:a" completed (forked execution).\n\nResult:\n${refusal("Unknown skill: p:a").content}\nLaunching skill: p:b` }, "loaded"],
    ["a refusal that quotes a load", "p:a", refusal("InputValidationError: got\nLaunching skill: p:a"), "failed"],
    ["a denied call that quotes a load", "p:a", { is_error: true, content: "Denied:\nLaunching skill: p:a" }, "failed"],
    // Nobody can say.
    ["nothing", "p:a", {}, undefined],
    ["an empty text", "p:a", { content: "" }, undefined],
    ["an empty list", "p:a", { content: [] }, undefined],
    ["another text", "p:a", { content: "ok" }, undefined],
    ["a text that only begins like it", "p:a", { content: "Launching skill: p:a\nand more" }, undefined],
    ["another skill of the plugin", "p:a", { content: "Launching skill: p:b" }, undefined],
    ["the skill of another plugin", "p:a", { content: "Launching skill: q:a" }, undefined],
    ["a skill whose name ends alike", "a", { content: "Launching skill: p:ba" }, undefined],
    ["another skill that forked", "p:a", { content: 'Skill "p:b" completed (forked execution).\n\nResult:\np:a' }, undefined],
    ["the refusal of another skill", "p:a", refusal("Unknown skill: p:b"), undefined],
    ["the refusal of another skill that is not for the model", "p:a", refusal("Skill p:h cannot be used with Skill tool due to disable-model-invocation"), undefined],
    ["the refusal of a command", "p:a", refusal("compact is a built-in CLI command, not a skill. Ask the user to run it."), undefined],
    ["a load that is an error", "p:a", { is_error: true, content: "Launching skill: p:a" }, undefined],
    ["a load, and then more, that is an error", "p:a", { is_error: true, content: "Launching skill: p:a\nand more" }, undefined],
    ["a load and a refusal", "p:a", blocks("Launching skill: p:a", refusal("Unknown skill: p:a").content), undefined],
    ["a refusal and a load", "p:a", blocks(refusal("Unknown skill: p:a").content, "Launching skill: p:a"), undefined],
    ["both, as an error", "p:a", { is_error: true, ...blocks("Launching skill: p:a", refusal("Unknown skill: p:a").content) }, undefined],
    ["both in one text", "p:a", { content: `Launching skill: p:a\n${refusal("Unknown skill: p:a").content}` }, undefined],
    ["both in one text, the refusal first", "p:a", refusal("Unknown skill: p:a</tool_use_error>\n<tool_use_error>denied</tool_use_error>\nLaunching skill: p:a"), undefined],
    ["a skill that forked, and its refusal", "p:a", blocks('Skill "p:a" completed (forked execution).', refusal("Unknown skill: p:a").content), undefined],
    ["the refusals of two skills", "p:a", blocks(refusal("Unknown skill: p:a").content, refusal("Unknown skill: p:b").content), undefined],
    ["two loads", "p:a", blocks("Launching skill: p:a", "Launching skill: p:a"), undefined],
    ["an error flag that is a text", "p:a", { is_error: "true", content: "Launching skill: p:a" }, undefined],
    ["an error flag that is another text", "p:a", { is_error: "false", content: "Launching skill: p:a" }, undefined],
    ["an error flag that is null", "p:a", { is_error: null, content: "Launching skill: p:a" }, undefined],
    ["an error flag that is a number, on a refusal", "p:a", { ...refusal("Unknown skill: p:a"), is_error: 1 }, undefined],
    ["a refusal that is no error", "p:a", { ...refusal("Unknown skill: p:a"), is_error: false }, undefined],
    ["a load by a call without a name", undefined, { content: "Launching skill: p:a" }, undefined],
  ])("%s", (_, called, said, what) => expect(skillAnswer(called, said)).toBe(what));
});

describe("skillEngaged", () => {
  const use = { skillsLoaded: [] as string[], skillFilesRead: [] as string[] };

  test("a loaded skill engages, by its bare name and by its full one", () => {
    expect(skillEngaged({ ...use, skillsLoaded: ["security"] }, "security")).toBe(true);
    expect(skillEngaged({ ...use, skillsLoaded: ["paved:security"] }, "security")).toBe(true);
    expect(isSkill("app-security", "security")).toBe(false);
  });

  test.each(["b", "/b", "p:b", "/p:b", "p:b ", " /b\n"])("%j is a call of the skill, in the form the CLI takes for it too", (called) => {
    expect(skillAnswer(called, { content: `Launching skill: ${skillName(called)}` })).toBe("loaded");
    expect(skillEngaged({ ...use, skillsLoaded: [called] }, "b")).toBe(true);
    for (const other of ["q:b", "a", "p", "/b"]) expect(skillEngaged({ ...use, skillsLoaded: [called] }, other), other).toBe(false);
    expect(skillEngaged({ ...use, skillsLoaded: [called] }, "p:b")).toBe(called.includes("p:")); // a bare call does not say whose
  });

  test.each(["//b", "/ b", "p:/b", "p: b", "p/b"])("%j is none, and the CLI would not take it for one", (called) => {
    expect(skillEngaged({ ...use, skillsLoaded: [called] }, "b")).toBe(false);
  });

  test("so does reading its SKILL.md, but not one of its references", () => {
    expect(skillEngaged({ ...use, skillFilesRead: ["/ws/skills/a/SKILL.md"] }, "a")).toBe(true);
    expect(skillEngaged({ ...use, skillFilesRead: ["/ws/skills/a/references/x.md"] }, "a")).toBe(false);
  });

  test.each([
    ["/ws/.claude/skills/a/SKILL.md", true],
    ["skills/a/SKILL.md", true],
    ["C:\\ws\\skills\\a\\SKILL.md", true],
    ["/ws/skills//a/./references/../SKILL.md", true],
    ["/ws/skills/a/SKILL.md.bak", false],
    ["/ws/skills/a/SKILL.md.old", false],
    ["/ws/skills/a/SKILL.md/../references/x.md", false],
    ["/ws/other-skills/a/SKILL.md", false],
    ["/ws/skills/ba/SKILL.md", false],
  ])("%s: %s", (path, engaged) => expect(skillEngaged({ ...use, skillFilesRead: [path] }, "a")).toBe(engaged));

  test("a refused call never does", () => {
    const t = new SkillTrace();
    t.call(skill("1", "security"));
    t.result(answer("1", { is_error: true }));
    expect(skillEngaged(t.use(), "security")).toBe(false);
  });
});
