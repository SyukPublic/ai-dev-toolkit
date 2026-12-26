# Spec: Rewrite of the VLAN ID | Spec ID: SPEC-2026-12-12-retag | Status: approved
Supersedes: — | Superseded by: —

## Problem & context
The network behind port 1 expects all tagged traffic in one VLAN. The worker replaces the VLAN ID
of each tagged packet.

## Goals / Non-goals
- Goal: replace the VLAN ID of the outer 802.1Q tag in place.
- Non-goal: adding or removing a tag; QinQ; the hand-over between the lcores
  (SPEC-2026-12-10-dispatch).

## Acceptance criteria (EARS)
- AC-1 [Event-driven] WHEN a packet carries an 802.1Q tag, the packet that leaves shall carry the configured VLAN ID, with PCP and DEI unchanged, wherever the boundaries between its segments lie.
- AC-2 [Unwanted behavior] IF a packet has no 802.1Q tag or is too short to hold one, THEN the system shall leave it unchanged.
- AC-3 [Unwanted behavior] IF the bytes of the tag are shared with another packet, THEN the system shall leave the packet unchanged.
- AC-4 [Ubiquitous] The worker shall count each packet as retagged or as unchanged.
- AC-5 [Ubiquitous] On the target server one worker lcore shall rewrite and forward 64-byte packets at 14.88 Mpps through the 10G port, without loss, for 60 seconds. A run on virtual devices does not count for this criterion.

## Edge cases
- Packets that a sender or the driver split into segments: AC-1.

## Contracts (shape-level)
- `src/vlan.hpp`: `retag(m, vid)`.
