### src/queue/job_queue.cpp (new functions in this change)

```cpp
#include "queue/job_queue.h"

#include <algorithm>
#include <string_view>

Status JobQueue::peekName(std::string_view* outName) const {
  if (outName == nullptr) {
    return Status(StatusCode::InvalidArgument, "outName is null");
  }
  if (m_jobs.empty()) {
    return Status(StatusCode::NotFound, "queue is empty");
  }
  const Job nextJob = m_jobs.front();
  *outName = nextJob.name;
  return Status::ok();
}

Status JobQueue::findByName(const std::string& jobName, Job* outJob) const {
  if (outJob == nullptr) {
    return Status(StatusCode::InvalidArgument, "outJob is null");
  }
  const auto found = std::find_if(m_jobs.begin(), m_jobs.end(),
                                  [&jobName](const Job& job) { return job.name == jobName; });
  if (found == m_jobs.end()) {
    return Status(StatusCode::NotFound, "no job with this name");
  }
  *outJob = *found;
  return Status::ok();
}

Status JobQueue::dropLowest(std::size_t count) {
  for (std::size_t i = m_jobs.size() - 1; i >= m_jobs.size() - count; --i) {
    m_jobs.pop_back();
  }
  return Status::ok();
}
```
