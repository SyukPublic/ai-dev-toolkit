import {
  describeSkill,
  describeSkillRetrieval,
  describeWorkflow,
  runSkillCases,
  runSkillRetrievalCases,
  runWorkflowCases,
} from "../../../../src/index.js";
import { cases } from "./dpdk-dataplane-engineering.cases.js";
import { decisionCases } from "./dpdk-dataplane-engineering.decisions.cases.js";
import { versionCases } from "./dpdk-dataplane-engineering.versions.cases.js";
import { retrievalCases } from "./dpdk-dataplane-engineering.retrieval.cases.js";
import { activationCases } from "./dpdk-dataplane-engineering.activation.cases.js";

// Three tiers, kept apart on purpose: the content tier asks what SKILL.md teaches (content injected,
// no tools), the retrieval tier asks whether guidance that lives in references/ is reached and
// applied (on-disk skill, tools granted), and the workflow tier asks whether the skill ENGAGES.
// They fail for different reasons and are read separately.
describeSkill("dpdk-dataplane-engineering", () =>
  runSkillCases("dpdk-dataplane-engineering", [...cases, ...decisionCases, ...versionCases]),
);
describeSkillRetrieval("dpdk-dataplane-engineering", () =>
  runSkillRetrievalCases("dpdk-dataplane-engineering", retrievalCases),
);
describeWorkflow("dpdk-dataplane-engineering trigger", () => runWorkflowCases(activationCases));
