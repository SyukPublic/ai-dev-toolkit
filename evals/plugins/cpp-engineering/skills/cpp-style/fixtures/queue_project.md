### CONTRIBUTING.md (excerpt)

- C++17 with GCC 9 and MSVC 2019. The library is linked into customers' firmware; the standard does
  not move before 2028.
- Built with `-fno-exceptions -fno-rtti`. Functions that can fail return `Status` and write their
  result to a pointer, last in the parameter list.
- Functions and variables are `camelCase`, data members have the prefix `m_`, constants are
  `ALL_CAPS`.

### src/base/status.h

```cpp
#pragma once

enum class StatusCode { Ok, InvalidArgument, NotFound, Full };

class Status {
 public:
  Status() = default;
  Status(StatusCode code, const char* message) : m_code(code), m_message(message) {}

  static Status ok() { return Status(); }
  bool isOk() const { return m_code == StatusCode::Ok; }
  StatusCode code() const { return m_code; }
  const char* message() const { return m_message; }

 private:
  StatusCode m_code = StatusCode::Ok;
  const char* m_message = "";
};
```

### src/queue/job_queue.h

```cpp
#pragma once

#include <cstddef>
#include <deque>
#include <string>

#include "base/status.h"

struct Job {
  std::string name;
  int priority = 0;
};

class JobQueue {
 public:
  static constexpr std::size_t MAX_JOBS = 64;

  Status push(Job job);
  Status pop(Job* outJob);
  std::size_t size() const { return m_jobs.size(); }

 private:
  std::deque<Job> m_jobs;
};
```
