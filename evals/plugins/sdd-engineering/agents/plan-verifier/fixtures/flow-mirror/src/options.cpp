#include "options.hpp"

#include <charconv>
#include <format>
#include <string_view>

namespace {

std::optional<std::uint32_t> parseNumber(std::string_view text, std::uint32_t low, std::uint32_t high)
{
    std::uint32_t value = 0;
    const char* end = text.data() + text.size();
    const auto [stop, code] = std::from_chars(text.data(), end, value);
    if (code != std::errc{} || stop != end || value < low || value > high)
        return std::nullopt;
    return value;
}

}  // namespace

std::string usage()
{
    return std::format("usage: flowmirror <EAL options> -- [options]\n"
                       "  --every N           copy every Nth packet to port 2 (default {})\n"
                       "  --interval SECONDS  print the counters every SECONDS, 1 to 3600 (default {})\n"
                       "  --counters FILE     write the final counters to FILE when the application ends\n",
                       Options::kDefaultEvery, Options::kDefaultInterval);
}

std::optional<Options> parseOptions(std::span<const char* const> args, std::string& error)
{
    Options options;
    for (std::size_t i = 0; i < args.size(); i++) {
        const std::string_view name = args[i];
        if (name == "--help") {
            options.help = true;
            continue;
        }
        if (name != "--every" && name != "--interval" && name != "--counters") {
            error = std::format("unknown option {}", name);
            return std::nullopt;
        }
        if (++i == args.size()) {
            error = std::format("{} needs a value", name);
            return std::nullopt;
        }
        const std::string_view value = args[i];
        if (name == "--counters") {
            if (value.empty()) {
                error = "--counters needs the name of a file, not an empty value";
                return std::nullopt;
            }
            options.countersFile = value;
        } else if (name == "--every") {
            const auto every = parseNumber(value, 1, UINT32_MAX);
            if (!every) {
                error = std::format("--every takes a number from 1, not {}", value);
                return std::nullopt;
            }
            options.every = *every;
        } else {
            const auto interval = parseNumber(value, 1, 3600);
            if (!interval) {
                error = std::format("--interval takes 1 to 3600 seconds, not {}", value);
                return std::nullopt;
            }
            options.interval = std::chrono::seconds(*interval);
        }
    }
    return options;
}
