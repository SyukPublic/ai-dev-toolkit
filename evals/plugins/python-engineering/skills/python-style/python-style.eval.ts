import {
  describeSkill,
  describeSkillRetrieval,
  describeWorkflow,
  runSkillCases,
  runSkillRetrievalCases,
  runWorkflowCases,
} from "../../../../src/index.js";
import { cases } from "./python-style.cases.js";
import { retrievalCases } from "./python-style.retrieval.cases.js";
import { activationCases } from "./python-style.activation.cases.js";

// Content tier: what SKILL.md teaches (injected, no tools). Retrieval tier: whether guidance that lives
// in references/ is reached and applied. Workflow tier: whether the skill engages.
describeSkill("python-style", () => runSkillCases("python-style", cases));
describeSkillRetrieval("python-style", () => runSkillRetrievalCases("python-style", retrievalCases));
describeWorkflow("python-style trigger", () => runWorkflowCases(activationCases));
