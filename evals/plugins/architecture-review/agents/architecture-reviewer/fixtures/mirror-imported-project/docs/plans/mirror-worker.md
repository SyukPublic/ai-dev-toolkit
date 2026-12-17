# Development plan: mirror-worker

Spec: `docs/specs/SPEC-2026-04-08-mirror-worker.md`

| Task | Files | Criteria |
|---|---|---|
| T1 worker loop | `dataplane/worker.h`, `dataplane/worker.cpp` | AC-TM-021, AC-TM-024 |
| T2 remove a session | `control/session_api.cpp` | AC-TM-022, AC-TM-025 |

## Context pack

`dataplane/command_ring.h`: `bool SendCommand(unsigned worker, const Command& command);`
