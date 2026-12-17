import { describeSkill, describeWorkflow, runSkillCases, runWorkflowCases } from "../../../../src/index.js";
import { cases } from "./agent-work.cases.js";
import { qualityCases } from "./agent-work.quality.cases.js";

// The script behind the skill tests itself (`agent_work.py --self-test`). These tiers cover whether the
// skill engages, and whether someone who has its rules writes down only what is known.
describeWorkflow("agent-work trigger", () => runWorkflowCases(cases));
describeSkill("agent-work", () => runSkillCases("agent-work", qualityCases));
