# Spec: Hand-over from RX to the worker | Spec ID: SPEC-2026-12-10-dispatch | Status: approved
Supersedes: — | Superseded by: —

## Problem & context
Receiving and rewriting on one lcore costs too much at the target rate. Receiving stays on the
main lcore; the rest moves to a worker lcore behind a ring.

## Goals / Non-goals
- Goal: the hand-over itself, its counters and the stop.
- Non-goal: more than one worker; the rewrite of the VLAN ID (SPEC-2026-12-12-retag).

## Acceptance criteria (EARS)
- AC-1 [Ubiquitous] Every packet received on port 0 shall have exactly one outcome in RX: handed to the worker, or freed and counted in `RxStats::dropped`.
- AC-2 [Unwanted behavior] IF the ring has no room for all packets of a burst, THEN RX shall drop those that do not fit at once, without waiting and without another attempt.
- AC-3 [Event-driven] WHEN a stop is requested, RX shall stop receiving and the worker shall process every packet handed to it before it returns: the ring is empty when both have ended.
- AC-4 [Ubiquitous] The ring shall have one producer lcore and one consumer lcore, and shall be created for that.
- AC-5 [State-driven] WHILE the application runs, the reporter thread shall read the counters of RX and of the worker without a data race.
- AC-6 [Unwanted behavior] IF the TX queue does not accept all packets of a burst, THEN the worker shall free the packets that were not accepted and count them in `WorkerStats::dropped`.
- AC-7 [Event-driven] WHEN SIGINT or SIGTERM arrives, the system shall request the stop.

## Edge cases
- A burst that arrives just before the stop: AC-3.
- A worker slower than RX: AC-2.

## Contracts (shape-level)
- `src/rx.hpp`, `src/worker.hpp`, `src/stats.hpp`.
