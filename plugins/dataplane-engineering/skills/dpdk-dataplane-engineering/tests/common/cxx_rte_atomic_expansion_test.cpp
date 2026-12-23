// What RTE_ATOMIC(T) is in C++ on this install (datapath-code.md, "What RTE_ATOMIC(T) is"), pinned
// at compile time. Plain T without enable_stdatomic on 25.11 and 26.11, so `++` on such a field is a
// plain read-modify-write. With enable_stdatomic, 25.11.x has no C++ branch: g++ does not compile
// rte_stdatomic.h at all (tests/run.sh reports this file N/A there), and clang++ in C++20 takes
// _Atomic(T) as a C11 extension. 26.11 with enable_stdatomic has a C++ branch giving T: read in its
// header, not built here.
#include <cstdint>
#include <cstdio>
#include <type_traits>

#include <rte_stdatomic.h>
#include <rte_version.h>

struct Counters {
    RTE_ATOMIC(std::uint64_t) rx;
};

#if defined(RTE_ENABLE_STDATOMIC) && RTE_VERSION < RTE_VERSION_NUM(26, 11, 0, 0)
static_assert(!std::is_same_v<decltype(Counters::rx), std::uint64_t>,
              "25.11 with enable_stdatomic: _Atomic(T), a C11 extension in C++");
static const char* const kWhat = "_Atomic(T), a C11 extension of this compiler: ++ is an atomic read-modify-write";
#else
static_assert(std::is_same_v<decltype(Counters::rx), std::uint64_t>, "RTE_ATOMIC(T) is plain T in C++");
static const char* const kWhat = "T: ++ is a plain read-modify-write, a data race with a live reader";
#endif

int main()
{
    std::printf("C++: RTE_ATOMIC(std::uint64_t) is %s\n", kWhat);
    return 0;
}
