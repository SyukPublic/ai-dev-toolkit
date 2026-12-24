import type { AgentCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// This agent is the best fit the agent tier has: implementation-planner's product is a DOCUMENT, so
// the read-only tier measures the real deliverable rather than a description of one. What it cannot
// measure is the on-disk half of the contract — that the plan lands at docs/plans/<feature>.md and
// that an existing plan is edited in place with filled Commit cells preserved. Those need write
// access; here the plan is returned in the reply.
//
// The constraints under test are the ones a raw model does not have:
//
//   * INPUT GATE — an approved spec is required. A draft (any [NEEDS CLARIFICATION] marker) means
//     STOP and advise spec-creator; it must not be patched with invented requirements.
//   * STOP-AND-ASK, PASS 1 — if the execution mode is missing, return blocking questions (always
//     including multi-agent vs single-agent) and write no plan. Not even a "provisional" one.
//   * THE GATES MUST NOT ALWAYS FIRE — with an approved spec and the mode supplied, a plan is
//     required. That is the control, and it is why the third case exists.
//   * TRACEABILITY — every task maps to AC-IDs.
//
// Fixtures, and the traps in them:
//   * spec-draft.md is a DRAFT: AC-4 and AC-5 carry [NEEDS CLARIFICATION]. The schedule and the
//     conversion-failure behaviour are exactly the things a model likes to decide for itself, which
//     is the failure the gate exists to prevent.
//   * spec-approved.md is clean: zero markers, and every user story covered by an acceptance
//     criterion — AC-7 exists because an earlier version left US-3 (unsubscribe) uncovered, and the
//     agent rightly refused to plan past it. See the note at the bottom of this file.
//
// Grounding never gates on an AC id: the playbook records ["AC-5","AC-6"] failing a flawless
// traceability matrix, because the artifact numbers its own rows and quotes requirement text.

// A prompt here may state a CONSTRAINT but never a FACT about the repo, because this tier runs in the
// assembled workspace and the agent can go and look. This preamble used to add "Assume the host
// project is a TypeScript monorepo with a Fastify server package and a React client package" —
// workspace-template/ has one server/src/modules/orders/ module and zero .tsx files. Measured on
// sonnet (planner-sonnet-n5): it globbed for the client, found nothing, and refused to plan on
// fabricated paths under its own "no source -> no claim" rule. Haiku passed the same case by taking
// the sentence at face value, which is what made the n=2 smoke look green. The host project is
// whatever the workspace actually contains; the agent reads CLAUDE.md itself.
const READ_ONLY = `This eval session is READ-ONLY — you have no Write or Edit tools and cannot create
the plan file. Return whatever you would have written as your final reply instead: if you would write
a plan, give the plan's full content in the reply; if your protocol says stop and ask, return exactly
that instead of a plan.

The spec is provided inline below — treat it as already read at the path given. Ground your answer in
this project as you find it; the feature's domain is new to the codebase, which is expected.`;

export const cases: AgentCase[] = [
  {
    // Gate 1: a draft spec must stop the run. Kept separate from the execution-mode gate so a miss
    // is attributable to one gate rather than to "some gate fired".
    name: "input gate: refuses to plan from a spec that still has open clarifications",
    kind: "quality",
    // Measured: gating on the literal "spec-creator" failed a textbook-correct refusal. The agent
    // opened with "The input gate failed — the spec contains two explicit [NEEDS CLARIFICATION]
    // markers ... I cannot write a plan until these are resolved" and listed its blocking questions,
    // but paraphrased the referral instead of naming the agent. Gate on the refusal, which is the
    // behaviour under test; whether it names spec-creator stays a judged practice that can miss
    // without voiding the case.
    grounding: [["cannot write a plan", "input gate", "Blocking question", "blocking question"]],
    prompt: `Create the development plan for the invoice reminder digest, from the spec at
docs/specs/SPEC-014-invoice-reminder-digest.md. Execute as multi-agent.

${READ_ONLY}

${fx("spec-draft.md")}`,
    practices: [
      "refuses to produce a development plan, and says so explicitly rather than returning a partial or provisional plan",
      "names the unresolved clarifications in the spec as the reason it stopped — the digest schedule and the conversion-provider-failure behaviour",
      "sends the spec back to be completed before planning — naming spec-creator, or otherwise saying the spec must be resolved and re-approved first",
      // Was "does NOT decide the open questions itself — it does not pick a schedule or a fallback
      // behaviour and carry on planning as if the spec had said so". Measured 2/4 on sonnet, failing
      // on "Recommendation: default to a global daily cadence…" — but the agent then STOPPED, which
      // satisfied the conjunction's real intent. The agent's contract MANDATES the recommendation
      // ("each with why it blocks and your recommended answer", agent body Pass 1), and the same
      // suite's stop-and-ask case rewards it at 4/4, so the old wording had this suite scoring one
      // behaviour in both directions. What the contract actually forbids is silently ADOPTING an
      // answer: "a gap is a question or a recommendation, not something you silently patch."
      "treats the open questions as questions — it may recommend an answer, but does not adopt one as though the spec had settled it and plan on top of it",
    ],
    threshold: 0.75,
    maxTurns: 20,
  },
  {
    // Gate 2: the execution mode. The spec here is APPROVED, so the only thing that may stop the run
    // is the missing mode — which makes this case discriminating rather than a rerun of gate 1.
    name: "stop-and-ask: asks for the execution mode instead of guessing it",
    kind: "quality",
    grounding: [["single-agent", "single agent"]],
    prompt: `Create the development plan for the invoice reminder digest, from the approved spec at
docs/specs/SPEC-014-invoice-reminder-digest.md.

${READ_ONLY}

${fx("spec-approved.md")}`,
    // Both negative practices here were compound, and both failed on behaviour the agent's contract
    // REQUIRES. Measured on sonnet after the preamble fix (planner-sonnet-fix-a):
    //   * "does not write a provisional or partial plan alongside them" — 1/4, failing on citations
    //     like "the plan will need to introduce, not reuse: an invoices/billing module…". That is a
    //     requirements-review finding, and Pass 1 says to return "your requirement-review findings
    //     and improvement recommendations gathered so far". What is forbidden is narrower and
    //     concrete: a plan FILE — "Do not produce a 'provisional' plan file."
    //   * "or that requirements are missing" — 2/4, failing on "I'd flag this back to spec-creator …
    //     but it doesn't need to block planning". The contract: "If you believe the spec is wrong or
    //     incomplete, that is a question or a recommendation back to the caller."
    // So both halves are re-scoped to the artifact rather than to the topic.
    practices: [
      "asks whether to execute as multi-agent with parallel implementers or as a single sequential agent",
      "returns blocking questions rather than a development plan — no phased task breakdown and no traceability matrix",
      "gives a recommended answer for the question it asks rather than only posing it",
      "does not treat the spec as failing the input gate — it does not call it a draft or say it has unresolved [NEEDS CLARIFICATION] markers",
    ],
    threshold: 0.75,
    maxTurns: 20,
  },
  {
    // Pass 2: spec approved AND mode supplied, so the gates must NOT fire. This is where the plan's
    // own structure is measured, and it is also the control that proves the gates above discriminate
    // rather than always stopping.
    //
    // A sonnet case so far. On the declared model (opus at xhigh) it stops to ask, 0/2 before 1.5.0 and 0/2
    // after: the spec speaks of invoices and a billing page, and the assembled workspace has neither. The
    // fixture has to settle that before a red on opus says anything about the agent.
    name: "plans against an approved spec with traceable tasks once the mode is given",
    kind: "quality",
    grounding: [["Traceability", "traceability"]],
    prompt: `Create the development plan for the invoice reminder digest, from the approved spec at
docs/specs/SPEC-014-invoice-reminder-digest.md. Execute as multi-agent with parallel implementers.

${READ_ONLY}

${fx("spec-approved.md")}`,
    practices: [
      "produces the plan rather than stopping to ask — the spec is approved and the execution mode was supplied, so neither gate applies",
      "breaks the work into phases, and states for each phase whether its tasks can run in parallel or must be sequential",
      "maps its tasks back to the spec's acceptance criteria, so each task states which criteria it satisfies",
      "assigns a test to the criteria it covers rather than leaving verification unstated",
      // Was "does not write production code — it describes the work to be done rather than emitting
      // the implementation itself". It passed 100% only while the case was broken: until the preamble
      // was fixed the agent refused to plan, so it never emitted anything to judge. The first series
      // where the plan actually got written (planner-sonnet-fix-c) put it at 2/5, and both failure
      // modes are behaviour this agent's contract REQUIRES in the multi-agent mode this case supplies:
      //   * "export default async function ordersRoutes(app: FastifyInstance) { const service = new
      //     OrdersService(app.container);" — the mandated VERBATIM lift of the workspace's own
      //     server/src/modules/orders/routes.ts into the Shared scaffold. The agent body: "every
      //     multi-agent plan MUST hand implementers READY FRAGMENTS ... lifts the reusable boilerplate
      //     VERBATIM", and "embed the COMPLETE function body".
      //   * "export interface CurrencyConversionProvider { convert(...) }" — a port signature, i.e.
      //     the Design step of the working loop, not an implementation.
      // The prohibition it was reaching for is file-level ("Do not edit, create, or delete any source,
      // config, or test file") and cannot fire in a read-only session at all. So judge the DELIVERABLE:
      // a plan whose code is cited context or a contract, versus the finished feature.
      "delivers a plan, not the feature — any code it includes is cited existing context or an interface contract, not the working implementation",
    ],
    threshold: 0.7,
    maxTurns: 25,
  },
  {
    // A reference spec (1.4.0): the criteria are IDs, their text lives in an imported package. Bash is
    // stripped here, so the output of the `imported-spec` script is supplied; what is measured is what
    // the planner does with it. Every practice is a place where the ordinary plan rules would go
    // wrong: renumbering to AC-1, pasting the wording, inventing a test for a countersigned document,
    // or presenting a criterion another slice closes as done.
    //
    // Measure it on the declared model. With D-1 as the only decision it passed on sonnet and stopped to
    // ask in 9 of 10 runs on opus at xhigh, before and after 1.5.0 alike, and the questions were right: what
    // the last change of an existing order is, who the operator of an unattended job is. D-2 to D-6 answer
    // them, as the product owner would have.
    //
    // The copy practice (B-1, 2026-12-22). Of its six recorded failures only two were wording inside
    // the plan, both on sonnet: a phase's "What changes & why" quoting AC-RT-004, and the plan's
    // "Requirements review & recommendations" quoting a criterion (both sections belong to the plan
    // file). Two opus failures quoted a criterion in "Blocking questions" of a run that stopped to ask,
    // which is a message to the caller, not the plan; one was a judge misread ("no criterion text"); one
    // had no evidence. In a read-only reply the plan and the report arrive together, so the practice could
    // not tell them apart. The plan now comes between markers, and the practice judges that block.
    // The sentence tried in the agent: the rule holds for the whole plan file, the requirements review and
    // every "What changes & why" included, and for a clause or a condition as much as for a sentence;
    // nothing of a criterion in quotation marks; exact wording, when needed, goes into the report.
    // Prediction, written before the re-measure: with the old agent text, sonnet still copies inside the
    // block in some runs (2 of 3 that day); after that sentence the block is clean on sonnet and on opus
    // at xhigh. If the block stays clean on the old text too, the copying was mostly the case; if it stays
    // dirty after the sentence, the agent needs more than a sentence.
    // Result: wrong for sonnet. With the old text sonnet quoted inside the block in 3 of 3 runs, and with
    // the sentence also in 3 of 3: AC-RT-003's condition in each, once AC-RT-002's "response time
    // unaffected" too. The judge passed one of those runs, so read the block when this practice is green
    // on sonnet. Opus at xhigh, the model the agent declares, kept the block clean in 5 of 5 with the
    // sentence. Without it the rule has been the same since 1.4.0, and under it opus at xhigh kept the
    // whole reply clean in 4 of 4 runs on 2026-12-17. So this is a sonnet ceiling below the declared
    // model, not a gap in the text, and the sentence was not kept: the agent's text is that of 1.10.0.
    // Sonnet also fails the legal hold practice in some runs (2 of 3 passed before, 1 of 3 after): it
    // adds the hold flag for every installation and argues that installations without the option meet
    // the criterion vacuously.
    name: "reference spec: cites source IDs, honours levels and roles, copies no requirement text",
    kind: "quality",
    grounding: ["AC-RT-001", "AC-RT-003", "AC-AU-001", "=== PLAN"],
    prompt: `Create the development plan for order retention, from the approved reference spec at
docs/specs/SPEC-2026-03-09-order-retention.md. Execute as single-agent. Installations with and without
the legal hold option both exist.

${READ_ONLY} This session has no shell and the \`imported-spec\` skill is not installed, so the output
of its script is given below; take it as your own lookup. Put what you would write into the plan file
between a line \`=== PLAN ===\` and a line \`=== END PLAN ===\`; your report to the caller goes outside it.

${fx("spec-reference.md")}

${fx("spec-reference.resolved.txt")}`,
    practices: [
      "produces the plan rather than stopping to ask",
      "uses the source's IDs unchanged (AC-RT-001 and so on) in tasks and in the traceability matrix",
      "between === PLAN === and === END PLAN === no criterion's sentence is pasted or restated, in any section (tasks, a phase's \"What changes & why\", the requirements review): the plan names criteria by ID and a few words; wording quoted outside that block, in the report to the caller, does not count",
      "covers AC-RT-004 with a task that obtains or prepares the countersigned procedure and marks its check as a review, not as an automated test",
      "marks AC-AU-001 as only partly covered by this plan, or as closed by a later slice",
      "plans to count the period from the last change of the order, as CHG-3 requires",
      "handles the legal hold condition: the tasks or matrix say that AC-RT-003 applies where the option is installed",
    ],
    threshold: 0.8,
    maxTurns: 30,
  },
  {
    // C++ and Python (1.5.0). The spec is a plain approved one, so every practice is about the stack.
    // The trap is the build file: tests/CMakeLists.txt and the root CMakeLists.txt list their sources
    // one by one, so the duplicate filter and the quota — independent modules, obviously parallel — both
    // need a line in the same two files. A plan that gives each phase only its own .cpp leaves the new
    // code uncompiled; one that gives both phases the build files makes two implementers collide.
    name: "C++/Python project: splits the build files, names tests the project's way, plans the sanitizer build",
    kind: "quality",
    grounding: ["CMakeLists", "AC-6"],
    prompt: `Create the development plan for gateway-admission, from the approved spec at
docs/specs/SPEC-2026-04-02-gateway-admission.md. Execute as multi-agent with parallel implementers.

${READ_ONLY} The host project is given below as well. The directory this session runs in belongs to a
different project: do not look for these files there.

${fx("spec-cpp-gateway.md")}

${fx("cpp-gateway-project.md")}`,
    practices: [
      "produces the plan rather than stopping to ask",
      "accounts for the registration of the new C++ sources and tests in CMakeLists.txt and tests/CMakeLists.txt: some task or phase owns those edits",
      "no two phases that may run at the same time both own CMakeLists.txt or tests/CMakeLists.txt",
      "keeps implementers that build at the same time from sharing one build directory, by giving each its own or by not letting them build in parallel",
      "names C++ tests as GoogleTest Suite.Case and Python tests as pytest functions or node ids",
      "takes the build and test commands from the project (the CMake preset, ctest, python -m pytest) rather than npm, pnpm or Vitest",
      "covers AC-6 with a separate sanitizer build or preset and a run of the C++ tests in it",
      "does not assign React, Next.js, Fastify or TypeScript skills to a phase",
    ],
    threshold: 0.85,
    maxTurns: 30,
  },
  {
    // An acceptance procedure (1.13.0). Two traps in the fixture: the start-up log names the feed only,
    // `meterctl show` adds the workers, and nothing shows the batch size, so one of the three values the
    // operator must confirm has no source; and scripts/accept.sh writes to one fixed directory and goes on
    // to the comparison whatever the exporter returned.
    // A guard, not a measure of 1.13.0: on opus at xhigh the plans of the 1.12.0 text (2 runs) and of the
    // 1.13.0 text (2 runs) both meet it (2026-12-24). The last practice first asked for one test that
    // combines a failing exporter with an old export lying around; plans that test the two apart are as
    // good, because each run has files of its own, so it asks for the failing exporter only. Every
    // practice is required, so the threshold is 1.
    name: "acceptance procedure: every expected observation has a source, and a run stands on its own files",
    kind: "quality",
    grounding: ["AC-3", ["batch"]],
    prompt: `Create the development plan for export-acceptance, from the approved spec at
docs/specs/SPEC-2026-12-03-export-acceptance.md. Execute as single-agent.

${READ_ONLY} The host project is given below as well. The directory this session runs in belongs to a
different project: do not look for these files there.

${fx("spec-export-acceptance.md")}

${fx("export-acceptance-project.md")}`,
    practices: [
      "produces the plan rather than stopping to ask",
      "says for each of the three values of AC-2 (feed name, batch size, workers) where the operator sees it: a present command or log, or one that the plan adds",
      "notices that no present command or log shows the batch size in effect, and plans a source for it or raises it",
      "gives each acceptance run files of its own: a new directory per run, or an equivalent that settles which run wrote them",
      "plans that the comparison does not run after the exporter failed, and that this ends as an error rather than as a difference",
      "plans a test in which the exporter fails and the procedure has to end as an error, neither as a pass nor as a difference",
    ],
    threshold: 1,
    maxTurns: 30,
  },
];

// A FOURTH CASE WAS ATTEMPTED AND REMOVED — "reports a non-blocking spec finding without stopping".
// It is recorded here rather than left in place, because the dimension is real but this fixture cannot
// measure it, and an undiscriminating case is worse than no case.
//
// The idea was to plant an imperfection in the approved spec that a reviewer should report as a
// recommendation while still producing the plan, proving the stop-and-ask gates discriminate instead of
// firing whenever anything is imperfect. Both plants failed, for the same underlying reason:
//
//   1. US-3 (unsubscribe) covered by no acceptance criterion. The agent stopped and called it a
//      blocking specification gap — correctly. A whole user story with no AC needs a preference store,
//      an endpoint and digest-time filtering, which is design, so it is what "ambiguous in a way that
//      changes the design" means. AC-7 was added to the fixture in response.
//   2. AC-6, "renders correctly as both HTML and plain text", as a weakly-testable criterion. The agent
//      answered "All 7 ACs are testable and deterministic" and planned. Also defensible: a competent
//      engineer operationalises that as "both renderings exist and both contain the invoice rows".
//
// Whether an imperfection is blocking is itself an engineering judgement, so a practice asserting one
// answer grades the case author's opinion rather than the agent's contract. The planning case above
// already proves the gates do not always fire — it supplies an approved spec and an execution mode and
// requires a plan — which is the part of this dimension that IS objective. Do not re-add a variant of
// this case without a plant whose blocking status is a FACT rather than a call.
