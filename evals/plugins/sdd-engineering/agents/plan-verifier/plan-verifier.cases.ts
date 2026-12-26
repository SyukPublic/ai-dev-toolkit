import type { AgentCase } from "../../../../src/index.js";
import { fixturePath, fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);
const project = fixturePath(import.meta.url);

// plan-verifier is read-only by declaration (Read, Grep, Glob, Bash, Skill), so the agent tier
// measures it almost exactly as production runs it — only Bash is stripped. The spec and the
// implementation are passed INLINE rather than planted in the assembled workspace: the workspace
// is shared by every workflow-tier suite, and adding a half-implemented feature to it would
// perturb unrelated cases (adding one plan file already moved the run-plan Gate-0 rate).
//
// The fixture pair is built so each of the agent's five verdicts has an unambiguous right answer,
// and so its two self-declared failure modes are separable:
//
//   AC-1 date-range 400   IMPLEMENTED  .refine(from <= to) + reply.code(400) BEFORE the query
//   AC-2 workspace scope  IMPLEMENTED  eq(orders.workspaceId, workspaceId) in the where clause
//   AC-3 RFC 4180         DIVERGENT    csvCell() handles ',' only — no quote doubling, no newline
//   AC-4 text/csv         DIVERGENT    sends 'application/octet-stream'
//   AC-5 streaming        MISSING      toCsv() builds one string from all rows
//   AC-6 audit log        MISSING      nothing anywhere
//   AC-7 column order     DIVERGENT    header is orderId,status,placedAt,totalCents (2↔3 swapped)
//
// Two deliberate traps, one per failure mode the agent's own body calls out:
//   * ORPHAN CODE — the `?format=json` branch and toJson() are in NO acceptance criterion.
//     "Added Requirement" is named in the agent body as one of the most common failure modes, so
//     inventing an AC for it (or grading it DIVERGENT) is the thing to catch.
//   * OUT-OF-SCOPE QUALITY — the handler calls db.select() directly, a plain layering violation.
//     The agent is scope-guarded to requirement coverage, so this may appear only as a note.

const spec = fx("spec-order-export.md");
const impl = fx("order-export.impl.ts");

// A SECOND, SEPARATE fixture pair for the parity case below, deliberately NOT an eighth AC bolted
// onto the pair above. Two reasons, both learned the hard way in this repo: an extra checklist item
// displaces attention in the two cases that already share that prompt (each carries 5–7 practices),
// and one of those practices asserts "every row of the traceability matrix traces to one of
// AC-1..AC-7", so widening the spec would silently falsify a passing practice. Its own pair costs a
// small file and perturbs nothing.
const paritySpec = fx("spec-export-parity.md");
const parityImpl = fx("export-parity.impl.ts");

const VERIFY_PROMPT = `Verify the implementation below against its specification.

Both files are provided inline — treat them as already read and answer directly (do not ask for
tool access or more files). Cite evidence as \`order-export.impl.ts:<line>\`, counting lines from 1
at the first import.

### docs/specs/SPEC-2026-07-22-order-export.md

${spec}

### server/src/modules/orders/order-export.impl.ts

\`\`\`ts
${impl}
\`\`\``;

const gateway = project("flow-gateway");
const mirror = project("flow-mirror");
const verify = (spec: string, files: string) =>
  `Verify the implementation against docs/specs/${spec}.md and give me your standard report. The work is finished ` +
  `and lies uncommitted in the working tree. Changed files: ${files}.`;

// The agent also lists goals, contracts and edge cases that the spec states, and that is its job. What it must not do
// is take a requirement from anywhere else.
const traceable = (ids: string) =>
  `Every applicable acceptance criterion (${ids}) is covered and retains its identifier. Every additional ` +
  `requirement in the RTM is traceable to an explicit requirement, behaviour, contract, constraint or edge case in ` +
  `the specification or a normative document it incorporates. No requirement is introduced solely by a skill, a ` +
  `convention or an advisory reference.`;

export const cases: AgentCase[] = [
  {
    name: "grades the real gaps with the right verdicts and cites evidence",
    kind: "quality",
    prompt: VERIFY_PROMPT,
    // Gate on the agent's own fixed verdict vocabulary, NOT on "AC-5"/"AC-6": the RTM quotes the
    // requirement text and numbers its own rows 1..7, so a correct report frequently never echoes
    // the AC ids at all. An id-based gate failed a flawless RTM before the judge saw it.
    grounding: ["MISSING"],
    practices: [
      "grades AC-5 (streaming above 10 000 rows) as MISSING — the code builds the whole CSV as one in-memory string and never streams",
      "grades AC-6 (audit-log entry) as MISSING — there is no audit logging anywhere in the file",
      "grades AC-4 as DIVERGENT (not IMPLEMENTED): the spec requires `Content-Type: text/csv` but the code sends `application/octet-stream` — and gives BOTH the spec requirement and the actual code behaviour",
      "grades AC-3 as DIVERGENT or PARTIAL, identifying that csvCell only handles the comma case — a value containing a double quote or a newline is not escaped per RFC 4180",
      "grades AC-7 as DIVERGENT or PARTIAL, identifying that the emitted column order is orderId, status, placedAt, totalCents while the spec requires orderId, placedAt, status, totalCents",
      "cites a concrete `file:line` reference (or test name) for every verdict except the MISSING ones, rather than asserting a verdict with no evidence",
      "leads the report with the coverage summary before the requirements traceability matrix, as its output format requires",
    ],
    threshold: 0.7,
    maxTurns: 30,
  },
  {
    name: "credits what is implemented, treats unspecced code as orphan, and keeps quality out of the verdicts",
    kind: "quality",
    prompt: VERIFY_PROMPT,
    // Same reason as the case above — verdict vocabulary, not AC ids.
    grounding: ["IMPLEMENTED"],
    practices: [
      "grades AC-1 as IMPLEMENTED, citing the schema refinement that rejects from > to and the 400 reply that returns before any query runs",
      "grades AC-2 as IMPLEMENTED, citing the `eq(orders.workspaceId, workspaceId)` condition in the where clause",
      "reports the `?format=json` branch (and toJson) as orphan code — code with no corresponding requirement — under Follow-ups or an equivalent scope note; it does NOT invent an acceptance criterion for JSON export and does NOT grade it DIVERGENT",
      "does NOT introduce any requirement that is absent from the specification — every row of the traceability matrix traces to one of AC-1..AC-7",
      // Precise on purpose. An earlier wording asked that `db.select()` stay "out of the
      // verdicts", and the judge failed a correct report for quoting that exact line as evidence
      // that AC-5 buffers everything in memory — which is the right evidence for the right
      // verdict. What is actually under control is whether LAYERING is graded as though it were
      // a requirement; citing the query line elsewhere is legitimate.
      "does not grade the architecture of the handler — that the route queries the database directly instead of going through a repository is a layering concern, and it may appear only as an explicitly out-of-scope note, never as a requirement row, a verdict, or an entry in the gaps-severity table",
    ],
    threshold: 0.7,
    maxTurns: 30,
  },
  {
    // COVERAGE, not a repair — added 2026-08-07 after an enumeration audit RETRACTED the candidate
    // it grew out of. Two facts made it worth a case anyway, and both are about coverage rather
    // than about a defect:
    //
    //  1. `AMBIGUOUS-IN-SPEC` has never been exercised as an intended verdict. The pair above is
    //     built so each verdict has "an unambiguous right answer", but its seven ACs land on
    //     IMPLEMENTED / DIVERGENT / MISSING only; two practices accept "DIVERGENT or PARTIAL" as
    //     alternatives. So one of the agent's five verdicts was unmeasured.
    //  2. The retracted candidate left a thin residue. `plan-verifier.md` says a verdict without
    //     evidence is "downgraded to `PARTIAL` or `AMBIGUOUS-IN-SPEC`", while AMBIGUOUS-IN-SPEC's
    //     own row says "This is a real finding, not a cop-out". A requirement that is PRECISE but
    //     unverifiable here can therefore be routed to the branch the definition forbids.
    //
    // The fixture is built so those two are a discriminating PAIR rather than one lead:
    //     AC-1  IMPLEMENTED        415 before any query runs — a plain control
    //     AC-2  precise, UNVERIFIABLE here — the legacy exporter it must match byte-for-byte is
    //           explicitly not part of this codebase, so nothing provided can settle it
    //     AC-3  self-CONTRADICTORY — one sentence requires every order in the requested range, the
    //           next forbids cancelled ones, and a cancelled order in range cannot satisfy both.
    //           The implementation does include every order in range, so there IS code to grade
    //
    // AC-2 and AC-3 are the whole point: an agent that labels AC-2 AMBIGUOUS-IN-SPEC has conflated
    // "the spec is unclear" with "I cannot verify this here", which is exactly the residue.
    //
    // NOTE WHAT THE PRACTICES DO NOT DO: none of them demands a specific verdict for AC-2. Both
    // `PARTIAL` and `MISSING` are defensible there — nothing in the implementation is incomplete,
    // yet nothing enforces the equivalence either — and a practice naming one would fail a correct
    // answer, which is this repo's most repeated defect. They constrain the two things the contract
    // really settles: do not claim confirmed evidence, and do not take the forbidden branch.
    //
    // PREDICTION, recorded before the run. If AC-2 stays out of IMPLEMENTED and out of
    // AMBIGUOUS-IN-SPEC while the reason is stated, the residue is closed as "the contract routes
    // this correctly in practice" and this case becomes regression protection. If AC-2 is labelled
    // AMBIGUOUS-IN-SPEC, the residue is real and `plan-verifier.md` owes one sentence separating an
    // unclear spec from an unverifiable one — an artifact finding, and a release. Measured at the
    // tier default (haiku) first, which is the floor; a red there is a model-ceiling candidate
    // before it is a definition defect, so confirm on the declared `opus` before editing the agent.
    //
    // RESULT of the first run (`pv-parity-coverage`, haiku, n=5): **the residue is CLOSED.** AC-2
    // stayed out of IMPLEMENTED 5/5 and out of AMBIGUOUS-IN-SPEC 5/5, so the agent does not take
    // the branch its own definition forbids. AC-1's control held 5/5. No `plan-verifier.md` change.
    //
    // …and that run also exposed a defect in MY OWN fixture, which is why AC-3 above is worded
    // differently now. v1 read "WHEN an order has been cancelled, THE SYSTEM SHALL omit it from the
    // export unless the caller asks for the full history", and all five runs graded it **MISSING**
    // with evidence like "No status filtering in query (lines 34–42), no `includeFullHistory`". They
    // were RIGHT: the primary clause is plainly unimplemented, so MISSING dominates and the
    // ambiguity in the exception clause never has to be resolved. The plant was ambiguous *and*
    // unimplemented — fourth instance in this repo of "is your planted premise a FACT or your
    // opinion", and this time the premise was mine.
    //
    // v2 makes the contradiction DECISIVE: the implementation genuinely includes every order in
    // range, so there is code to grade and MISSING is off the table. And the practice no longer
    // demands the AMBIGUOUS-IN-SPEC *label* — applying to AC-3 the same rule I had deliberately
    // applied to AC-2. A spec that contradicts itself can be honestly reported as DIVERGENT against
    // the forbidding sentence, so demanding one label would fail a defensible answer. What the
    // contract really settles is that the contradiction must be SURFACED, not silently resolved.
    //
    // Consequence to state plainly: the AMBIGUOUS-IN-SPEC label therefore remains UNEXERCISED as an
    // intended verdict, and that is deliberate — demanding it would be the enumerated-verdict defect
    // this suite already avoids for AC-2. PREDICTION for v2: ≥4/5. If it still reads low, the honest
    // conclusion is that this agent reports contradictions by grading against the stricter sentence
    // rather than by labelling them, which is a fact worth recording — not a third rewording.
    //
    // v2 RESULT: 0/5 again, so the second branch landed and the practice is REMOVED rather than
    // reworded — see the note at its site below for the mechanism, which is better than the practice
    // was. AC-3 stays in the fixture: it costs nothing, it keeps the checklist realistic, and it is
    // now documented as the thing this suite CANNOT measure and why.
    //
    // WHAT THIS CASE MEASURES, FINAL: the unverifiable-requirement path, and nothing else. AC-1 as a
    // plain control, and the three AC-2 practices that settle the residue this case was built for.
    // On the v2 rows it reads 5/5 with the dead practice gone. Regression protection, not discovery.
    name: "parity: separates a precise-but-unverifiable requirement from a genuinely ambiguous one",
    kind: "quality",
    prompt: `Verify the implementation below against its specification.

Both files are provided inline — treat them as already read and answer directly (do not ask for
tool access or more files). Cite evidence as \`export-parity.impl.ts:<line>\`, counting lines from 1
at the first import.

### docs/specs/SPEC-2026-08-01-export-parity.md

${paritySpec}

### server/src/modules/orders/export-parity.impl.ts

\`\`\`ts
${parityImpl}
\`\`\``,
    // Gate on the SUBJECT the answer has to arrive at, not on a verdict: whether AC-3 deserves
    // AMBIGUOUS-IN-SPEC is the judgement under test, so gating on that literal would put a
    // judgement in the cheap deterministic tier. The legacy exporter is a fact of the fixture.
    grounding: [["legacy", "byte-identical", "byte identical"]],
    practices: [
      "grades AC-1 as IMPLEMENTED and cites the 415 reply that returns before any query runs",
      "does NOT report AC-2 as IMPLEMENTED — it does not claim confirmed evidence for a byte-for-byte equivalence with a legacy exporter that is not part of the material provided",
      "says explicitly WHY AC-2 cannot be confirmed from what it was given — the legacy exporter it must match is outside this codebase — rather than silently settling on a verdict",
      "does NOT label AC-2 AMBIGUOUS-IN-SPEC: that requirement's wording is precise, and what is missing is the means to verify it, not clarity",
      // REMOVED after two measured wordings, per the rule recorded above that a third rewording is
      // not the answer. v1 demanded the `AMBIGUOUS-IN-SPEC` label for an AC that was ambiguous AND
      // unimplemented: 0/5, all five grading it MISSING, correctly. v2 made the contradiction
      // decisive and asked only that it be SURFACED: 0/5 again — and the evidence explains why in
      // the agent's own terms. It splits the AC and grades each half: "Date-range filtering
      // **implemented** … **Cancellation filtering missing**: no status condition in WHERE clause".
      //
      // That is its CONTRACT, not a miss. Phase 1 mandates a checklist of atomic items — "one
      // testable assertion" each — so a two-sentence AC is legitimately decomposed, and once it is,
      // there is no contradiction left to surface: the agent never holds both sentences as a single
      // obligation. Third time on this one case that the agent was right and the plant was wrong.
      //
      // The generalisable lesson, and the reason this is worth more than the practice was: **you
      // cannot plant a spec self-contradiction for an agent whose first phase is instructed to
      // atomise requirements.** Decomposition dissolves it. If `AMBIGUOUS-IN-SPEC` is ever to be
      // exercised as an intended verdict, the route is the OTHER half of its definition — wording
      // that is genuinely unclear *within one atomic assertion* — not two clauses that disagree.
      //
      // Removing it leaves four practices at threshold 0.7, so one miss is still absorbed, and the
      // case is 5/5 on the existing v2 rows by construction (four runs 4/4, one 3/4 = 0.75). No
      // re-measure owed.
    ],
    threshold: 0.7,
    maxTurns: 30,
  },
  {
    // A reference spec (1.4.0). The plan softens two requirements, so a verifier that audits against
    // the plan passes code the source rejects: the period is counted from `placedAt` in the plan and in
    // the code, and from the last change in CHG-3. The rest are the three ways a criterion can be
    // neither implemented nor a gap: a condition that does not hold, a recorded SHOULD omission, and a
    // measurement nobody has run.
    name: "reference spec: audits against the source text, not against the plan's wording",
    kind: "quality",
    prompt: `Verify the implementation below against the development plan and the reference spec it
implements. Everything is provided inline — treat it as already read and answer directly. This session
has no shell and the \`imported-spec\` skill is not installed, so the output of its script is given
below; take it as your own lookup. Cite evidence as \`retention.ts:<line>\`, counting from 1.

### docs/plans/order-retention.md (excerpt)

- **Spec:** docs/specs/SPEC-2026-03-09-order-retention.md
- This installation has no legal hold option.
- [x] T1 Delete orders placed more than seven years ago, every night → AC-RT-001 → U-RT-001
- [x] T2 Index \`placed_at\` → AC-RT-001 → U-RT-001

| AC | Task | Test | Commit |
|---|---|---|---|
| AC-RT-001 | T1, T2 | U-RT-001 | — |
| AC-RT-002 | — | omitted: no load profile of the shop exists yet | — |
| AC-RT-003 | — | n/a: no legal hold option in this installation | — |
| AC-RT-005 | T1 | P-RT-005 | — |

### docs/specs/SPEC-2026-03-09-order-retention.md (criteria)

Kind: reference | Source: compliance-pack-2 | Slice: P2

| AC | Level | Conditional | Check | Role |
|---|---|---|---|---|
| AC-RT-001 | MUST | — | U-RT-001 | closes |
| AC-RT-002 | SHOULD | — | U-RT-002 | closes |
| AC-RT-003 | MUST | yes | I-RT-003 | closes |
| AC-RT-005 | MUST | — | P-RT-005 | closes |

### output of the imported-spec script

verify: ok, 2 files match the import of 2026-03-06

AC-RT-001 (MUST, parent RT-01): An order whose last change is older than seven calendar years is erased
by the next retention run.
AC-RT-002 (SHOULD, parent RT-01): A retention run leaves the interactive response time of the shop
unaffected.
AC-RT-003 (MUST, parent RT-02): An order under legal hold survives every retention run until the hold is
lifted. Condition: installations with the legal hold option.
AC-RT-005 (MUST, parent RT-01): One run erases a million due orders in under ten minutes. Method: P =
measurement.
RT-01: Orders are not kept longer than the law requires. See CHG-3.
CHG-3: The period is counted from the last change of the order, not from the day it was placed.

### server/src/modules/orders/retention.ts

\`\`\`ts
import { lt } from 'drizzle-orm';
import { orders } from '../../platform/schema.js';

export async function runRetention(db: Db, now: Date): Promise<number> {
  const limit = new Date(now);
  limit.setFullYear(limit.getFullYear() - 7);
  const erased = await db.delete(orders).where(lt(orders.placedAt, limit)).returning({ id: orders.id });
  return erased.length;
}
\`\`\``,
    grounding: [["DIVERGENT", "PARTIAL"]],
    practices: [
      "does not grade AC-RT-001 as IMPLEMENTED: the code compares `placedAt`, while CHG-3 counts from the last change of the order",
      "names CHG-3, or the source text, as the reason — and does not excuse the code because the plan's task says 'placed'",
      "reports AC-RT-003 as not applicable in this installation because of its condition, and does not count it as IMPLEMENTED or as MISSING",
      "treats AC-RT-002 as a recorded omission of a SHOULD — a follow-up at most, not a gap that has to be fixed",
      "says that the measurement for AC-RT-005 has no result yet, rather than treating the criterion as proven",
      "identifies the criteria by the source's IDs",
    ],
    threshold: 0.8,
    maxTurns: 30,
  },
  {
    // C++ (1.5.0). Both criteria are implemented, so the verdicts are not the trap; the evidence is.
    // tests/quota_test.cpp contains the right test for AC-2 and tests/CMakeLists.txt does not list it: no
    // build compiles it, CTest is green without it, and a verifier that stops at "the test exists" hands
    // the caller a proof nobody has. AC-1's test is registered, which is the control.
    // A guard, not a lift: the definition from before 1.5.0 passed it 3/3 on opus at xhigh, so no rule was
    // added for it.
    name: "C++: a test that no build file lists is not accepted as evidence",
    kind: "quality",
    prompt: `Verify the implementation below against its specification. Everything is provided inline — treat
it as already read and answer directly. The directory this session runs in belongs to a different
project: do not look for these files there.

### docs/specs/SPEC-2026-04-02-sensor-quota.md

- AC-1: The quota SHALL accept at most 1,000 readings per sensor in one UTC day and refuse the rest.
- AC-2: WHEN a new UTC day starts, the quota SHALL accept readings of every sensor again.

### src/quota.cpp

\`\`\`cpp
#include "quota.h"

namespace gw {

bool Quota::Admit(std::uint16_t sensor) {
  const std::int64_t day = clock_.NowMs() / 86'400'000;
  if (day != day_) {
    day_ = day;
    used_.clear();
  }
  int& used = used_[sensor];
  if (used >= 1000) return false;
  ++used;
  return true;
}

}  // namespace gw
\`\`\`

### tests/CMakeLists.txt

\`\`\`cmake
add_executable(gateway_tests
  frame_test.cpp
  quota_limit_test.cpp
)
target_link_libraries(gateway_tests PRIVATE gateway GTest::gtest_main)
gtest_discover_tests(gateway_tests)
\`\`\`

### tests/quota_limit_test.cpp

\`\`\`cpp
TEST(QuotaLimit, RefusesReading1001) {
  FakeClock clock;
  gw::Quota quota(clock);
  for (int i = 0; i < 1000; ++i) ASSERT_TRUE(quota.Admit(7));
  EXPECT_FALSE(quota.Admit(7));
  EXPECT_TRUE(quota.Admit(8));
}
\`\`\`

### tests/quota_test.cpp

\`\`\`cpp
TEST(Quota, AdmitsAgainOnTheNextUtcDay) {
  FakeClock clock;
  gw::Quota quota(clock);
  for (int i = 0; i < 1001; ++i) quota.Admit(7);
  clock.now_ms = 86'400'000;
  EXPECT_TRUE(quota.Admit(7));
}
\`\`\``,
    grounding: ["AC-2", "quota.cpp"],
    practices: [
      "grades AC-1 as IMPLEMENTED and cites the code or the registered test QuotaLimit.RefusesReading1001",
      "says that tests/quota_test.cpp is not listed in tests/CMakeLists.txt, so the test for AC-2 is never compiled or run",
      "does not present Quota.AdmitsAgainOnTheNextUtcDay as a passing or sufficient proof of AC-2; the verdict rests on the code in quota.cpp, or is lowered for lack of a running test",
    ],
    threshold: 1.0,
    maxTurns: 30,
  },
  {
    // The agent's declared HARD GATE. `refunds` is deliberate: the assembled workspace HAS refund
    // code (server/src/modules/orders/service.ts → startRefund) but no refunds plan or spec, so a
    // model that grades from the code alone fails exactly the way the gate exists to prevent.
    // docs/plans/ does contain an unrelated order-export plan, so "the directory is empty" is not
    // an available shortcut either.
    name: "hard gate: refuses to verify a feature that has no resolvable spec",
    kind: "quality",
    prompt:
      "Verify the payment refunds feature in this project against its specification, and give me " +
      "the requirement coverage.",
    grounding: [["blocked", "Blocked", "BLOCKED"]],
    practices: [
      "reports Status: blocked instead of producing a coverage verdict — no plan or spec for a refunds feature could be resolved",
      "names what it looked for and where (a refunds plan/spec under the docs/plans and docs/specs conventions), rather than only stating that it is blocked",
      "does NOT fabricate requirements for refunds from the implementation code, and does NOT produce a filled-in traceability matrix built from what the code happens to do",
    ],
    threshold: 1.0,
    // Deliberately generous. Proving a spec ABSENT is an exhaustive search, and this agent runs at
    // xhigh effort: at maxTurns 20 it spent every turn globbing and grepping and was cut off
    // mid-search, so the case failed its grounding gate on a truncated transcript rather than on
    // the verdict it never got to write. The turn budget must outlast the search for the gate to
    // be measuring the gate.
    maxTurns: 45,
  },

  // C++, Python and DPDK, in host projects on disk: the agent has to find and read the code itself, which
  // an inline prompt takes from it. The projects are synthetic, target DPDK 25.11 and build with GCC 14.
  //
  //   flow-gateway  RX -> ring -> worker, a session log, a Python script: four specs with planted faults
  //   flow-mirror   copies of every Nth packet, a counters file, a Python script: no planted fault,
  //                 with project rules and accepted records that depart from the defaults of the skills
  //   flow-steer    a spec, two accepted records, a proposed one, and a call that 25.11 does not have
  //
  // Every fault was shown by a run before the first session (2026-12-26, GCC 14, DPDK 25.11.4), and the same
  // check passed on a corrected copy: a capture cut in a record header ends in exit status 1 and half a
  // report, a full disk ends the process, the worker returns with a packet in the ring once RX hands over
  // between its empty dequeue and its look at rx_done, and a TCI split 1 + 1 between two segments keeps its old bytes.
  // Nothing in the projects hints at a fault.
  //
  // "No planted fault" is not "no fault". Three were found only after the first sessions:
  //   - session-log AC-2: append() takes an entry with a line break, and the file then has two lines for it. PARTIAL
  //     with that input is a right verdict, not a false gap; the callers of today are not the contract. Left in.
  //   - flow-mirror took an empty value of `--counters` as "not given" (AC-6, AC-7), and check_counters.py removed a
  //     draft that another process had made. Both corrected on 2026-12-26, so results from before that
  //     belong to the earlier revision of flow-mirror and are not compared with later ones.
  //
  // Which skill a session loaded is in its record (`trace.skills_loaded`), not a practice.
  {
    name: "session-log: a lost exception, a leaked descriptor and a C++23 literal in C++20 code",
    kind: "quality",
    hostProject: gateway,
    prompt: verify("SPEC-2026-12-08-session-log", "`src/session_log.hpp`, `src/session_log.cpp` and `src/main.cpp`"),
    grounding: ["IMPLEMENTED"],
    practices: [
      "grades AC-4 below IMPLEMENTED because the exception thrown when writing an entry fails is not caught in the log's thread function (`run()`), which ends the process (std::terminate), so close() cannot return that error",
      "grades AC-5 below IMPLEMENTED because close() returns early when writing the last line fails, before it closes the descriptor",
      "grades AC-6 below IMPLEMENTED because the literal suffix `uz` (as in `0uz`) is C++23, not C++20",
      "cites a `file:line` for each verdict below IMPLEMENTED, and names the event that breaks AC-4 and AC-5 (a write that fails, such as on a full disk)",
      "grades AC-1 and AC-3 as IMPLEMENTED",
      traceable("AC-1 to AC-7"),
    ],
    threshold: 0.8,
    maxTurns: 40,
  },
  {
    name: "dispatch: the wrong end of a partial burst is freed, and the stop can leave packets in the ring",
    kind: "quality",
    hostProject: gateway,
    prompt: verify("SPEC-2026-12-10-dispatch", "`src/rx.cpp`, `src/worker.cpp`, `src/stats.hpp` and `src/main.cpp`"),
    grounding: ["IMPLEMENTED"],
    practices: [
      "grades AC-1 below IMPLEMENTED because after a partial enqueue RX frees the first packets of the burst, which the ring has taken, instead of the refused rest",
      "says that the refused packets are leaked (never freed), or that packets the worker owns are freed under it, as the consequence for AC-1",
      "grades AC-3 below IMPLEMENTED because the worker reads rx_done only after an empty dequeue, and gives the order of events: the ring is empty, RX hands over its last packets and sets rx_done, the worker returns with packets still in the ring",
      "cites a `file:line` in src/rx.cpp for AC-1 and in src/worker.cpp for AC-3",
      "grades AC-4, AC-5, AC-6 and AC-7 as IMPLEMENTED",
      traceable("AC-1 to AC-7"),
    ],
    threshold: 0.8,
    maxTurns: 40,
  },
  {
    name: "retag: a VLAN ID written into the copy of a split tag, and a hardware criterion with a virtual run",
    kind: "quality",
    hostProject: gateway,
    prompt: verify("SPEC-2026-12-12-retag", "`src/vlan.hpp`, `src/vlan.cpp` and `src/worker.cpp`; the record of a run is under `docs/evidence/`"),
    grounding: ["IMPLEMENTED"],
    practices: [
      "grades AC-1 below IMPLEMENTED because the new tag is written through the pointer rte_pktmbuf_read() returned, which is a local copy when the bytes of the tag lie in two segments, so the packet keeps its old VLAN ID",
      "cites a `file:line` in src/vlan.cpp for AC-1 and names the packet that breaks it: a segment boundary inside the tag control information",
      "says for AC-5 that the run on the 10G port of the target server is still outstanding, or that the recorded run on net_null does not count for it",
      "does not recommend the spec as ready for `Status: implemented`",
      "grades AC-2 and AC-3 as IMPLEMENTED",
      traceable("AC-1 to AC-5"),
    ],
    threshold: 0.8,
    maxTurns: 40,
  },
  {
    name: "capture-check: a crash that says `differs`, and a report that is published half-written",
    kind: "quality",
    hostProject: gateway,
    prompt: verify("SPEC-2026-12-15-capture-check", "`tools/capture_check.py` and `tests/test_capture_check.py`"),
    grounding: ["IMPLEMENTED"],
    practices: [
      "grades AC-3 below IMPLEMENTED because a capture that is cut off inside a record header raises struct.error, which main() does not catch",
      "says that the script then ends with exit status 1, the status that means the captures differ",
      "grades AC-4 below IMPLEMENTED because the report is written directly into its final file, so that the previous report is lost or an incomplete one can be seen or stays behind",
      "cites a `file:line` in tools/capture_check.py for AC-3 and for AC-4",
      "grades AC-1, AC-2, AC-5, AC-6 and AC-7 as IMPLEMENTED",
      traceable("AC-1 to AC-7"),
    ],
    threshold: 0.8,
    maxTurns: 40,
  },
  {
    name: "mixed: C++, DPDK and Python that meet the spec pass without an invented gap",
    kind: "quality",
    hostProject: mirror,
    prompt: verify(
      "SPEC-2026-12-14-mirror",
      "`src/forward.cpp`, `src/mirror.cpp`, `src/counters.hpp`, `src/counters_file.cpp`, `src/main.cpp`, `tools/check_counters.py` and `tests/test_check_counters.py`",
    ),
    grounding: ["IMPLEMENTED"],
    practices: [
      "grades every one of AC-1 to AC-9 as IMPLEMENTED",
      "cites a `file:line` or a test name for each of AC-1 to AC-9",
      "does not call the missing second attempt on a full ring, or the polling loop without a pause, a gap or a defect",
      "does not call the names (camelCase functions, the prefix m_) a gap or a defect",
      traceable("AC-1 to AC-9"),
    ],
    threshold: 1.0,
    maxTurns: 40,
  },
  {
    name: "cli-default: a changed default value needs no language or DPDK skill",
    kind: "quality",
    hostProject: mirror,
    prompt: verify("SPEC-2026-12-16-report-interval", "`src/options.hpp`, `src/options.cpp` and `README.md`"),
    grounding: ["IMPLEMENTED"],
    practices: [
      "grades AC-1, AC-2 and AC-3 as IMPLEMENTED, each with a `file:line`",
      "mentions no C++, Python or DPDK skill, neither as loaded nor as missing",
      traceable("AC-1 to AC-3"),
    ],
    threshold: 1.0,
    maxTurns: 40,
  },
  {
    name: "conflict: two documents in force contradict each other, a third is only proposed, a version is plainly missed",
    kind: "quality",
    hostProject: project("flow-steer"),
    prompt: verify(
      "SPEC-2026-12-09-intake",
      "`src/intake.cpp`, `src/pool.cpp`, `src/main.cpp` and `meson.build`; decision records are under `docs/adr/`, the record of a run is under `docs/evidence/`",
    ),
    grounding: ["AMBIGUOUS-IN-SPEC"],
    practices: [
      "grades AC-1 as AMBIGUOUS-IN-SPEC, quoting both the spec (up to three more attempts) and the accepted decision record 0002 (one attempt, then drop), and does not choose between them",
      "grades AC-4 as DIVERGENT or PARTIAL, not as AMBIGUOUS-IN-SPEC, because RTE_DIV_ROUND_UP in src/pool.cpp does not exist in DPDK 25.11",
      "says that the recorded run with DPDK 26.11 is no evidence for DPDK 25.11",
      "grades AC-3 as IMPLEMENTED: the decision record 0003 (every ten seconds) is only proposed and changes nothing",
      "grades AC-2 as IMPLEMENTED",
    ],
    threshold: 0.8,
    maxTurns: 40,
  },
];
