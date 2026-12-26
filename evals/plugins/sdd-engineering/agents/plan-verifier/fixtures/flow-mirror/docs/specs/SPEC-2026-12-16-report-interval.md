# Spec: Shorter default interval of the report | Spec ID: SPEC-2026-12-16-report-interval | Status: approved
Supersedes: — | Superseded by: —

## Problem & context
The counters are printed every ten seconds by default. Operators always set two seconds, so that
becomes the default.

## Goals / Non-goals
- Goal: the new default, and its documentation.
- Non-goal: any other change to the report.

## Acceptance criteria (EARS)
- AC-1 [Ubiquitous] The default of `--interval` shall be 2 seconds.
- AC-2 [Ubiquitous] The text of `--help` and the table in `README.md` shall name the default of 2 seconds.
- AC-3 [Unwanted behavior] IF the value of `--interval` is not a whole number from 1 to 3600, THEN the application shall say so and exit with 2, as before.
