/** A suite with the name of the skill tier, and in it a test with a session of the workflow tier, which `vitest list` cannot show. */
import { describe, vi } from "vitest";
import { recordedTest, runSkillCases } from "../dsl/case.js";
import { record } from "../records/record.js";
import { workflowTask } from "./no-model.js";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({})); // nothing here could start a session if it tried
vi.mock("../tasks.js", () => import("./no-model.js"));

describe("skill:misfiled", () => {
  runSkillCases("misfiled", [{ name: "in its place", prompt: "work" }]);
  recordedTest("out of place", async () => record("out of place", { result: await workflowTask("work"), outcome: true }));
});
