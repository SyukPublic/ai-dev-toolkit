#include "signals.hpp"

#include <csignal>

#include <pthread.h>

#include "app.hpp"

namespace {

sigset_t stop_signals() noexcept
{
    sigset_t set;
    sigemptyset(&set);
    sigaddset(&set, SIGINT);
    sigaddset(&set, SIGTERM);
    return set;
}

}  // namespace

bool block_stop_signals() noexcept
{
    const sigset_t set = stop_signals();
    return pthread_sigmask(SIG_BLOCK, &set, nullptr) == 0;
}

void wait_for_stop_signal() noexcept
{
    const sigset_t set = stop_signals();
    int sig = 0;
    if (sigwait(&set, &sig) == 0)
        stop_requested.store(true, std::memory_order_relaxed);
}
