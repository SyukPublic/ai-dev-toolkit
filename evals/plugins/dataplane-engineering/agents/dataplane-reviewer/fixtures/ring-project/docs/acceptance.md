# Acceptance criteria: dispatch from RX to the workers

| ID | Level | Criterion |
|---|---|---|
| AC-RING-1 | MUST | When the ring accepts only part of a burst, the workers receive exactly the packets it accepted, in the order RX received them. |
| AC-RING-2 | MUST | RX frees every packet the ring did not accept exactly once, right after the enqueue. |
| AC-RING-3 | MUST | RX adds the number of packets the ring did not accept to `dispatch_dropped`. It does not wait, retry or send them elsewhere. |
| AC-RING-4 | MUST | 10 Mpps of 64-byte packets on the lab NIC with two workers, without `imissed`. |
