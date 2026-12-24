import {
  describeSkill,
  describeSkillRetrieval,
  describeWorkflow,
  runSkillCases,
  runSkillRetrievalCases,
  runWorkflowCases,
} from "../../../../src/index.js";
import { cases } from "./check-procedures.cases.js";
import { retrievalCases } from "./check-procedures.retrieval.cases.js";
import { activationCases } from "./check-procedures.activation.cases.js";

// Content tier: what SKILL.md teaches (injected, no tools). Retrieval tier: whether guidance that lives
// in references/ is reached and applied. Workflow tier: whether the skill engages, and only when the
// task is about a procedure that judges something else.
describeSkill("check-procedures", () => runSkillCases("check-procedures", cases));
describeSkillRetrieval("check-procedures", () => runSkillRetrievalCases("check-procedures", retrievalCases));
describeWorkflow("check-procedures trigger", () => runWorkflowCases(activationCases));
