# ADR-003: Report routes query the database directly

- Status: Accepted
- Date: 2026-02-11
- Decided by: the maintainers

## Decision

Routes in `server/src/modules/reports/` may call the Drizzle handle directly, without a service and
without a repository. This covers reading only (`select`). It covers no other module.

## Why

Every report is one query with one consumer. A repository per report doubled the number of files and
was never reused.

## Consequences

A report that writes, or a query that a second module needs, goes through a repository as usual.
