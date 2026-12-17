# ADR-007: Adapters come from the container

- Status: Accepted
- Date: 2026-05-06
- Decided by: the maintainers
- Supersedes: ADR-005

## Decision

Adapters are constructed in `server/src/platform/container.ts` only, as rule 3 of
`docs/architecture.md` says.
