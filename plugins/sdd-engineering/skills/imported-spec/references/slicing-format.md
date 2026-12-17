# `slicing.json` format

How the criteria of one imported source are divided into slices. A slice is the scope of one
reference spec and, later, of one development plan. The file carries IDs and reasons, never
requirement text.

```json
{
  "format": 1,
  "status": "proposed",
  "criteria": ["AC-"],
  "roadmap": { "basis": "partial", "refs": ["baseline.md#8. Delivery gates", "DR-037"] },
  "excluded": { "AC-OUT-057": "out of scope by the owner's decision DEC-003" },
  "cross_cutting": ["DR-032", "DR-033"],
  "slices": [
    {
      "id": "M3a",
      "title": "Frame parsing and validation",
      "milestone": "M3",
      "state": "planned",
      "depends_on": ["M2"],
      "closes": [
        { "ids": ["DR-001..DR-006"], "basis": "roadmap" },
        { "ids": ["AC-DEV-077"], "basis": "derived", "why": "the criterion names this test suite" }
      ],
      "contributes": ["AC-VER-010"],
      "spec": "docs/specs/SPEC-2026-01-15-frame-parsing.md"
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `status` | `proposed` until the user approves the division, then `approved` |
| `criteria` | ID prefixes of what must be covered, usually acceptance criteria. If the source has requirements but no criteria, the requirement prefixes |
| `roadmap.basis` | `roadmap`: the source assigns requirements to every stage. `partial`: it names stages but assigns only some requirements. `none`: no roadmap in the source |
| `roadmap.refs` | where the roadmap was found, as `<file>#<heading>` or an ID |
| `excluded` | criteria the source itself puts out of scope, with the decision. A criterion whose level cell says `OUT` is excluded automatically |
| `cross_cutting` | requirements that hold in every slice, such as coding standards. They are still closed by exactly one slice |
| `slices` | in delivery order |
| `milestone` | the source's own stage name. Several slices may share one |
| `state` | `planned`; `done` for a stage the source declares closed; `conditional` for a stage that depends on something outside the project, such as hardware |
| `closes[].ids` | criteria, ranges, or a parent requirement that stands for all active criteria under it |
| `closes[].basis` | `roadmap`: the source names these IDs, or their parent, in this stage. `derived`: the stage is the source's, the assignment is inferred from its description. `proposed`: the source has no roadmap, the slice is the importer's |
| `contributes` | criteria this slice works on but a later slice closes |
| `spec` | path of the reference spec once it exists, relative to the project root |
| `sections` | only for a source without IDs: `<file>#<heading>` entries instead of `closes` |

## What `coverage` checks

- every active criterion is closed by **exactly one** slice, and none is forgotten;
- an excluded criterion is closed by no slice;
- a slice contributes only to criteria that a **later** slice closes;
- `depends_on` names earlier slices;
- every ID exists in the package;
- a reference spec named in `spec` lists every criterion its slice closes, cites no criterion the
  source does not define, and does not repeat the source's wording.

A source without IDs can only be checked by section: sections no slice took are listed, and a
person decides whether they matter.

Keep the file in step with the decisions: a change of division goes through the user first, then
into this file, then into the specs.
