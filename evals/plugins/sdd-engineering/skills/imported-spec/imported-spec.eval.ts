import { describeSkill, describeWorkflow, runSkillCases, runWorkflowCases } from "../../../../src/index.js";
import { cases } from "./imported-spec.cases.js";
import { qualityCases } from "./imported-spec.quality.cases.js";

// The script behind the skill is deterministic and tests itself (`spec_package.py --self-test`).
// These two tiers cover what it cannot: whether the skill engages, and whether a reader who has the
// rules keeps the source's wording in one place.
describeWorkflow("imported-spec trigger", () => runWorkflowCases(cases));
describeSkill("imported-spec", () => runSkillCases("imported-spec", qualityCases));
