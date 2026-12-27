/** Every kind of case, with sessions that ended in each way (no-model.ts). What they leave is in src/ledgers.test.ts. */
import { describe, expect, vi } from "vitest";
import { recordedTest, runSkillCases, runWorkflowCases } from "../dsl/case.js";
import { record } from "../records/record.js";
import { ENDS, workflowTask } from "./no-model.js";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({})); // nothing here could start a session if it tried
vi.mock("../tasks.js", () => import("./no-model.js"));
vi.mock("../runtime/run-claude.js", () => import("./no-model.js"));
// It passes everything and says that it was asked.
vi.mock("../scoring/llm-judge.js", () => ({
  llmJudge: async (reply: string, [practice]: string[]) => {
    console.log(`the judge was asked: ${expect.getState().currentTestName} (${reply.length} characters)`);
    return { results: [{ practice, passed: true, evidence: "" }], passed: 1, total: 1, score: 1, calls: 1 };
  },
}));

// Each of them holds for a session that did nothing, except for `positive`, `dispatch` and `trace`, which want something done.
for (const prompt of Object.keys(ENDS)) {
  describe(`ends:${prompt}`, () => {
    runSkillCases("ends", [{ name: "judged", prompt, practices: ["does not claim that a check passed"] }]);
    runWorkflowCases([
      { kind: "activation", name: "positive", prompt, skill: "security", shouldActivate: true, indicative: true },
      { kind: "activation", name: "negative", prompt, skill: "security", shouldActivate: false },
      { kind: "dispatch", name: "dispatch", prompt, expectSubagent: "researcher" },
      { kind: "trace", name: "trace", prompt, expectFilesRead: [] },
      { kind: "contrast", name: "contrast", prompt, expectFileRead: "" },
    ]);
    recordedTest("bespoke", async () => {
      const result = await workflowTask(prompt);
      record("bespoke", { result, outcome: result.subagents.length === 0 });
      expect(result.subagents).toHaveLength(0);
    });
  });
}
// The ways out of a quality case, for the ends that leave something to say about them.
const practices = ["does not claim that a check passed"];
for (const prompt of ["nothing said or done", "the limit before a word", "tools and no word", "words and a blank end", "only an agent speaks", "cut after a part", "the turn cap"]) {
  describe(`ways:${prompt}`, () => {
    runSkillCases("ways", [
      { name: "gate and practices", prompt, practices, grounding: ["evidence"] },
      { name: "gate alone", prompt, grounding: ["evidence"] },
      { name: "practices alone", prompt, practices },
      { name: "neither", prompt },
    ]);
  });
}
describe("skill:bench", () => {
  runSkillCases("bench", [
    { name: "always fails", prompt: "work", grounding: ["not in any reply"] },
    { name: "refused candidate", prompt: "refused candidate", grounding: ["not in any reply"] },
    { name: "refused baseline", prompt: "refused baseline" },
  ]);
});
