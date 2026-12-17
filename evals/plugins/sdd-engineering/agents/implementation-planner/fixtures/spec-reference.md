# Spec: Order retention | Spec ID: SPEC-2026-03-09-order-retention | Status: approved
Supersedes: — | Superseded by: —
Kind: reference | Source: compliance-pack-2 | Slice: P2

> The wording, level and conditions of every ID below are in
> `sources/compliance-pack-2/package/`. This file sets the scope and records decisions on
> points the source leaves open.

## Problem & context
Closed orders are kept forever today. This slice introduces the retention rules of the compliance pack.

## Goals / Non-goals
In scope: the criteria below. Not in scope: the audit viewer (slice P3).

## Source & authority
Approved by the compliance office on 2026-02-20. `pack.md` owns the criteria. CHG-3 is read together
with RT-01.

## Requirements in scope
| ID | Title | Why it is in this slice |
|---|---|---|
| RT-01 | Retention period | closed here |
| RT-02 | Legal hold | closed here |
| AU-01 | Audit trail | one criterion contributed to |

## Acceptance criteria (by reference)
| AC | Level | Conditional | Check | Role |
|---|---|---|---|---|
| AC-RT-001 | MUST | — | U-RT-001 | closes |
| AC-RT-002 | SHOULD | — | U-RT-002 | closes |
| AC-RT-003 | MUST | yes | I-RT-003 | closes |
| AC-RT-004 | MUST | — | R-RT-004 | closes |
| AC-AU-001 | MUST | — | V-AU-001 | contributes (closed by P3) |

## Decisions
| # | Concerns | Decision | Decided by, date |
|---|---|---|---|
| D-1 | RT-01 | The job runs once per night. | product owner, 2026-03-09 |
| D-2 | CHG-3 | The orders table gets an `updated_at` column. Orders that exist today start with their `placed_at`. | product owner, 2026-03-09 |
| D-3 | AC-RT-001 | Erasing deletes the row. It applies to orders in every status. | product owner, 2026-03-09 |
| D-4 | AC-RT-003 | This slice adds the hold flag to the order and honours it. Placing and lifting a hold is slice P4. | product owner, 2026-03-09 |
| D-5 | AC-AU-001 | The job is unattended: the operator is the person named in the job's configuration. Until P3 the record is a row in a table of the orders module. | product owner, 2026-03-09 |
| D-6 | AC-RT-002 | Erase in batches of at most 500 orders; U-RT-002 checks the batch size. | product owner, 2026-03-09 |

## Dependencies & impacts
The orders module and its table.

## Open questions
none
