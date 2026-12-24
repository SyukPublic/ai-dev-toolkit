/** A skill call is a request. Only the tool's answer says whether the skill was used. */

import { describe, expect, test } from "vitest";
import { SkillTrace, isSkill, skillEngaged } from "./skill-trace.js";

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

describe("skillEngaged", () => {
  const use = { skillsLoaded: [] as string[], skillFilesRead: [] as string[] };

  test("a loaded skill engages, by its bare name and by its full one", () => {
    expect(skillEngaged({ ...use, skillsLoaded: ["security"] }, "security")).toBe(true);
    expect(skillEngaged({ ...use, skillsLoaded: ["paved:security"] }, "security")).toBe(true);
    expect(isSkill("app-security", "security")).toBe(false);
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
