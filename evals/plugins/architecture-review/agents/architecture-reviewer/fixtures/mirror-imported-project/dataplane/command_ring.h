#pragma once
#include <cstdint>

namespace mirror {

struct Command {
  enum class Kind { kAdd, kRemove } kind;
  std::uint32_t source_ip;
  std::uint16_t target_port;
};

// One producer (the control thread), one consumer (the worker).
bool SendCommand(unsigned worker, const Command& command);
bool ReceiveCommand(unsigned worker, Command* command);

}  // namespace mirror
