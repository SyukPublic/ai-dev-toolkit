import { describeSkill, describeWorkflow, runSkillCases, runWorkflowCases } from "../../../../src/index.js";
import { cases } from "./python-style.cases.js";
import { activationCases } from "./python-style.activation.cases.js";

// Content tier: what SKILL.md teaches (injected, no tools). Workflow tier: whether the skill engages.
describeSkill("python-style", () => runSkillCases("python-style", cases));
describeWorkflow("python-style trigger", () => runWorkflowCases(activationCases));
