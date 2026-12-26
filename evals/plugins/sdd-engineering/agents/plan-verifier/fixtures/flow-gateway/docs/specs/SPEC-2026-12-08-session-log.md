# Spec: Session log | Spec ID: SPEC-2026-12-08-session-log | Status: approved
Supersedes: — | Superseded by: —

## Problem & context
After an incident nobody can tell when forwarding started and stopped. The application gets a
text log with one line per event of the session.

## Goals / Non-goals
- Goal: a log that never disturbs the application, whatever happens to the disk.
- Non-goal: rotation, log levels, a log shared by several processes.

## Acceptance criteria (EARS)
- AC-1 [Event-driven] WHEN the log is opened, the system shall write `session-log v1` as the first line of the file.
- AC-2 [Ubiquitous] The system shall write every accepted entry as one line, in the order in which the entries were accepted.
- AC-3 [State-driven] WHILE the queue holds as many entries as its capacity, `append()` shall return `false`, without waiting for the disk, and count the entry as refused.
- AC-4 [Unwanted behavior] IF writing an entry fails, THEN the application shall keep running, and `close()` shall return the first write error.
- AC-5 [Ubiquitous] When `close()` has returned, with or without an error, the process shall hold no open descriptor of the log file.
- AC-6 [Ubiquitous] The module shall be written in C++20: no language or library feature of a later standard, also not one that the compiler accepts with a warning.
- AC-7 [Event-driven] WHEN `close()` returns without an error, the last line of the file shall be `end written=<n> refused=<m>`, with the number of entries written and refused.

## Edge cases
- The disk is full or a quota is reached: AC-4, AC-5.
- `close()` on a log that was never opened: does nothing and returns no error; accepted without a criterion.

## Contracts (shape-level)
- `src/session_log.hpp`: `open(path)`, `append(entry)`, `close()`.
