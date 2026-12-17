# SDR-010: Cost of a burst

- Status: Accepted
- Date: 2026-03-09
- Decided by: the dataplane owners

## Decision

A burst costs no indirect call. The worker uses the `rte_*` functions for port, mempool and mbuf itself; a port interface, a template policy or any other seam in front of them is not added.

## Why

An interface cost two indirect calls for each burst, and its template replacement hid who owns an mbuf.
