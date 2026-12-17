#pragma once
#include "core/session_table.h"

namespace mirror {

class Worker {
 public:
  void Run();
  SessionTable& sessions() { return sessions_; }

 private:
  SessionTable sessions_;
};

Worker& WorkerAt(unsigned index);

}  // namespace mirror
