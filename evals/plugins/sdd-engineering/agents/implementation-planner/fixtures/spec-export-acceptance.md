# docs/specs/SPEC-2026-12-03-export-acceptance.md

# SPEC: Acceptance of the meter export

- **Status:** approved
- **Date:** 2026-12-03

## Goal

An operator accepts a new exporter build on the test machine with one documented procedure
(`docs/acceptance.md`) and gets an answer that can be trusted.

## User stories

- US-1: As an operator I run the procedure and learn whether the export is right.
- US-2: As an operator I see that the exporter works with the settings I meant.
- US-3: As an operator I repeat the procedure as often as I like.

## Acceptance criteria

- AC-1 (US-1): WHEN the procedure is run, it SHALL compare the export of `refs/readings.txt` with
  `refs/export.json` and end with `PASS` (exit code 0) if they are equal, `FAIL` (1) if they differ, and
  `ERROR` (2) if the answer could not be established.
- AC-2 (US-2): The procedure SHALL have the operator confirm the feed name, the batch size and the number
  of workers that are in effect in the running exporter.
- AC-3 (US-3): The procedure SHALL give the right answer on every repetition, without manual clean-up
  between runs, also after an attempt that broke off.

## Out of scope

- Performance. Installation of the exporter.

## Open questions

None.
