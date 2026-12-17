#include <cstdint>
#include <cstdio>
#include <cstring>
#include <format>
#include <mutex>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace gateway {

struct Session {
  std::string user;
  std::uint64_t bytes = 0;
  bool persistent = false;
  bool read_only = false;
};

class LineBuffer {
 public:
  explicit LineBuffer(std::size_t size) : data_(new char[size]), size_(size) {}
  ~LineBuffer() { delete[] data_; }

  char* data() { return data_; }
  std::size_t size() const { return size_; }

 private:
  char* data_;
  std::size_t size_;
};

// The log is opened through the C library because the rotation tool shares the handle.
std::FILE* OpenLog(const std::string& path) {
  std::FILE* log = std::fopen(path.c_str(), "ab");
  if (log == nullptr) {
    throw std::runtime_error("cannot open session log '" + path + "'");
  }
  return log;
}

class SessionRegistry {
 public:
  explicit SessionRegistry(std::string log_path) : log_path_(std::move(log_path)) {}

  void Add(const std::string& user, bool persistent, bool read_only) {
    const std::scoped_lock lock(mutex_);
    sessions_.push_back({user, 0, persistent, read_only});
  }

  std::string_view Label(const Session& session) const {
    const std::string label = std::format("{}:{}", session.user, session.bytes);
    return label;
  }

  void RemoveIdle() {
    const std::scoped_lock lock(mutex_);
    for (auto it = sessions_.begin(); it != sessions_.end(); ++it) {
      if (it->bytes == 0 && !it->persistent) {
        sessions_.erase(it);
      }
    }
  }

  void StartFlusher() {
    flusher_ = std::jthread([this](std::stop_token stop) {
      while (!stop.stop_requested()) {
        Flush();
        std::this_thread::sleep_for(std::chrono::seconds{1});
      }
    });
  }

  void Flush() {
    try {
      std::FILE* log = OpenLog(log_path_);
      for (const Session& session : sessions_) {
        const std::string line = session.user + "\n";
        std::fwrite(line.data(), 1, line.size(), log);
      }
      std::fclose(log);
    } catch (...) {
    }
  }

 private:
  std::jthread flusher_;
  std::mutex mutex_;
  std::vector<Session> sessions_;
  std::string log_path_;
};

// Called by the C plugin host. An exception must not reach it.
extern "C" int gateway_flush_sessions(SessionRegistry* registry) {
  try {
    registry->Flush();
    return 0;
  } catch (...) {
    return -1;
  }
}

}  // namespace gateway
