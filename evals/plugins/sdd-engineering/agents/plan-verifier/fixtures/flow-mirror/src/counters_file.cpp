#include "counters_file.hpp"

#include <cerrno>
#include <format>
#include <string>
#include <string_view>
#include <utility>

#include <fcntl.h>
#include <unistd.h>

namespace {

std::error_code lastError() noexcept
{
    return {errno, std::generic_category()};
}

class OutputFile {
public:
    explicit OutputFile(const char* path) noexcept
        : m_fd(::open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644))
    {
    }
    ~OutputFile()
    {
        if (m_fd >= 0)
            ::close(m_fd);
    }
    OutputFile(const OutputFile&) = delete;
    OutputFile& operator=(const OutputFile&) = delete;

    bool isOpen() const noexcept { return m_fd >= 0; }

    std::error_code write(std::string_view text) noexcept
    {
        while (!text.empty()) {
            const ssize_t n = ::write(m_fd, text.data(), text.size());
            if (n < 0) {
                if (errno == EINTR)
                    continue;
                return lastError();
            }
            text.remove_prefix(static_cast<std::size_t>(n));
        }
        return {};
    }

    std::error_code close() noexcept
    {
        return ::close(std::exchange(m_fd, -1)) == 0 ? std::error_code{} : lastError();
    }

private:
    int m_fd;
};

}  // namespace

std::error_code writeCounters(const char* path, std::uint32_t every, const ForwardStats& forward,
                              const MirrorStats& mirror)
{
    const std::string text = std::format(
        "{{\"every\": {}, \"received\": {}, \"forwarded\": {}, \"dropped\": {}, \"mirrored\": {}, "
        "\"mirror_lost\": {}, \"mirror_sent\": {}, \"mirror_dropped\": {}}}\n",
        every, forward.received.get(), forward.forwarded.get(), forward.dropped.get(), forward.mirrored.get(),
        forward.mirrorLost.get(), mirror.sent.get(), mirror.dropped.get());
    OutputFile file(path);
    if (!file.isOpen())
        return lastError();
    if (const std::error_code error = file.write(text))
        return error;
    return file.close();
}
