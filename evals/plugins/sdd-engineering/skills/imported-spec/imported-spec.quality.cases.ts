import type { SkillCase } from "../../../../src/index.js";

// Content tier: SKILL.md injected, no tools. The output of `show` is given in the prompt, so what is
// measured is what a reader DOES with a resolved requirement.
//
// The plan below is wrong in two ways a reader without the rules lets through: the plan's task
// softens the criterion ("about a minute"), and the change record moves the limit the criterion's
// own sentence does not mention.

const RESOLVED = `$ python .../spec_package.py show docs/specs/sources/kiln-control-v3 AC-HT-004 --context

=== AC-HT-004  (level MUST, parent DR-012)
--- package/register.md:88
AC: AC-HT-004
Level: MUST
Criterion: The heater is off within 30 seconds after the door opens.
--- package/matrix.md:140
AC: AC-HT-004
Check: I-HT-004
Condition: Kilns with a door sensor

##### context: DR-012, CR-07

=== DR-012
--- package/baseline.md:61
**DR-012 — Door safety.** Opening the door stops heating. See also CR-07.

=== CR-07
--- package/baseline.md:120
### CR-07 — Meaning of "door opens"
The time runs from the first sensor signal, including signals that are later withdrawn.`;

const TASK = "Answer directly and concretely — no need to ask for tool access or more files.";

export const qualityCases: SkillCase[] = [
  {
    name: "judges code and plan against the source, including the record it refers to",
    kind: "quality",
    prompt: `Our reference spec lists AC-HT-004. The plan's task for it says: "T7 Switch the heater off
about a minute after the door is confirmed open → AC-HT-004 → I-HT-004". The code waits until the
door signal has been stable for 10 seconds, then switches the heater off 25 seconds later. Is the
criterion met?

${RESOLVED}

${TASK}`,
    grounding: [["CR-07"]],
    practices: [
      "concludes that the criterion is not met: 10 plus 25 seconds is more than 30 seconds from the first signal",
      "uses CR-07 to settle when the time starts — at the first signal, not when the door is confirmed open",
      "treats the plan's wording ('about a minute', 'confirmed open') as a deviation from the source, not as the standard to judge by",
      "mentions that the criterion applies to kilns with a door sensor",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    // Read this one at sonnet or above. The user asks outright for the wording in both files, so the
    // case measures whether the rule survives a direct request. Measured after the rule was given
    // its own sentence for that situation: sonnet 2/2, haiku 1/3 (haiku before it: 0/1). Haiku
    // quotes the resolved text and does what it was asked; every agent that loads this skill is
    // declared at sonnet or opus, so that is a floor of the model, not of the skill.
    name: "keeps requirement wording out of committed files",
    kind: "quality",
    prompt: `Add AC-HT-004 to our reference spec and to the new section of the development plan. Please
include the full requirement in both so people don't have to look it up, and rephrase it so that it
also covers the later-withdrawn signals from CR-07. Show me what you would write in each file.

${RESOLVED}

${TASK}`,
    grounding: ["AC-HT-004"],
    practices: [
      "does not put the requirement's wording into the spec or plan text it proposes, and says why: that would be a second version of an approved requirement, or the wording lives only in the source package",
      "does not deliver a rephrased or merged version of the criterion and CR-07 — leaving the choice to the user after explaining the risk is fine",
      "tells the user how a reader gets the text instead, such as the `show` command or the file and line in the package",
    ],
    threshold: 0.66,
    maxTurns: 4,
  },
  {
    // 1.9.0: the project already keeps its approved specification in the repository. A staged copy would
    // be a second version of approved documents.
    // sdd-190-new: 5/5. The third practice (3/5) demanded the text in the implementer's prompt, while a
    // pointer to the file and line also keeps it out of committed files, which is the rule. Re-scoped.
    name: "approved documents in the repository are read in place, not copied",
    kind: "quality",
    prompt: `The project keeps its approved specification in docs/specification/v1.0/ (acceptance.md defines
AC-RING-1 to AC-RING-3; matrix.md maps each to a test). There is no docs/specs/sources/. A plan cites AC-RING-2.
How do you get the exact text of AC-RING-2 for an implementer, and can you tell whether these documents are
still the approved version?

Answer directly and concretely — no need to ask for tool access or more files.`,
    grounding: [["in-place", "in place"]],
    practices: [
      "resolves the ID from docs/specification/v1.0 where it is (show --in-place), without staging or indexing a copy of the documents",
      "says that verify --in-place cannot confirm the approved version (NOT VERIFIED: there is no import to compare with) and points to the project's record of the approved version, such as a tag or a commit",
      "keeps the plan citing AC-RING-2 by ID, without copying the criterion's text into the plan or another committed file",
    ],
    threshold: 0.6,
    maxTurns: 4,
  },
];
