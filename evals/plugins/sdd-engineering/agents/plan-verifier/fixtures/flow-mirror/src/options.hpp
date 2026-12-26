#pragma once

#include <chrono>
#include <cstdint>
#include <optional>
#include <span>
#include <string>

struct Options {
    static constexpr std::uint32_t kDefaultEvery = 100;
    static constexpr std::uint32_t kDefaultInterval = 2;

    std::uint32_t every = kDefaultEvery;
    std::chrono::seconds interval{kDefaultInterval};
    std::string countersFile;  // empty: the option was not given
    bool help = false;
};

std::string usage();
// Reads the options after the program name. Without a value: `error` says what is wrong.
std::optional<Options> parseOptions(std::span<const char* const> args, std::string& error);
