import {
  describeSkill,
  describeSkillRetrieval,
  describeWorkflow,
  runSkillCases,
  runSkillRetrievalCases,
  runWorkflowCases,
} from "../../../../src/index.js";
import { cases } from "./cpp-style.cases.js";
import { retrievalCases } from "./cpp-style.retrieval.cases.js";
import { activationCases } from "./cpp-style.activation.cases.js";

// Content tier: what SKILL.md teaches (injected, no tools). Retrieval tier: whether guidance that
// lives in references/ (tooling.md) is reached and applied. Workflow tier: whether the skill engages.
describeSkill("cpp-style", () => runSkillCases("cpp-style", cases));
describeSkillRetrieval("cpp-style", () => runSkillRetrievalCases("cpp-style", retrievalCases));
describeWorkflow("cpp-style trigger", () => runWorkflowCases(activationCases));
