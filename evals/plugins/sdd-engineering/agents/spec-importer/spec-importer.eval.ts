import { describeAgent, runAgentCases } from "../../../../src/index.js";
import { cases } from "./spec-importer.cases.js";

describeAgent("spec-importer", () => runAgentCases("spec-importer", cases));
