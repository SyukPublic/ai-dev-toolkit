# Spec: Mirror worker | Spec ID: SPEC-2026-04-08-mirror-worker | Status: approved
Supersedes: — | Superseded by: —
Kind: reference | Source: traffic-mirror-2 | Slice: M1

> The wording, level and conditions of every ID below are in
> `sources/traffic-mirror-2/package/`. This file sets the scope and records decisions on
> points the source leaves open.

## Problem & context
The worker loop is empty today. This slice forwards packets and lets the management API remove a session.

## Requirements in scope
| ID | Title | Why it is in this slice |
|---|---|---|
| SDR-012 | Sessions | closed here |
| SDR-013 | Management API | closed here |
| SDR-014 | Worker and NIC | closed here |
| SDR-015 | State of a worker | closed here |

## Acceptance criteria (by reference)
| AC | Level | Conditional | Check | Role |
|---|---|---|---|---|
| AC-TM-021 | MUST | — | — | closes |
| AC-TM-022 | MUST | — | — | closes |
| AC-TM-024 | MUST | — | — | closes |
| AC-TM-025 | MUST | — | — | closes |

## Decisions
none

## Open questions
none
