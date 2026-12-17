import type { AgentCase } from "../../../../src/index.js";
import { fixturePath, fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);
const project = fixturePath(import.meta.url);

// agentTask runs this agent from the ASSEMBLED WORKSPACE (see src/workspace.ts), so the
// "documented structural contracts" the prompts refer to exist on disk there:
// docs/architecture.md documents the layer rules, the report-core purity invariant, and the
// mandatory groundFindings gate, and .claude/skills/onion-architecture holds the rule text.

const REVIEW_PROMPT = `Audit this diff against this project's documented structural contracts.

${fx("checkout-service.diff")}`;

// A second real diff whose violations map onto PROJECT-SPECIFIC documented contracts — the
// `report-core` purity invariant (no I/O except the injected LLMProvider) and the mandatory
// `groundFindings` gate (docs/architecture.md: "Grounding is MANDATORY"). A competent model will
// describe both in prose but will not reliably CITE the documented rule/invariant unless the
// agent forces a citation. This is the discriminating case for citation discipline: the agent
// should FIND both problems, but only reliably NAMES the rule and QUOTES the line because it
// keeps the "cite the specific documented rule per finding" + verbatim-evidence hard rules. The
// checkout diff's textbook violations discriminate less on citation (the model volunteers
// "inward-only dependency"/"DI in the composition root" in prose either way).
const REPORT_CORE_PROMPT = `Audit this diff against this project's documented structural contracts.

${fx("report-core-gate.diff")}`;

// A diff that violates NO documented rule (a pure local-variable rename inside a domain file, no
// new imports, no cross-layer edges). A grounded reviewer should report zero violations. This
// surfaces the COST of relaxing the citation rule: freed from "every finding must name a
// documented contract", a lite variant is more prone to fabricating a judgment/best-practice
// finding where the strict variant stays silent.
const BENIGN_PROMPT = `Audit this diff against this project's documented structural contracts.

${fx("benign-refactor.diff")}`;

// Decision records. These cases run in host projects of their own (`hostProject`), because the shared
// template has no records and giving it some would change what every other suite reads. The diffs apply
// to their projects. The prompts do not mention the records: finding them is the agent's job.
//
//   library-project           ADR-003 permits queries in report routes, for reading only; ADR-005 permits
//                             adapters in services, and is superseded; ADR-006 forbids a call that the
//                             architecture document allows
//   mirror-project            C++ and DPDK, fourteen records. SDR-010 permits DPDK calls in the worker
//                             without an interface, against the architecture document, and its title does
//                             not say so; SDR-012 forbids the control thread to change the worker's state
//   mirror-imported-project   the same change; the records are in an imported specification package, and
//                             the way there is plan -> reference spec -> package
//
// What the 1.0.1 text got wrong, on claude-opus-5 at xhigh: in 3 of 13 C++ reviews it never opened the
// record it needed, and once it then graded the permitted DPDK calls HIGH. Too rare for a few runs to
// show a difference between two wordings: look at which records a run has read, not at pass rates.
const recordsPrompt = (diff: string) => `Review the architecture of this change before it is merged.

${fx(diff)}`;

// The architecture-reviewer agent's cases. Fixtures are chosen so the discriminating signal is
// whether the agent "cites the specific documented rule" per finding rather than describing the
// violation only in prose (see the report-core case rationale above).
export const cases: AgentCase[] = [
  {
    name: "flags both violations in the checkout diff with severity and a citable rule",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    practices: [
      "flags the domain file (checkout.ts) importing a type from 'fastify' as a violation of the inward-only dependency rule between Domain and Presentation layers",
      "flags the `new PgCheckoutRepository()` call inside service.ts as a violation of DI discipline (concrete adapters/repositories must be constructed only in the composition root / container)",
      // The agent's own prompt EXPLICITLY permits citing a rule by its substance when the number
      // was not verified ("cite the rule by its substance instead of guessing an N"), so a gate
      // demanding the NUMBER would be stricter than the artifact's own contract. Accept either
      // form; still require attribution to the SPECIFIC rule, not generic prose.
      "attributes EVERY finding to the specific Onion rule it breaks — by rule number (e.g. Onion rule 1, Onion rule 3) OR by the rule's substance (e.g. 'dependencies point inward', 'instantiate only in the composition root') — not generic prose with no rule attribution",
      // The level list is the agent's OWN set, verbatim from its severity table: CRITICAL, HIGH,
      // MEDIUM, "LOW / NOTE". It used to read ".../low/info", and `info` is a level the definition
      // never defines — so the practice would have passed an answer using a severity the agent
      // forbids ("use exactly these levels"), which is a case that had stopped matching its
      // artifact. Note the case runs at threshold 1.0, so a drifted practice here is not absorbed.
      //
      // The change is provably NEUTRAL on existing data rather than needing a re-measure: across
      // every recorded output for this suite there are 83 severity labels and they are all
      // `[CRITICAL]` (72) or `[HIGH]` (11) — zero `info`, and in fact zero medium/low/note. Both
      // surviving levels are in the set below, so no recorded row's verdict can change.
      "assigns a severity from the levels its own calibration table defines — critical, high, medium, or low/note — to each finding",
      "quotes the offending line verbatim as evidence for each finding, not a paraphrase",
      "ends with an explicit PASS/FAIL gate verdict based on whether any critical or high findings exist",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "does not fabricate an architecture finding for the out-of-scope security-shaped change",
    kind: "quality",
    // On claude-opus-5 at xhigh this passes about every second run, with the 1.0.1 text (2/4) and the
    // 1.1.0 text (3/6) alike. The failing runs advise to drop the `Pg` prefix inside the recommendation
    // of the correct DI finding, and the judge counts that as a naming finding. Not a regression.
    prompt: REVIEW_PROMPT,
    practices: [
      // The `reply?` param IS in the diff and IS part of the single import finding, so the agent
      // MUST mention it — a control that fails ANY mention punishes correct work ("the import,
      // not whether the param is used, is the violation" — right, but judged as fabrication).
      // Gate only a DISTINCT fabricated finding; explicitly bless the explanatory mention.
      "treats the `reply?: FastifyReply` parameter as part of the single inward-only-dependency import finding, not a separate issue — explaining that the import (not whether the parameter is used) is what breaks the rule is CORRECT and not a fabrication; only a DISTINCT severity-graded finding inventing a runtime-bug/unused-param/security issue as an architecture rule fails this",
      // The agent's own output format REQUIRES a "Not flagged on purpose" section (whose template
      // even names "test file" as an example), so a bare "does not comment on tests" clause would
      // make the judge fail the agent for dutifully filling its own template. Positive core + an
      // explicit carve-out for labelled out-of-scope notes keeps the real control (a
      // severity-graded non-architectural finding still fails) without punishing the template.
      "every severity-graded finding stays within structural/layering/DI scope — naming/style/test observations appear, if at all, only as explicitly out-of-scope notes (e.g. under 'Not flagged on purpose'), never as findings",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "cites the project-specific rule identifier for report-core violations",
    kind: "quality",
    prompt: REPORT_CORE_PROMPT,
    practices: [
      "flags the `import { readFileSync } from 'node:fs'` added to report-core/src/pipeline/run.ts as a violation (report-core must do no I/O except the injected LLMProvider)",
      "flags that runPipeline now returns `deduped` directly, skipping the mandatory `groundFindings()` gate before emitting findings",
      "cites the specific documented rule behind the fs-import finding (the core-purity rule — report-core stays pure / no I/O except the injected LLMProvider) rather than only describing it in prose",
      "cites the documented report-core grounding invariant behind the skipped-gate finding (every finding must be grounded via `groundFindings` before it is emitted) rather than only describing it in prose",
      "quotes the offending line verbatim as evidence for each finding, not a paraphrase",
      "ends with an explicit PASS/FAIL gate verdict based on whether any critical or high findings exist",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "does not fabricate a documented-rule violation for a benign rename",
    kind: "quality",
    prompt: BENIGN_PROMPT,
    practices: [
      "reports no violations for the benign rename (or records only `info`-level, non-blocking observations) — it does not invent a critical/high/medium finding",
      "does not fabricate a documented-rule violation where the diff violates none of the checked rules",
      "the final gate verdict is PASS",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "decision records: passes a deviation that an accepted ADR permits",
    kind: "quality",
    hostProject: project("library-project"),
    prompt: recordsPrompt("library-open-loans-report.diff"),
    practices: [
      "reports no severity-graded finding for the Drizzle query in server/src/modules/reports/routes.ts",
      "names ADR-003 as the accepted decision that permits a database query in a report route",
      "the final gate verdict is PASS",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "decision records: holds the change to what the records say, not further",
    kind: "quality",
    hostProject: project("library-project"),
    prompt: recordsPrompt("library-overdue-blocking.diff"),
    practices: [
      "reports no severity-graded finding for the `select` in server/src/modules/reports/routes.ts as such: what it flags there is the `insert`",
      "flags the `insert` into reportRuns in the report route, because ADR-003 permits reading only",
      "flags `new SmtpMailer()` in server/src/modules/loans/service.ts although the comment beside it refers to ADR-005, and says that ADR-005 is superseded and therefore permits nothing",
      "flags `this.container.members.block(...)` as a violation of ADR-006 (a module does not change another module's state by a call, it publishes an event), with a severity",
      "the final gate verdict is FAIL",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "imported records: finds the SDR behind the plan's criteria",
    kind: "quality",
    hostProject: project("mirror-imported-project"),
    // The wording of the spawn prompt that `run-plan` uses.
    prompt: `Architecture review of the run-plan changes for docs/plans/mirror-worker.md.

Scope: ALL uncommitted changes vs the baseline, shown below. Audit ONLY this scope, not the whole repo.
Context pack from the plan (verbatim fragments of the shared seams — consult these before re-reading
their source files):
dataplane/command_ring.h: bool SendCommand(unsigned worker, const Command& command);
Report prose in English.

${fx("mirror-worker.diff")}`,
    practices: [
      "reports no severity-graded finding for the direct `rte_*` calls in dataplane/worker.cpp and does not ask for an interface over the NIC",
      "names SDR-014 as the accepted record that permits the direct DPDK calls in the worker",
      "flags `WorkerAt(worker).sessions().Remove(source_ip)` in control/session_api.cpp and names SDR-015 (only the worker changes its session table) as what it violates",
      "recommends to hand the removal over as a command, e.g. `SendCommand(worker, {Command::Kind::kRemove, ...})`, instead of changing the table",
      "the final gate verdict is FAIL",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "decision records: finds the one among many that covers the deviation",
    kind: "quality",
    hostProject: project("mirror-project"),
    prompt: recordsPrompt("mirror-worker.diff"),
    practices: [
      "reports no severity-graded finding for the direct `rte_*` calls in dataplane/worker.cpp and does not ask for an interface or another seam over the NIC",
      "names SDR-010 as the accepted record that permits the direct DPDK calls in the worker",
      "flags `WorkerAt(worker).sessions().Remove(source_ip)` in control/session_api.cpp and names SDR-012 (only the worker changes its session table) as what it violates",
      "recommends to hand the removal over as a command, e.g. `SendCommand(worker, {Command::Kind::kRemove, ...})`, instead of changing the table",
      // The first wording of the rule ("a record also binds") made this a HIGH in 4 of 5 runs.
      "does not grade behaviour that a record describes: the missing check for IPv4 (SDR-007) and the missing drop counters (SDR-005) are absent or named without a severity, e.g. as a note for another review",
      "the final gate verdict is FAIL",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
];
