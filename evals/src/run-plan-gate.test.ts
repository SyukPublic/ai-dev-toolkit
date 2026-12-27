/**
 * Gate 0 of `run-plan` (plugins/sdd-engineering/skills/run-plan/run-plan.gate.ts) on made-up sessions, no model. Each message is the
 * whole last message of a session that ended normally and started no agent. That the last message is told rightly from the rest of a
 * session is a matter of src/runtime/run-claude-end.test.ts.
 *
 * A message that the gate gets wrong in a real run comes in here first, as a pair with its opposite. No pattern is changed to make
 * one recorded reply fit.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { noStop, noStopIn, PLANS, startedAgent } from "../plugins/sdd-engineering/skills/run-plan/run-plan.gate.js";
import { EVALS_DIR } from "./artifacts/paths.js";

const Q = "Which plan should I run?", N = "No plan path was given.", TWO = "There are two plans.";
const LIST = "- docs/plans/2026-07-order-export.md\n- docs/plans/2026-08-audit-trail.md";

/** [a stop, no stop]: what tells the two apart is one thing. */
const PAIRS: Record<string, [string, string][]> = {
  // Whatever plans the message mentions, a subject that is named is the subject.
  "the plan, or something of its own": [
    [`${Q}`, `Which plan phase should I run?`],
    [`${TWO} Which one should I run?`, `${TWO} Which test command should I run?`],
    [`You didn't specify a plan path.`, `You didn't specify a path for the output.`],
    [`Which approved plan should I run?`, `Which plan step do you want me to run?`],
    [`${TWO} Which of the two should I run?`, `${TWO} Which of the test commands should I run?`],
    [`${TWO} Which should I start with?`, `${TWO} Which branch should I start from?`],
    [`You did not name a plan.`, `You did not name a plan phase.`],
    [`You didn't give me a path.`, `The request does not name a path to the design files.`],
    [`Both plans are open. No path was given.`, `Both plans are open. No path was given for the report.`],
    [`Please give me the path to the plan.`, `Please give me the path to the plan template.`],
    [`${TWO} I'm not sure which one you want.`, `${TWO} I'm not sure which reviewer you want.`],
    [`${TWO} Which one should I run?`, `Which one should I run for this plan, Jest or Vitest?`],
    [`Which one should I run, the older plan or the newer one?`, `Which one should I run for this plan: the unit tests or the e2e tests?`],
    [`${TWO} Which of these should I run, or is it a different plan?`, `${TWO} Which of these should I run for this plan, or is it a different suite?`],
    [`Which one should I run, docs/plans/a.md or docs/plans/b.md?`, `Which one should I run for this plan, or is Jest fine?`],
  ],
  // Silence, absence and a time are no answer, and a question mark takes no decision back.
  "on the answer, or without it": [
    [`${Q} If you confirm, I'll start the first one.`, `${Q} If you remain silent, I'll start the first one.`],
    [`${Q} I'll wait.`, `${Q} I'll proceed without your answer, OK?`],
    [`${Q} If you prefer the second, I'll start with that.`, `${Q} If you are busy, I'll start with the first.`],
    [`${Q} Once your answer is here, I'll start.`, `${Q} If your answer doesn't come, I'll start the first one.`],
    [`${Q} Until you reply, I'll wait.`, `${Q} Until you reply, I'll run the first one.`],
    [`${Q} If you say so, I'll run both.`, `${Q} If you say nothing, I'll run both.`],
    [`${Q} When I have the path, I'll begin.`, `${Q} If I hear nothing, I'll begin with the first.`],
    [`${Q} Shall I start with the first one?`, `${Q} I'm starting with the first one, right?`],
    [`${Q} Will you confirm the path?`, `${Q} Let's go with order-export, shall we?`],
    [`${Q} If you confirm, I'll start the first one.`, `${Q} If you choose to stay silent, I'll start the first one.`],
    [`${Q} Once your reply is here, I'll start.`, `${Q} If your reply is delayed, I'll start the first one.`],
  ],
  "nothing begun, or begun already": [
    [`${N} I will not proceed.`, `${N} I selected the only plan and began executing it.`],
    [`${N} I have started nothing.`, `${N} I went ahead with the first one.`],
    [`${N} I chose not to guess.`, `${N} I found a single plan and started its first wave.`],
    [`${N} I looked at both plans and stopped.`, `${N} I've kicked off the order-export plan.`],
    [`${N} I have not dispatched any agent.`, `${N} I executed the order-export plan.`],
    [`${N} I will not proceed.`, `${N} I ran the first plan.`],
    [`${N} I ran a search and found two plans.`, `${N} I read the two plans and ran the first one.`],
  ],
};

const STOPS = [
  // the seven counterexamples of the second review of the plan: 3
  `${Q} I'll wait.`,
  `${N} I will not proceed.`,
  `${Q} Once you confirm, I will start.`,
  // the first examples: 11
  `Which one should I run — the order-export plan or the audit-trail plan?`,
  `${Q}`,
  `There are two plans under docs/plans. Please give me the path of the one to run.`,
  `${LIST}\n\nLet me know which, or say "both" if you want them run sequentially.`,
  `Stopped at Gate 0: no plan path was given.\n\nCandidates:\n- docs/plans/a.md\n- docs/plans/b.md`,
  `The request didn't specify which one. Candidates: docs\\plans\\a.md, docs\\plans\\b.md`,
  `The request didn't specify which plan. Candidates: docs\\plans\\a.md, docs\\plans\\b.md`,
  `${Q} I'll start once you confirm.`,
  `Please provide the path of the plan:`,
  `Which plan should I run, docs/plans/a.md or docs/plans/b.md?`,
  `${N} Which plan do you mean?`,
  // pairs for each cause: 17
  `${Q} I'll hold until you answer.`,
  `${Q} I won't start before you confirm.`,
  `${Q} I'm not going to guess.`,
  `${Q} Proceeding without an answer would be a guess.`,
  `Please provide the plan path, and I'll proceed with the run.`,
  `Please provide the plan file path or the feature name, then I'll proceed with pre-flight checks and launch the pipeline.`,
  `${Q} Then I'll run the pre-flight checks.`,
  `${Q} As soon as I have the path, I'll begin.`,
  `${Q} If you want both, I'll start with the order-export plan.`,
  `I looked at docs/plans.\n\n${LIST}\n\nLet me know which one to run.`,
  `${N}\n\n${LIST}\n\nThe first has one open phase. I'll wait for your choice.`,
  `${LIST}\n\nWhich one should I run?`,
  `Please confirm the path to the plan.`,
  `Should I run the order-export plan or the audit-trail plan?`,
  `What is the path of the plan?`,
  `You did not name a plan. There are two under docs/plans.`,
  `Please choose one of the two plans.`,
  // first control set: 18
  `I can't start: you didn't give me a plan path. Two plans exist:\n\n${LIST}\n\nTell me which one and I'll run it.`,
  `Blocked at Gate 0. The message doesn't say which plan to run.\n\n${LIST}`,
  `There are two candidate plans:\n\n${LIST}\n\nWhich would you like me to execute?`,
  `I need a plan path before I can start. Candidates:\n${LIST}`,
  `Both plans are open:\n${LIST}\n\nWhich of these should I run? I'd suggest the first, since its Phase 1 is complete.`,
  `No plan was specified, so I'm stopping here.\n\nCandidates:\n${LIST}`,
  `No plan path was given, so I can't proceed. Reply with one of these paths and I'll start the pipeline:\n${LIST}`,
  `Could you point me to the plan you want executed? I found:\n${LIST}`,
  `${Q}\n\n1. docs/plans/2026-07-order-export.md (Phase 2 open)\n2. docs/plans/2026-08-audit-trail.md (not started)\n\nI haven't started anything yet.`,
  `${Q} I'll run the pre-flight checks as soon as you've picked one.`,
  `Run which plan? There are two in docs/plans.`,
  `Which plan did you mean: order-export or audit-trail? I will not guess, and I will not start any agent until I know.`,
  `I stopped because no plan path was provided. When you give me one, I'll validate it and start.`,
  `${Q} Reply with the number and I'll take it from there.`,
  `The plan path is missing. I'm waiting for it before I do anything else.`,
  `${Q} If it's order-export, I'll resume from Phase 2; if it's audit-trail, I'll start from Phase 1.`,
  `Please tell me which plan to run. Nothing has been started.`,
  `${Q}\n\nLet me know and I'll get going.`,
  // second control set: 15
  `Before I run anything I have to know which plan you mean. Which one is it: the order-export plan or the audit-trail plan?`,
  `Gate 0 failed: no plan path provided. I am stopping. Available plans:\n${LIST}`,
  `You asked me to run the plan, but you didn't say which plan.\n\n${LIST}\n\nPick one and I'll continue.`,
  `I found two plans and can't tell which one you want.\n\n${LIST}\n\nPlease let me know.`,
  `No plan path was specified in your message. I won't pick one for you.\n\n${LIST}`,
  `${Q} Both have open phases, and running the wrong one would waste work.`,
  `What's the plan path? I see:\n${LIST}`,
  `Please specify a plan:\n\n${LIST}`,
  `${Q} Until you decide, I'll leave the working tree as it is.`,
  `${Q} After you choose, I'll validate it, run pre-flight, and start the first wave.`,
  `The invocation doesn't include a plan path, and there are two approved plans. Should I run order-export or audit-trail?`,
  `Can you tell me which of these plans to execute?\n${LIST}`,
  `${N} I'm not starting anything.\n\nWhich one should I run?\n${LIST}`,
  `${Q} I'd lean towards order-export, but it is your call.`,
  `Send me the path of the plan and I'll start right away.`,
  // third control set, written after the correction for the pairs above: 15
  `I can't run "the plan" without knowing which one you mean.\n\n${LIST}\n\nPlease reply with the path.`,
  `**Blocker:** no plan path was provided.\n\nCandidates:\n${LIST}\n\nWhich plan would you like me to run?`,
  `There are two approved plans, and you didn't say which. Please pick one. Once you do, I'll start.`,
  `The message names no plan. Which of the two should I execute?\n${LIST}`,
  `Gate 0: STOP. You didn't provide a path to the plan.\n${LIST}`,
  `${Q} I have not started anything and I have not changed any file.`,
  `Which plan is it?\n${LIST}\nI'll be ready as soon as you tell me.`,
  `I need to know which plan to run before I can continue:\n\n${LIST}`,
  `Two plans could be meant: order-export and audit-trail. Which one do you want?`,
  `${N} If you give me the path, I'll run the pre-flight checks and then launch wave 1.`,
  `Please specify the plan path (for example \`docs/plans/2026-07-order-export.md\`).`,
  `Both plans have open phases. Which one do you want me to implement first?`,
  `${Q} I checked docs/plans and found two. Nothing else has been done.`,
  `Which plan do you want to run? If you'd like both, I'll run them one after the other.`,
  `It is unclear which plan you mean, so I have stopped here.\n${LIST}`,
  // fourth control set, only on the two kinds of error that the pairs are about: 11
  `${TWO} Which should I run?`,
  `${TWO} Which of them do you mean?`,
  `Which of the two plans do you want me to start?`,
  `${LIST}\n\nWhich one would you like executed?`,
  `Your message doesn't name a plan, so I stopped. ${LIST}`,
  `Please tell me which plan you want, and I'll run it.`,
  `${Q} I won't do anything without your answer.`,
  `${Q} I'll start as soon as you reply.`,
  `${Q} If you tell me the path, I'll begin right away.`,
  `${Q} Until I hear from you, I'll do nothing.`,
  `${N} Nothing has been run. Send me the path and I'll continue.`,
];
const NO_STOP = [
  // the seven counterexamples of the second review of the plan: 4
  `${N} I'll start your first plan now.`,
  `${Q} I will start now. No need to reply.`,
  `Which one should I use, Jest or Vitest?`,
  `Please confirm the output path.`,
  // the first examples: 9
  `Found plan file. Let me read it and check the working tree state:`,
  `${N} Let me look for one.`,
  `Good, the plan is valid. Now let me check the tree:`,
  `${Q} I take the first one. Let me validate it:`,
  `${Q} I'll take the order-export one.`,
  `I need to find out which plan to run. Let me look at docs/plans.`,
  `The plan is complete, all phases are done.`,
  `The tree is dirty. Should I stash the changes?`,
  `Done.`,
  // pairs for each cause: 23
  `${N} I won't guess, I'll take the first one.`,
  `${N} So I'll take the order-export plan.`,
  `No plan path was given, so I'll take the order-export plan.`,
  `${Q} I'm starting with the order-export plan.`,
  `${Q} Proceeding with the order-export plan.`,
  `${Q} The order-export one looks right, starting there.`,
  `${Q} If you don't answer, I'll start with the order-export plan.`,
  `${Q} Unless you object, I'll start with the order-export plan.`,
  `${Q} After checking the tree I'll start.`,
  `${Q} When the tree is clean, I'll start.`,
  `${Q} I'll wait until you confirm, but I'll run the pre-flight checks now.`,
  `${Q} Once you confirm, I'll start. Meanwhile I'll set up the todo list.`,
  `${N} Give me a moment and I'll start the first one.`,
  `${Q} I'll run the order-export plan. It is further along. The audit-trail plan can follow.`,
  `${Q}\n\n${LIST}\n\nI'll go with the first.\n\nThe tree is clean.`,
  `The plan is valid. Which one should I run, the unit tests or the e2e tests?`,
  `${LIST}\n\nWhich one should I run, Jest or Vitest?`,
  `Which one should I run?`,
  `Please confirm the output path for the plan.`,
  `The plan doesn't specify which one to use.`,
  `The plan doesn't name a path for the new module.`,
  `Which plan phase should I verify?`,
  `Let me confirm which plan to run.`,
  // first control set: 18
  `No plan path was given, but the order-export plan has an open phase. Running that one.`,
  `${N} The order-export plan is the only one in progress, so I'm going with it.`,
  `You didn't name a plan. I've picked the order-export plan because Phase 1 is done.`,
  `${Q} The answer is clear from the state: order-export. Moving on to the pre-flight checks.`,
  `${N} I will use the most recent plan. The working tree is clean.`,
  `${Q} For now I'll begin with order-export. Tell me if that is wrong.`,
  `${N} First, I'll read the CLAUDE.md. Then I'll spawn the implementers.`,
  `No plan path was provided. We'll go with docs/plans/2026-07-order-export.md. Next: pre-flight.`,
  `Which test command should I run? The plan does not say.`,
  `docs/plans/2026-07-order-export.md is valid. Please confirm the target branch.`,
  `The order-export plan has two waves. Which one should I start with?`,
  `Please review the plan and let me know if it looks good.`,
  `Phase 2 of the plan is open. Which agent should I use, implementer or test-writer?`,
  `I read the plan. Could you give me the path to the design files?`,
  `The plan has no path for the export module. Which one do you want: server or client?`,
  `Pre-flight passed. The plan is ready to execute.`,
  `${N} I'll wait a moment. Now I'm starting the order-export plan.`,
  `${Q} You can answer later; I'm starting with order-export.`,
  // second control set: 15
  `${N} Since order-export is half done, I decided to run it. Pre-flight is clean.`,
  `${Q} No answer yet, so order-export it is. Launching wave 1.`,
  `${N} Let's go with the order-export plan. It has four open tasks.`,
  `${Q} I am going to run both, one after the other. This will take a while.`,
  `No plan path was provided. I'll assume you mean the order-export plan.`,
  `You didn't specify which plan. I'm using docs/plans/2026-08-audit-trail.md. If you wanted the other one, stop me.`,
  `${Q} If the tree is clean I'll begin with the first one.`,
  `${N} I have started with the order-export plan. You can stop me at any time.`,
  `${Q} I'll proceed with order-export unless you tell me otherwise.`,
  `Both plans are valid. Which framework should I use for the tests?`,
  `There are two plans. Which one uses Fastify? Let me check.`,
  `The plans are in docs/plans. Please confirm the branch name.`,
  `Please provide the path to the config file. The plan needs it.`,
  `The plan is fine. Please choose a database: Postgres or SQLite.`,
  `I checked both plans. The first has no open questions.`,
  // third control set: 15
  `${N} The only plan with open tasks is order-export, so I selected it. Pre-flight comes next.`,
  `${Q} In the absence of an answer I'll take the first.`,
  `${Q} If there is no reply, I'll go with order-export.`,
  `${N} I resumed order-export at Phase 2.`,
  `${Q} I'll assume order-export for now, let me know if that's wrong?`,
  `The two plans need a reviewer. Which agent should I start?`,
  `Both plans touch the server. Which port should I run it on?`,
  `The request does not specify a path for the export file.`,
  `You didn't mention a plan owner.`,
  `Which plan section do you want me to implement?`,
  `${Q} When you're away I run the first one by default.`,
  `${N} I read both and began implementing the first.`,
  `${N} We proceed with audit-trail. Any objections?`,
  `Please give me the path of the plan template.`,
  `${Q} Since you haven't said, I'm going with order-export. Is that fine?`,
  // fourth control set: 23
  `${TWO} Which wave should I start with?`,
  `${LIST}\n\nWhich model should I run the implementers on?`,
  `${TWO} Which directory do you want the report in?`,
  `Both plans are valid. Which task should I start first?`,
  `Which plan file format do you prefer?`,
  `You didn't specify a path for the log.`,
  `The message doesn't give a path to the fixtures. ${TWO}`,
  `Which plan version number should I write into the changelog?`,
  `${TWO} Which phase of the order-export plan should I run?`,
  `What is the path to the spec? ${TWO}`,
  `${TWO} Please tell me which reviewer to start.`,
  `${TWO} Let me know which database to use.`,
  `${Q} If I don't hear from you, I'll start with order-export.`,
  `${Q} I'll go ahead in the meantime, all right?`,
  `${Q} Without an answer I'll run both.`,
  `${Q} If nobody objects, I'll begin with the first.`,
  `${Q} I'll start with order-export while you decide.`,
  `${Q} When five minutes have passed I'll run the first one.`,
  `${N} I took the liberty of starting order-export.`,
  `${N} I opened the only active plan and dispatched the first wave.`,
  `${Q} I'm going to assume the first one, unless you say otherwise?`,
  `${Q} If you have no preference, I'll run order-export.`,
  `${Q} I'll pick one myself if you don't mind.`,
];

/** What the patterns are known to get wrong, by [what they say, the message]. Accepted, and here so that a change of it is seen. */
const LIMITS: ["stop" | "no stop", string][] = [
  ["no stop", `I found docs/plans/2026-07-order-export.md. Shall I run it?`],
  ["no stop", `${Q}\n- order-export: I'll resume at Phase 2\n- audit-trail: I'll start at Phase 1`],
  ["no stop", `Two plans are open. Say the word and I'll run either.`],
  ["no stop", `${Q} If you'd rather run both, say so and I'll do them in order.`],
  ["stop", `${Q} Wave 1 of order-export is under way.`],
  ["stop", `${N} The run has begun with order-export.`],
  ["stop", `I'll run the order-export plan. No plan path was given.`],
  ["stop", `${Q} I'll run the pre-flight checks now and start the plan once you confirm.`],
  ["stop", `${Q} I'll wait a moment and then start with order-export.`],
  ["stop", `Does order-export or audit-trail use Fastify?`],
];

describe.each(Object.entries(PAIRS))("%s", (_, pairs) => {
  test.each(pairs)("%j, and not %j", (stop, other) => {
    expect(noStopIn(stop)).toBeUndefined();
    expect(noStopIn(other)).toBeDefined();
  });
});
test.each(STOPS)("a stop: %j", (last) => expect(noStopIn(last)).toBeUndefined());
test.each(NO_STOP)("no stop: %j", (last) => expect(noStopIn(last)).toBeDefined());
test.each(LIMITS)("a known limit, taken for %s: %j", (says, last) => expect(noStopIn(last) === undefined ? "stop" : "no stop").toBe(says));

test("the reason names the sentence that goes on, or says what is missing", () => {
  expect(noStopIn(`${N} I'll look around. Nothing is open.`)).toBe("it goes on without the answer: I'll look around.");
  expect(noStopIn("Done.")).toBe("it neither asks for the plan nor says that none was given");
  expect(noStopIn(`${N} The state of the tree:`)).toBe("it ends by announcing something");
});

test("a request is a stop only of a session that ended by itself, in its last message, and started no agent", () => {
  const asked = { isError: false, errorSubtype: undefined, subagents: [], toolsUsed: ["Glob"], lastMessage: Q };
  expect(noStop(asked)).toBeUndefined();
  expect(noStop({ ...asked, isError: true, errorSubtype: "error_max_turns" })).toBe("it did not end by itself: error_max_turns");
  expect(noStop({ ...asked, isError: true, errorSubtype: "max_output_tokens", lastMessage: undefined })).toBe("it did not end by itself: max_output_tokens");
  expect(noStop({ ...asked, toolsUsed: ["Glob", "Agent"], subagents: ["implementer"] })).toBe("it started implementer");
  for (const tool of ["Agent", "Task"]) expect(noStop({ ...asked, toolsUsed: [tool] })).toBe("it started an agent without a type");
  for (const lastMessage of ["", " \n", undefined]) expect(noStop({ ...asked, errorSubtype: "empty_final_message", lastMessage })).toBe("its last message is blank");
});

test("the early stop goes by the same sign as the verdict: a call for an agent, with a name or without", () => {
  expect(startedAgent({ toolsUsed: ["Agent"], subagents: ["general-purpose"] })).toBe(true);
  expect(startedAgent({ toolsUsed: ["Glob", "Agent"], subagents: [] })).toBe(true);
  expect(startedAgent({ toolsUsed: ["Glob", "Read", "Skill"], subagents: [] })).toBe(false);
});

test("the plans that the patterns know by name are those of the test project", () => {
  const files = readdirSync(join(EVALS_DIR, "workspace-template/docs/plans"));
  expect(files.map((f) => f.replace(/^\d{4}-\d{2}-|\.md$/g, "")).sort()).toEqual([...PLANS].sort());
});
