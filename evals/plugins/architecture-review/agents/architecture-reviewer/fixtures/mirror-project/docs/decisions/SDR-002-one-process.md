# SDR-002: One process

- Status: Accepted
- Date: 2026-01-12
- Decided by: the dataplane owners

## Decision

Workers and the control thread live in one process. There is no second process and no shared memory between processes.
