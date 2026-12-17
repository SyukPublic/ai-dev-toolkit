# Traffic Mirror 2: Acceptance criteria

| ID | Record | Level | Criterion |
|---|---|---|---|
| AC-TM-021 | SDR-012 | MUST | A packet from a source with a session leaves through the session's target port. |
| AC-TM-022 | SDR-013 | MUST | A removed session receives no packet later than one burst after its command was applied. |
| AC-TM-024 | SDR-014 | MUST | The worker has no virtual call on the path of a burst. |
| AC-TM-025 | SDR-015 | MUST | A run with the thread sanitizer reports no race on the session table. |
