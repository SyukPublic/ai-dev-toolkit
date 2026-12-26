#pragma once

#include <condition_variable>
#include <cstddef>
#include <deque>
#include <mutex>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>

// A text file with one line per event of a session. append() may be called from any thread; a
// thread of the log writes the file. open() and close() are called by the owner.
class SessionLog {
public:
    explicit SessionLog(std::size_t capacity) : capacity_(capacity) {}
    ~SessionLog();
    SessionLog(const SessionLog&) = delete;
    SessionLog& operator=(const SessionLog&) = delete;

    [[nodiscard]] std::error_code open(const char* path);
    // false when the log is not open, or when the queue is full: the entry is then counted as refused.
    bool append(std::string_view entry);
    std::error_code close();

private:
    void run();

    const std::size_t capacity_;
    int fd_ = -1;
    std::size_t written_ = 0uz;

    std::mutex mutex_;
    std::condition_variable changed_;
    std::deque<std::string> queue_;
    std::size_t refused_ = 0uz;
    bool accepting_ = false;

    std::thread writer_;
};
