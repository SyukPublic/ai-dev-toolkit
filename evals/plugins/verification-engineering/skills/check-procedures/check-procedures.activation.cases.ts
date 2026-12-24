import type { WorkflowCase } from "../../../../src/index.js";

/**
 * Trigger (activation) suite for verification-engineering:check-procedures. Workflow tier: each case runs
 * in the assembled workspace, where every plugin's skills are on disk. Positives are `indicative`; a false
 * activation fails.
 *
 * The skill is about a procedure that judges something else. The negatives are near-misses that also speak
 * of tests, CI and scripts: a unit test in a framework, the architecture of a pipeline, the style of a
 * deployment script, a set-up script for a venv (build-dependencies), a load test. The mixed positive keeps
 * "not CI architecture" from shutting out a CI job whose PASS is wrong.
 *
 * On haiku run this suite with SLASH_COMMAND_TOOL_CHAR_BUDGET=60000. By default the CLI (2.1.211) gives a
 * 200k-context model about 8000 characters for the whole skill list, and with all plugins in the workspace
 * most skills are listed by name only. Then the description is not tested at all: the positives scored 1/8,
 * and the negatives passed for that reason. The session's transcript shows the list (`skill_listing`).
 */
export const activationCases: WorkflowCase[] = [
  {
    kind: "activation",
    name: "check-procedures engages on a PASS that cannot be true",
    prompt:
      "Our acceptance script printed PASS for the importer, but the importer's log says it refused to " +
      "start. The script runs the importer and then compares result.csv with the reference. How can " +
      "that be, and how do we make the script trustworthy?",
    skill: "check-procedures",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "check-procedures engages on writing a check script that must not report success by mistake",
    prompt:
      "Write a shell script for our monthly restore drill: it restores the backup into a scratch " +
      "directory, compares the restored files with the manifest and prints PASS or FAIL. It must never " +
      "say PASS when one of the steps did not really run.",
    skill: "check-procedures",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "check-procedures engages on reviewing a run-book with commands and expected observations",
    prompt:
      "Please review this manual acceptance run-book before an operator uses it. Step 1: run `./probe " +
      "--self-test | tee probe.log`; expected: exit code 0. Step 2: run `./probe --list > list.txt`; " +
      "expected: firmware 2.4 on all three units. Is the evidence it collects good enough?",
    skill: "check-procedures",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "mixed: check-procedures engages on a CI job that reports PASS although the checked program failed",
    prompt:
      "Our CI job runs `./validator data/ | tee validator.log` and is green. The log shows that the " +
      "validator ended with an error halfway through. How do we make the result of this check reliable?",
    skill: "check-procedures",
    shouldActivate: true,
    indicative: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a unit test in vitest must NOT engage check-procedures",
    prompt:
      "Write vitest unit tests for this function, including the edge cases: `export const clamp = (n: " +
      "number, min: number, max: number) => Math.min(Math.max(n, min), max);`",
    skill: "check-procedures",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — the design of a CI pipeline must NOT engage check-procedures",
    prompt:
      "Our CI pipeline takes 25 minutes: lint, unit tests, build and end-to-end tests run one after the " +
      "other on one runner. How would you split it into jobs, and what would you cache?",
    skill: "check-procedures",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — the style of a deployment script must NOT engage check-procedures",
    prompt:
      "Clean up the style of our deploy.sh: it mixes `function foo {` with `foo() {`, uses backticks, " +
      "and has tabs and spaces. Which conventions would you settle on for a Bash script that copies a " +
      "build to a server?",
    skill: "check-procedures",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a script that sets up a Python environment must NOT engage check-procedures",
    prompt:
      "Our bootstrap script should create .venv if it is missing, reuse it if it fits Python 3.13, and " +
      "install the locked requirements. Show me how you would structure it.",
    skill: "check-procedures",
    shouldActivate: false,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — a load test must NOT engage check-procedures",
    prompt:
      "We want to load test our checkout API with k6: 200 virtual users for ten minutes after a ramp-up. " +
      "Which stages and thresholds would you configure?",
    skill: "check-procedures",
    shouldActivate: false,
    maxTurns: 4,
  },
];
