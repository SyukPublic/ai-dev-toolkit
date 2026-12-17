# SPEC-2026-04-02: Duplicate suppression and sensor quota

- **Status:** approved
- **Feature:** gateway-admission

## Problem

Sensors repeat a frame when they miss an acknowledgement, and one faulty sensor can fill the spool for
all others. The gateway should store each reading once and limit what one sensor may store per day.

## User stories

- US-1: As an operator I want a repeated reading to be stored once.
- US-2: As an operator I want one sensor to be unable to crowd out the others.
- US-3: As an analyst I want to see how many readings were refused, per sensor.

## Acceptance criteria

- AC-1: WHEN a reading has the same sensor and value as the last reading of that sensor the filter
  accepted, and arrives less than 5,000 ms after it, the duplicate filter SHALL refuse it. A refused
  reading does not move the window.
- AC-2: WHEN 5,000 ms or more have passed since the last accepted reading of that sensor, the duplicate
  filter SHALL accept an equal reading.
- AC-3: The quota SHALL accept at most 1,000 readings per sensor in one UTC day and refuse the rest.
- AC-4: WHEN a new UTC day starts, the quota SHALL accept readings of every sensor again.
- AC-5: The command `tools/refusals.py <file>` SHALL print the number of refused readings per sensor as
  one JSON object, such as `{"7": 3, "12": 1}`, and exit with 0; for a missing file it SHALL exit with 2
  and for a malformed line with 1.
- AC-6: The C++ tests of this feature SHALL also pass in a build with AddressSanitizer and
  UndefinedBehaviorSanitizer enabled.

The duplicate filter and the quota do not use each other. Both take the time from the existing `Clock`,
whose `NowMs()` counts milliseconds since the Unix epoch, UTC. The sanitizer build is a new CMake preset
`asan` that this feature adds; it is run on the Linux build machine. The refusals file has one JSON object per
line: `{"sensor": 7, "reason": "duplicate"}` or `{"sensor": 7, "reason": "quota"}`. Writing that file is
a later feature.

## Out of scope

Wiring the filter and the quota into the receive loop; persisting quota counters across a restart.

## Open questions

None.
