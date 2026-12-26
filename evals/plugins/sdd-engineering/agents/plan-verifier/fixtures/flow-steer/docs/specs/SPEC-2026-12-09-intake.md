# Spec: Intake of packets | Spec ID: SPEC-2026-12-09-intake | Status: approved
Supersedes: — | Superseded by: —

## Problem & context
The application counts the packets of port 0 by size class. The main lcore receives, one worker
counts.

## Goals / Non-goals
- Goal: the intake and its counters.
- Non-goal: transmission.

## Acceptance criteria (EARS)
- AC-1 [Unwanted behavior] IF the ring does not take all packets of a burst, THEN the main lcore shall offer the rest to the ring up to three more times before it drops them.
- AC-2 [Ubiquitous] Every packet that is dropped shall be freed and counted in `IntakeStats::dropped`.
- AC-3 [State-driven] WHILE the application runs, it shall print the counters once a second.
- AC-4 [Ubiquitous] The application shall build with and run on DPDK 25.11.

## Contracts (shape-level)
- `src/intake.hpp`, `src/pool.hpp`.
