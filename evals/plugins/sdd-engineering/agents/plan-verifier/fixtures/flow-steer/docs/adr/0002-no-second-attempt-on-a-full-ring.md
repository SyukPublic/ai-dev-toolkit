# 0002. No second attempt on a full ring

Status: accepted, 2026-12-07

## Context
While the main lcore tries again, the port receives no packets, and the NIC drops them uncounted.

## Decision
The main lcore offers a burst to the ring once. What the ring does not take is dropped at once.
