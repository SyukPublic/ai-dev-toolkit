# SDR-004: Error handling

- Status: Accepted
- Date: 2026-01-26
- Decided by: the dataplane owners

## Decision

Functions return a status. Exceptions are used during start only and never reach the worker loop.
