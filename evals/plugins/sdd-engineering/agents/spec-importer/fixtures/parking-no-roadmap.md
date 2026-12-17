# Parking Permit Service — Specification

Version 1.0, accepted by the city's transport office on 2026-01-20. The criteria are final.

## Permits

**PR-01 — Application.** A resident applies for a permit with a licence plate and an address.

- AC-01: An application with a plate and an address inside the zone is accepted.
- AC-02: An application for an address outside the zone is refused with the reason.

**PR-02 — Payment.** A permit becomes valid when the yearly fee is paid.

- AC-03: A paid application becomes a valid permit.
- AC-04: A failed payment leaves the application unpaid and creates no permit.

## Enforcement

**PR-03 — Plate check.** An officer checks a plate and sees whether a valid permit exists.

- AC-05: A plate with a valid permit is shown as permitted.
- AC-06: A plate without one is shown as not permitted.

**PR-04 — Availability.** Officers work all day.

- AC-07: A plate check answers within one second while 200 officers are working.

## Reporting

**PR-05 — Yearly report.** The office publishes the number of permits per zone.

- AC-08: The report counts each permit that was valid during the year exactly once.

## Foundations

**PR-06 — Resident data.** Addresses come from the city register, which the service may only read.

- AC-09: An address is looked up in the register and never stored with the application.
