/**
 * Cases that name a host project, through the runners that every suite uses. The session is a mock: it leaves a folder in
 * FIXTURE_OUT, under the prompt of the case, and copies the two folders of an agent session into it before the run removes them.
 * No model.
 */
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, vi } from "vitest";
import { runAgentCases, runSkillCases, runSkillRetrievalCases } from "../dsl/case.js";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: async function* ({ prompt, options }: { prompt: string; options: { cwd: string; plugins?: { path: string }[] } }) {
    const to = join(process.env.FIXTURE_OUT!, prompt);
    mkdirSync(to);
    if (options.plugins) {
      // Only here: without plugins it can be a session of the skill tier, whose working folder is the whole repository.
      cpSync(options.cwd, join(to, "workspace"), { recursive: true });
      cpSync(dirname(options.plugins[0].path), join(to, "plugins"), { recursive: true });
    }
    yield { type: "result", subtype: "success", result: "an answer", num_turns: 1 };
  },
}));

const theCase = (prompt: string) => ({ name: "in its host project", prompt, grounding: ["an answer"], hostProject: process.env.FIXTURE_HOST });

describe("agent:helper", () => runAgentCases("helper", [theCase("agent")]));
// The types of these two have no such field. A case that is built elsewhere can bring one all the same, as these do.
describe("skill:one", () => runSkillCases("one", [theCase("skill")]));
describe("retrieval:one", () => runSkillRetrievalCases("one", [theCase("retrieval")]));
