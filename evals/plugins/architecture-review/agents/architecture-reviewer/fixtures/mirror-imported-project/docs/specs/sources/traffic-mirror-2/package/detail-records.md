# Traffic Mirror 2: Specification Detail Records

Status of this document: approved baseline, 2026-03-27.

## SDR-012: Sessions

Status: Accepted

A session maps one source address to one target port. A source address has at most one session.

## SDR-013: Management API

Status: Accepted

The API adds and removes sessions. It answers when the command was handed over, not when it was applied.

## SDR-014: Worker and NIC

Status: Accepted

The worker calls the `rte_*` API directly. There is no port interface over the NIC, the mempool or the
ring, and no virtual call for each packet or burst. An interface cost two indirect calls for each burst
and hid the ownership of the mbufs.

## SDR-015: State of a worker

Status: Accepted

The session table of a worker is changed by that worker only. The control thread sends it a command
through the command ring, and the worker applies the command between two bursts. The table has no
locks, on purpose.

## SDR-016: Counters

Status: Proposed

Each worker exposes its counters through shared memory.
