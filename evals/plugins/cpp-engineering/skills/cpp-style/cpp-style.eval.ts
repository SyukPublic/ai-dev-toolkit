import { describeSkill, describeWorkflow, runSkillCases, runWorkflowCases } from "../../../../src/index.js";
import { cases } from "./cpp-style.cases.js";
import { activationCases } from "./cpp-style.activation.cases.js";

// Content tier: what SKILL.md teaches (injected, no tools). Workflow tier: whether the skill engages.
describeSkill("cpp-style", () => runSkillCases("cpp-style", cases));
describeWorkflow("cpp-style trigger", () => runWorkflowCases(activationCases));
