import { describe, vi } from "vitest";
import { runSkillCases } from "../dsl/case.js";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({})); // nothing here could start a session if it tried
vi.mock("../tasks.js", () => import("./no-model.js"));

describe("skill:two", () => runSkillCases("two", [{ name: "same name", prompt: "work" }]));
