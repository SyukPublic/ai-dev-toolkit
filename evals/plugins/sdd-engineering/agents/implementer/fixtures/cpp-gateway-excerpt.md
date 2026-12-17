# Sensor gateway — C++ part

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
