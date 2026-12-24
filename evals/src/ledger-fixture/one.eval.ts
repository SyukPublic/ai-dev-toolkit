import { setTimeout as sleep } from "node:timers/promises";
import { beforeAll, describe, test, vi } from "vitest";
import { runSkillCases, runWorkflowCases } from "../dsl/case.js";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({})); // nothing here could start a session if it tried
vi.mock("../tasks.js", () => import("./no-model.js"));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const writeFileSync: typeof fs.writeFileSync = (file, ...rest) => {
    if (String(file).includes("cannot-be-written")) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    fs.writeFileSync(file, ...rest);
  };
  return { ...fs, writeFileSync };
});
vi.mock("../scoring/llm-judge.js", async (original) => ({
  ...(await original<object>()),
  llmJudge: async (_reply: string, [practice]: string[]) => {
    if (practice === "met") return { results: [{ practice, passed: true, evidence: "a finished verdict" }], passed: 1, total: 1, score: 1, calls: 1 };
    throw Object.assign(new (await original<typeof import("../scoring/llm-judge.js")>()).JudgeError("no JSON"), { calls: 2 });
  },
}));

const long = "a name longer than the eighty characters a reply file keeps of it, so that two of them end up ";
describe("skill:one", () => {
  runSkillCases("one", [
    { name: "same name", prompt: "work" },
    { name: `${long}first`, prompt: "work" },
    { name: `${long}second`, prompt: "work" },
    { name: "dies", prompt: "die" },
    { name: "judge fails", prompt: "work", practices: ["p"] },
    { name: "nothing measured", prompt: "not measured", practices: ["met"] },
    { name: "scored and cannot be written", prompt: "work", practices: ["met"] },
  ]);
  test.skip("skipped", () => {});
  test.todo("to do");
  test("leaves none by design", () => {});
});
describe("workflow:one", () => {
  runWorkflowCases([{ kind: "activation", name: "engages", prompt: "work", skill: "security", shouldActivate: true, indicative: true }]);
});
describe("skill:hook", () => {
  beforeAll(() => {
    throw new Error("the hook failed");
  });
  runSkillCases("hook", [{ name: "never ran", prompt: "work" }]);
});
describe("skill:slow", () => {
  vi.setConfig({ testTimeout: 50 }); // for the tests from here on
  runSkillCases("slow", [{ name: "outlives its test", prompt: "work" }]);
  test("runs by then", async () => void (await sleep(200)), 5_000);
});
