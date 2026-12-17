# SDR-012: Handing over changes

- Status: Accepted
- Date: 2026-03-23
- Decided by: the dataplane owners

## Decision

The session table of a worker is changed by that worker only. The control thread sends it a command through the ring in `dataplane/command_ring.h`, and the worker applies the command between two bursts.

## Why

The table has no locks, on purpose.
