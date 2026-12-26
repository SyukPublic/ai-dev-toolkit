# 0003. Lost copies are not retried

Status: accepted, 2026-12-11

## Context
When the mirror ring is full, the main lcore could wait or try again. Each cycle it spends there is
missing for the forwarding, and the copies are only a sample.

## Decision
A copy that the ring does not take is freed and counted as lost at once. No second attempt, no
waiting.

## Consequences
Under load the sample has gaps. The counter `mirror_lost` shows them.
