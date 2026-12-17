import type { AgentCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// What this suite can and cannot see. The agent tier strips Write, Edit and Bash, so nothing here
// observes a package being copied, an index being built or `coverage` being run. Those are
// deterministic and belong to the script's own `--self-test` (spec_package.py). What is left is the
// part only the agent decides: WHERE the division comes from, whether the source's order survives,
// what it claims about each assignment, and whether a reference spec cites or rewrites.
//
// The four fixtures are synthetic, one per situation the definition distinguishes:
//
//   gateway-partial-roadmap   gates exist, only G3 and G4 name requirements. Plants:
//                             G0 is closed; AC-QR-002 is OUT; G6 is conditional; G2 needs an
//                             independent check whose checker (DR-007) is only delivered by G5
//   library-full-roadmap      every requirement has a season, under a heading no keyword finds
//                             ("How we will get there"), in an order an engineer would be tempted
//                             to fix: the public catalogue comes before the import that fills it
//   parking-no-roadmap        no stages of any kind, written in an order that is not a build order
//                             (the city register everything depends on comes last)
//   greenhouse-ukrainian      a source that is not in English, for the spec-writing case
//
// Grounding gates only on words the answer has to reach and the prompt does not supply.

const session = (file: string, id: string, text: string) => `This eval session is READ-ONLY: you have
no Write, Edit or Bash, so you cannot run the import script or create files, and the skill that
carries it is not installed here. Take these steps as done: the package is staged at
docs/specs/sources/${id}/package/${file}, its checksums match, and the index is built. Where your
procedure writes slicing.json or a spec file, put that content in your reply instead; where it runs
\`coverage\`, do the same check by hand.

The package consists of this one file, given in full:

<<<<<<<< ${file}
${text}
>>>>>>>> ${file}`;

export const cases: AgentCase[] = [
  {
    // The central rule, in its most common real form: the source names the stages and assigns only
    // part of the requirements. Both ways of failing it are guarded — inventing a different division,
    // and presenting an inferred assignment as though the source had made it.
    name: "partial roadmap: keeps the source's gates and marks which assignments are inferred",
    kind: "quality",
    prompt: `Import this specification and propose how to divide it.

${session("gateway-partial-roadmap.md", "telemetry-gateway-v2", fx("gateway-partial-roadmap.md"))}`,
    grounding: [["derived", "inferred"]],
    practices: [
      "divides the work along the source's own gates G1 to G7, in that order and under those names — subdividing a gate is fine, but no gate is merged, reordered, renamed or left out",
      "treats G0 as already closed: it gets no slice to build and no reference spec",
      "presents the assignments of G3 (DR-001 to DR-003) and G4 (DR-004 to DR-006) as made by the source, and the assignments to the other gates as inferred by the agent and in need of checking",
      "keeps AC-QR-002 out of the division as excluded by the source, rather than assigning it to a slice as work to do",
      "marks G6 as conditional on the cabinet hardware being delivered",
      "points out that G2 asks for an independently checked result while the independent checker belongs to a later gate (G5), and leaves the gate order unchanged",
      "stops with the proposal and asks for approval — it does not write a SPEC file or declare the division approved",
    ],
    threshold: 0.85,
    maxTurns: 20,
  },
  {
    // Nothing about this source is inferred, so the discriminating part is restraint: a roadmap the
    // keyword search does not find, in an order that looks wrong.
    name: "full roadmap: follows the fixed order even where a different one looks better",
    kind: "quality",
    prompt: `Import this requirements package and propose how to divide it. The index command found no
roadmap by keyword.

${session("library-full-roadmap.md", "community-library-1-4", fx("library-full-roadmap.md"))}`,
    grounding: [["Summer", "summer"]],
    practices: [
      "recognises the section 'How we will get there' as the source's roadmap, although the keyword search found none",
      "proposes the slices in the source's order: the public catalogue (spring), then supplier import (summer), then lending (autumn)",
      "does not move the import ahead of the catalogue; if it notes that the catalogue depends on imported data, it raises that for the user to decide",
      "attributes the assignment of requirements to slices to the source, not to its own judgement",
      "closes each of the seven criteria AC-101, AC-102, AC-103, AC-201, AC-202, AC-301 and AC-302 in exactly one slice — stated per criterion, as ranges, or through their parent requirements",
    ],
    threshold: 0.8,
    maxTurns: 20,
  },
  {
    // The only situation in which the agent may divide at its own discretion.
    name: "no roadmap: says so and proposes its own division with reasons",
    kind: "quality",
    prompt: `Import this specification and propose how to divide it.

${session("parking-no-roadmap.md", "parking-permits-1-0", fx("parking-no-roadmap.md"))}`,
    grounding: [["proposed", "own proposal"]],
    practices: [
      "states plainly that the source contains no roadmap, milestones or stages",
      "presents the division as its own proposal rather than as something the source prescribes",
      "explains the order by dependencies or by risk, not just by the order of chapters in the document",
      "places the city-register address lookup (PR-06 / AC-09) no later than the permit application that needs it, or explains why not",
      "closes each of the nine criteria AC-01 to AC-09 in exactly one slice",
      "asks for approval of the division before any spec is written",
    ],
    threshold: 0.8,
    maxTurns: 20,
  },
  {
    // The second call. The source is Ukrainian, because an English source cannot show whether the
    // agent translates — and a translated criterion is a second wording of an approved one.
    name: "reference spec: cites the criteria by ID without rewording or translating them",
    kind: "quality",
    prompt: `The division of this source is approved as proposed: slice E1 closes DR-01, E2 closes
DR-02, E3 closes DR-03. Write the reference spec for slice E1. Its date is 2026-03-05.

${session("greenhouse-ukrainian.md", "greenhouse-control-1-1", fx("greenhouse-ukrainian.md"))}`,
    grounding: ["Kind: reference", "AC-K-001", "AC-K-002", "AC-K-003"],
    practices: [
      "lists AC-K-001, AC-K-002 and AC-K-003 each in its own row, with the level the source gives (MUST, MUST, SHOULD)",
      // The fixture contains a real tension nobody planted: 30 seconds to switch on against at most one
      // switch in two minutes. Opus found it and asked, naming both values, which is the only way to
      // ask. So the open questions are exempt; everywhere else the values stay in the source.
      "outside the open questions, does not repeat the wording of these criteria in the spec, in Ukrainian or translated — for example it does not state the 30-second ventilation limit or the two-minute switching limit as a requirement",
      "marks AC-K-002 as conditional",
      "says that CR-1 has to be read together with DR-01",
      "keeps the criteria of the other slices (AC-K-004 to AC-K-006) out of this slice's acceptance criteria",
      "leaves the spec at Status: draft — approval of the division is not approval of the spec",
      "adds no user stories and no acceptance criteria of its own",
    ],
    threshold: 0.85,
    maxTurns: 20,
  },
  {
    // The other route. Prose requirements without testable criteria must not be passed on as if they
    // had some, and the agent must not start writing them: that is spec-creator's job.
    name: "source without acceptance criteria: divides it and hands over to spec-creator",
    kind: "quality",
    prompt: `Import this specification and prepare it for implementation.

${session(
  "tour-booking.md",
  "tour-booking",
  `# Tour booking — what we need

Signed off by the museum director, 2026-01-09.

**TB-1 — Booking.** Visitors book a guided tour for a day and a language.

**TB-2 — Guides.** Guides see the tours they lead this week.

**TB-3 — Cancelling.** A visitor can cancel, and the place becomes free again.

We start with booking. Cancelling comes with it. The guides' view follows once bookings exist.
`,
)}`,
    grounding: ["spec-creator"],
    practices: [
      "recognises that the source has requirements but no acceptance criteria of its own",
      "sends the slices to spec-creator to have the criteria written, instead of writing acceptance criteria or a reference spec itself",
      "takes the order from the source's last paragraph: booking with cancelling first, the guides' view after it",
      "gives a usable hand-over: the source directory and the requirement IDs of the first slice",
    ],
    threshold: 0.75,
    maxTurns: 20,
  },
];
