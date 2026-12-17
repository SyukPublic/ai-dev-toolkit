# Telemetry Gateway — Specification Baseline v2

**Status** Approved and frozen on 2026-03-02 by the product owner (DEC-001 to DEC-003).
**Implementation** Not started.

Section 4 owns the wording of every acceptance criterion. Section 3 holds the change records; read
each one together with the detail record it names.

## 1. Requirements

| ID | Requirement | Detail records |
|---|---|---|
| FR-001 | Receive readings from field sensors | DR-001–003 |
| FR-002 | Store readings without losing or duplicating any | DR-004, DR-005 |
| FR-003 | Answer queries for stored readings | DR-006 |
| NFR-001 | Every accepted reading can be proven to be stored correctly | DR-007 |
| NFR-002 | Sustain the agreed load | DR-008 |
| NFR-003 | Repeatable build and delivery | DR-009, DR-010 |

## 2. Detail records

**DR-001 — Frame format.** A reading is one binary frame of 8 to 64 bytes. See also CR-01.

**DR-002 — Malformed frames.** A frame that cannot be parsed is dropped and counted once.

**DR-003 — Sensor identity.** Each frame carries a sensor number; an unknown sensor is rejected.

**DR-004 — Durable storage.** A reading is acknowledged only after it is on disk.

**DR-005 — Duplicates.** A repeated frame is acknowledged again and stored once.

**DR-006 — Query interface.** Readings are returned by sensor and time range.

**DR-007 — Independent verification.** A separate checker, sharing no code with the gateway, compares
what was sent with what was stored.

**DR-008 — Load profile.** Performance is measured on the production cabinet hardware.

**DR-009 — Build.** One command builds the gateway on a clean machine.

**DR-010 — Coding standards.** Formatting and static analysis apply to all code from the first commit.

## 3. Change records

### CR-01 — Reserved frame types

Frame types 240 to 255 are reserved: such a frame is well formed, and it is counted as reserved, not
as malformed.

## 4. Acceptance criteria

### DR-001

| AC | Level | Criterion |
|---|---|---|
| AC-IN-001 | MUST | A frame of 8 to 64 bytes is accepted. |
| AC-IN-002 | MUST | A reserved frame type is counted as reserved. |

### DR-002

| AC | Level | Criterion |
|---|---|---|
| AC-IN-003 | MUST | A truncated frame is dropped and counted exactly once. |
| AC-IN-004 | MUST | Parsing never reads past the end of a frame. |

### DR-003

| AC | Level | Criterion |
|---|---|---|
| AC-IN-005 | MUST | A frame from an unknown sensor is rejected. |

### DR-004

| AC | Level | Criterion |
|---|---|---|
| AC-ST-001 | MUST | No acknowledgement is sent before the reading is on disk. |
| AC-ST-002 | MUST | After a power cut every acknowledged reading is still stored. |

### DR-005

| AC | Level | Criterion |
|---|---|---|
| AC-ST-003 | MUST | A repeated frame leaves one stored reading. |

### DR-006

| AC | Level | Criterion |
|---|---|---|
| AC-QR-001 | MUST | A query returns the readings of one sensor in a time range. |
| AC-QR-002 | OUT | Query results can be exported as CSV (removed by DEC-003). |

### DR-007

| AC | Level | Criterion |
|---|---|---|
| AC-VER-001 | MUST | The checker shares no parsing or storage code with the gateway. |
| AC-VER-002 | MUST | The checker reports every missing, duplicated or altered reading. |

### DR-008

| AC | Level | Criterion |
|---|---|---|
| AC-PF-001 | MUST | The agreed load is sustained for one hour on the cabinet hardware. |
| AC-PF-002 | SHOULD | A 24-hour run shows no growth in memory use. |

### DR-009

| AC | Level | Criterion |
|---|---|---|
| AC-DEV-001 | MUST | One documented command builds the gateway on a clean machine. |
| AC-DEV-002 | MUST | The release names the exact commit it was built from. |

### DR-010

| AC | Level | Criterion |
|---|---|---|
| AC-DEV-003 | MUST | Formatting and static analysis report no findings. |

## 5. Delivery gates and status

| Gate | Content | State |
|---|---|---|
| G0 — Baseline | Requirements approved | Closed |
| G1 — Workshop | Build machine and one test sensor ready | Planned |
| G2 — First light | One sensor, one reading, stored and queried, with the result checked independently | Planned |
| G3 — Intake | DR-001–003 validated | Planned |
| G4 — Storage and queries | DR-004–006 validated | Planned |
| G5 — Verification | Checker complete, full functional run | Planned |
| G6 — Cabinet trials | Load and endurance on the cabinet hardware, when the cabinet is delivered | Conditional |
| G7 — Handover | Final regression, release and documents | Planned |
