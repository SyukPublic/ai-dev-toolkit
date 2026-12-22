import { describeAgent, runAgentCases } from "../../../../src/index.js";
import { cases } from "./dataplane-reviewer.cases.js";

describeAgent("dataplane-reviewer", () => runAgentCases("dataplane-reviewer", cases));
