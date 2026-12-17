# SDR-008: Core layout

- Status: Accepted
- Date: 2026-02-23
- Decided by: the dataplane owners

## Decision

The control thread runs on core 0. Each worker has a core of its own, on the socket of its port.
