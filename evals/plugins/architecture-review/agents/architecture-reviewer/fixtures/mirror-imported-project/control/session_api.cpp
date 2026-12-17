#include <cstdint>
#include "dataplane/command_ring.h"

namespace mirror {

bool HandleAddSession(unsigned worker, std::uint32_t source_ip, std::uint16_t target_port) {
  return SendCommand(worker, {Command::Kind::kAdd, source_ip, target_port});
}

}  // namespace mirror
