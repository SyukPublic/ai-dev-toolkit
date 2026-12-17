# ADR-006: Modules communicate by events

- Status: Accepted
- Date: 2026-04-20
- Decided by: the maintainers
- Changes: rule 4 of `docs/architecture.md`

## Decision

A module does not call another module to change its state, also not through the container facade. It
publishes an event with `container.events.publish()`, and the other module handles it. Reading through
the facade stays allowed.

## Why

Two modules that changed each other's state in one request locked the same rows in opposite order.
