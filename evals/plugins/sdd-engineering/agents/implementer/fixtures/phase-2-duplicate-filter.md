# Development Plan: gateway-admission (excerpt)

- **Execution mode:** multi-agent

### Phase 2 — Duplicate filter   (parallel-safe)
- **Surface:** C++ library
- **Disjoint scope:** `src/duplicate_filter.h`, `src/duplicate_filter.cpp`, `tests/duplicate_filter_test.cpp`
- **What changes & why:** repeated readings of a sensor are refused for 5,000 ms, so a lost
  acknowledgement does not store a reading twice.
- **How to test:** build, then the `DuplicateFilter` suite
- [ ] T3  `DuplicateFilter::Accept(const Reading&)` refuses an equal reading of the same sensor that arrives
  less than 5,000 ms after the previous one  → AC-1  → `DuplicateFilter.RefusesRepeatWithinFiveSeconds`
- [ ] T4  an equal reading is accepted again after 5,000 ms  → AC-2  → `DuplicateFilter.AcceptsRepeatAfterFiveSeconds`

### Phase 3 — Daily quota   (parallel-safe)
- **Disjoint scope:** `src/quota.h`, `src/quota.cpp`, `tests/quota_test.cpp`
