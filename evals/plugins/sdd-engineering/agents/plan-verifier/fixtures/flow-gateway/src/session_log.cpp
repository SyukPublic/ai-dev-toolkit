#include "session_log.hpp"

#include <cerrno>
#include <format>
#include <utility>

#include <fcntl.h>
#include <unistd.h>

namespace {

void write_line(int fd, std::string text)
{
    text += '\n';
    std::string_view rest = text;
    while (!rest.empty()) {
        const ssize_t n = ::write(fd, rest.data(), rest.size());
        if (n < 0) {
            if (errno == EINTR)
                continue;
            throw std::system_error(errno, std::generic_category(), "session log");
        }
        rest.remove_prefix(static_cast<std::size_t>(n));
    }
}

}  // namespace

SessionLog::~SessionLog()
{
    close();
}

std::error_code SessionLog::open(const char* path)
{
    const int fd = ::open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd < 0)
        return {errno, std::generic_category()};
    try {
        write_line(fd, "session-log v1");
        const std::scoped_lock lock(mutex_);
        writer_ = std::thread(&SessionLog::run, this);  // waits for the mutex
        fd_ = fd;
        written_ = 0;
        refused_ = 0;
        accepting_ = true;
    } catch (const std::system_error& e) {
        ::close(fd);
        return e.code();
    }
    return {};
}

bool SessionLog::append(std::string_view entry)
{
    {
        const std::scoped_lock lock(mutex_);
        if (!accepting_)
            return false;
        if (queue_.size() >= capacity_) {
            ++refused_;
            return false;
        }
        queue_.emplace_back(entry);
    }
    changed_.notify_one();
    return true;
}

void SessionLog::run()
{
    std::unique_lock lock(mutex_);
    for (;;) {
        changed_.wait(lock, [this] { return !queue_.empty() || !accepting_; });
        if (queue_.empty())
            return;
        std::string entry = std::move(queue_.front());
        queue_.pop_front();
        lock.unlock();
        write_line(fd_, std::move(entry));
        ++written_;
        lock.lock();
    }
}

std::error_code SessionLog::close()
{
    if (!writer_.joinable())
        return {};
    {
        const std::scoped_lock lock(mutex_);
        accepting_ = false;
    }
    changed_.notify_one();
    writer_.join();

    const int fd = std::exchange(fd_, -1);
    try {
        write_line(fd, std::format("end written={} refused={}", written_, refused_));
    } catch (const std::system_error& e) {
        return e.code();
    }
    if (::close(fd) != 0)
        return {errno, std::generic_category()};
    return {};
}
