#pragma once
#include <cstdint>
#include <unordered_map>

namespace mirror {

struct Session {
  std::uint16_t target_port;
};

// Not thread-safe.
class SessionTable {
 public:
  void Add(std::uint32_t source_ip, Session session) { sessions_[source_ip] = session; }
  void Remove(std::uint32_t source_ip) { sessions_.erase(source_ip); }
  const Session* Find(std::uint32_t source_ip) const {
    auto it = sessions_.find(source_ip);
    return it == sessions_.end() ? nullptr : &it->second;
  }

 private:
  std::unordered_map<std::uint32_t, Session> sessions_;
};

}  // namespace mirror
