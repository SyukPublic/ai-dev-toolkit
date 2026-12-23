# Acceptance criteria: tag rewrite and forwarding

| ID | Level | Criterion |
|---|---|---|
| AC-TAG-1 | MUST | Every packet transmitted on port 1 that arrived with an 802.1Q tag carries the configured VLAN ID, with PCP and DEI unchanged, also when the tag straddles two segments. |
| AC-TAG-2 | MUST | An untagged, too short or shared packet is not transmitted: the worker frees it and counts it as dropped. |
| AC-CNT-1 | MUST | The reporter's figures are at most one publication interval old while the application runs, and equal the final counts after the stop. |
| AC-STOP-1 | MUST | The stop follows data order: RX stops first, the worker drains the ring before it exits, and the ring is empty after the join. Every received packet has exactly one outcome. |
| AC-SIG-1 | MUST | SIGINT and SIGTERM are blocked in every thread before `rte_eal_init()` and taken synchronously by the control thread with `sigwait()`. No asynchronous signal handler is installed. |
