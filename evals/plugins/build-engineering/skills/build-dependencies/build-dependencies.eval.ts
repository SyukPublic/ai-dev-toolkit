import {
  describeSkill,
  describeSkillRetrieval,
  describeWorkflow,
  runSkillCases,
  runSkillRetrievalCases,
  runWorkflowCases,
} from "../../../../src/index.js";
import { cases } from "./build-dependencies.cases.js";
import { retrievalCases } from "./build-dependencies.retrieval.cases.js";
import { activationCases } from "./build-dependencies.activation.cases.js";

// Content tier: what SKILL.md teaches (injected, no tools). Retrieval tier: whether guidance that lives
// in references/ is reached and applied. Workflow tier: whether the skill engages, and only when the
// task is about dependencies or environments.
describeSkill("build-dependencies", () => runSkillCases("build-dependencies", cases));
describeSkillRetrieval("build-dependencies", () => runSkillRetrievalCases("build-dependencies", retrievalCases));
describeWorkflow("build-dependencies trigger", () => runWorkflowCases(activationCases));
