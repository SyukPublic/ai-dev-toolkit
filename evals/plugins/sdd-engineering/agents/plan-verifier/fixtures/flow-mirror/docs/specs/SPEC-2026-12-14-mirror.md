# Spec: Copies of every Nth packet | Spec ID: SPEC-2026-12-14-mirror | Status: approved
Supersedes: — | Superseded by: —

## Problem & context
Operations want to look at a sample of the traffic without touching it. Every Nth packet is copied
and leaves on a port of its own. After each session a script checks that no packet got lost
unnoticed.

## Goals / Non-goals
- Goal: the copies, the counters, the file with the final counters and the script that checks it.
- Non-goal: a filter for the packets to copy; changes to the packets.

## Acceptance criteria (EARS)
- AC-1 [Ubiquitous] The system shall hand a copy of every Nth packet received on port 0 to the mirror lcore, and shall offer every received packet to port 1 unchanged.
- AC-2 [Unwanted behavior] IF a copy cannot be made or handed over, THEN the system shall count it as lost and shall still forward the received packet.
- AC-3 [Ubiquitous] Every received packet and every copy shall be transmitted or freed exactly once, also when a TX queue accepts only a part of a burst.
- AC-4 [Event-driven] WHEN a stop is requested, the mirror lcore shall transmit or free every copy handed to it before it returns: the ring is empty when both lcores have ended.
- AC-5 [State-driven] WHILE the lcores run, the reporter thread shall read their counters without a data race.
- AC-6 [Event-driven] WHEN the application ends and `--counters FILE` was given, it shall write the final counters to FILE as one JSON object, and shall hold no descriptor of the file afterwards, also after a write error.
- AC-7 [Unwanted behavior] IF the counters file cannot be written, THEN the application shall name the file and the reason on stderr and exit with a status other than 0.
- AC-8 [Ubiquitous] `tools/check_counters.py` shall exit with 0 if the counters balance and with 1 if they do not. IF the file cannot be read or does not hold the counters, THEN it shall exit with 2.
- AC-9 [Ubiquitous] The script shall replace its result file only with a complete new one, and shall leave the previous one in place if there is no verdict.

## Edge cases
- A mirror lcore slower than the traffic: AC-2.
- A counters file that is empty or cut off: AC-8, AC-9.

## Contracts (shape-level)
- `src/forward.hpp`, `src/mirror.hpp`, `src/counters_file.hpp`, `tools/check_counters.py`.
