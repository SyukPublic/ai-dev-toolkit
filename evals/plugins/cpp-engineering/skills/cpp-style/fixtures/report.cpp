#include <algorithm>
#include <format>
#include <map>
#include <print>
#include <ranges>
#include <string>
#include <string_view>
#include <vector>

std::vector<std::string> Report(const std::vector<std::string>& hosts,
                                const std::vector<int>& errors,
                                const std::map<std::string, int>& limits) {
  std::vector<std::string> lines;
  for (const auto& [host, count] : std::views::zip(hosts, errors)) {
    if (host.starts_with("test-") || host.contains(".local")) {
      continue;
    }
    const int limit = limits.contains(host) ? limits.at(host) : 0;
    lines.push_back(std::format("{:<20} {:>6} of {}", host, count, limit));
  }
  std::ranges::sort(lines);
  return lines | std::views::filter([](std::string_view line) { return !line.empty(); }) |
         std::ranges::to<std::vector>();
}

void Print(const std::vector<std::string>& lines) {
  for (const std::string& line : lines) {
    std::println("{}", line);
  }
}
