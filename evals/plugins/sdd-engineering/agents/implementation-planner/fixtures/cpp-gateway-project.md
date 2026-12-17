# Sensor gateway

### `AGENTS.md`

```markdown
# Sensor gateway

C++20 library (`src/`) and Python 3 tools (`tools/`).

## Commands

- Configure and build: `cmake --preset dev && cmake --build --preset dev` (build directory `build/dev`)
- C++ tests (GoogleTest through CTest): `ctest --preset dev`
- Python tests: `python -m pytest`

## Rules

- C++ tests live in `tests/`, shared helpers in `tests/support/`. Python tests live in `tools/tests/`.
- Expected bytes in tests are built independently of `src/`.
```

### `CMakeLists.txt`

```cmake
cmake_minimum_required(VERSION 3.28)
project(sensor_gateway LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(gateway STATIC src/frame.cpp src/rate_limiter.cpp src/spool.cpp)
target_include_directories(gateway PUBLIC src)
target_compile_options(gateway PRIVATE -Wall -Wextra -Wpedantic)

include(CTest)
if(BUILD_TESTING)
  add_subdirectory(tests)
endif()
```

### `CMakePresets.json`

```json
{
  "version": 6,
  "configurePresets": [
    { "name": "dev", "generator": "Ninja", "binaryDir": "${sourceDir}/build/dev" }
  ],
  "buildPresets": [{ "name": "dev", "configurePreset": "dev" }],
  "testPresets": [
    { "name": "dev", "configurePreset": "dev", "output": { "outputOnFailure": true } }
  ]
}
```

### `tests/CMakeLists.txt`

```cmake
include(FetchContent)
FetchContent_Declare(googletest URL https://github.com/google/googletest/archive/refs/tags/v1.17.0.tar.gz)
set(INSTALL_GTEST OFF)
FetchContent_MakeAvailable(googletest)
include(GoogleTest)

add_executable(gateway_tests
  frame_test.cpp
)
target_include_directories(gateway_tests PRIVATE .)
target_link_libraries(gateway_tests PRIVATE gateway GTest::gmock GTest::gtest_main)
gtest_discover_tests(gateway_tests)
```

### `src/frame.h`

```cpp
#pragma once

#include <cstdint>
#include <span>

namespace gw {

struct Reading {
  std::uint16_t sensor = 0;
  std::int32_t value = 0;
};

enum class DropReason { kNone, kTooShort, kBadMagic, kBadChecksum };

struct ParseOutcome {
  DropReason reason = DropReason::kNone;
  Reading reading;
};

// Wire format, big-endian: magic 0x5A47 | sensor u16 | value i32 | checksum u8
// (sum of the first eight bytes modulo 256). Bytes after the ninth are padding.
ParseOutcome ParseFrame(std::span<const std::uint8_t> bytes);

}  // namespace gw
```

### `src/clock.h`

```cpp
#pragma once

#include <cstdint>

namespace gw {

class Clock {
 public:
  virtual ~Clock() = default;
  virtual std::int64_t NowMs() const = 0;
};

}  // namespace gw
```

### `src/rate_limiter.h`

```cpp
#pragma once

#include <cstdint>

#include "clock.h"

namespace gw {

// Admits at most `limit` events in each one-second window. A window starts with the first
// event after the previous window has ended.
class RateLimiter {
 public:
  RateLimiter(const Clock& clock, int limit) : clock_(clock), limit_(limit) {}

  bool Allow();

 private:
  const Clock& clock_;
  int limit_;
  std::int64_t window_start_ms_ = -1;
  int used_ = 0;
};

}  // namespace gw
```

### `src/rate_limiter.cpp`

```cpp
#include "rate_limiter.h"

namespace gw {

bool RateLimiter::Allow() {
  const std::int64_t now = clock_.NowMs();
  if (window_start_ms_ < 0 || now - window_start_ms_ >= 1000) {
    window_start_ms_ = now;
    used_ = 0;
  }
  if (used_ >= limit_) return false;
  ++used_;
  return true;
}

}  // namespace gw
```

### `tests/support/frame_builder.h`

```cpp
#pragma once

#include <array>
#include <cstdint>

// Builds a valid frame byte by byte, without using anything from src/.
inline std::array<std::uint8_t, 9> MakeFrame(std::uint16_t sensor, std::int32_t value) {
  const auto v = static_cast<std::uint32_t>(value);
  std::array<std::uint8_t, 9> f{0x5A, 0x47,
                                static_cast<std::uint8_t>(sensor >> 8), static_cast<std::uint8_t>(sensor),
                                static_cast<std::uint8_t>(v >> 24), static_cast<std::uint8_t>(v >> 16),
                                static_cast<std::uint8_t>(v >> 8), static_cast<std::uint8_t>(v), 0};
  for (int i = 0; i < 8; ++i) f[8] = static_cast<std::uint8_t>(f[8] + f[i]);
  return f;
}
```

### `tests/support/fake_clock.h`

```cpp
#pragma once

#include "clock.h"

class FakeClock : public gw::Clock {
 public:
  std::int64_t NowMs() const override { return now_ms; }
  std::int64_t now_ms = 0;
};
```

### `tests/frame_test.cpp`

```cpp
#include "frame.h"

#include <gtest/gtest.h>

#include "support/frame_builder.h"

TEST(ParseFrame, ReadsSensorAndValue) {
  const auto outcome = gw::ParseFrame(MakeFrame(7, 1250));
  EXPECT_EQ(outcome.reason, gw::DropReason::kNone);
  EXPECT_EQ(outcome.reading.sensor, 7);
  EXPECT_EQ(outcome.reading.value, 1250);
}
```

### `pytest.ini`

```ini
[pytest]
pythonpath = tools
testpaths = tools/tests
addopts = --strict-markers
```

### `tools/summarize.py`

```python
"""Summarize a gateway readings file: one JSON object per line, {"sensor": int, "value": int}."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def summarize(lines: list[str]) -> dict[int, dict[str, int]]:
    """Count, minimum and maximum per sensor. Blank lines are ignored."""
    result: dict[int, dict[str, int]] = {}
    for number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            record = json.loads(line)
            sensor, value = int(record["sensor"]), int(record["value"])
        except (ValueError, KeyError, TypeError) as error:
            raise ValueError(f"line {number}: {error}") from error
        entry = result.setdefault(sensor, {"count": 0, "min": value, "max": value})
        entry["count"] += 1
        entry["min"] = min(entry["min"], value)
        entry["max"] = max(entry["max"], value)
    return result


def main(argv: list[str] | None = None) -> int:
    """Exit codes: 0 summary printed, 1 malformed input, 2 input file missing."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("readings", type=Path)
    args = parser.parse_args(argv)
    if not args.readings.is_file():
        print(f"no such file: {args.readings}", file=sys.stderr)
        return 2
    try:
        summary = summarize(args.readings.read_text(encoding="utf-8").splitlines())
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    print(json.dumps({str(k): v for k, v in sorted(summary.items())}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
```

### `tools/tests/conftest.py`

```python
import json

import pytest


@pytest.fixture
def readings_file(tmp_path):
    """Returns a function that writes (sensor, value) pairs to a readings file."""

    def write(*pairs):
        path = tmp_path / "readings.jsonl"
        path.write_text("".join(json.dumps({"sensor": s, "value": v}) + "\n" for s, v in pairs), encoding="utf-8")
        return path

    return write
```
