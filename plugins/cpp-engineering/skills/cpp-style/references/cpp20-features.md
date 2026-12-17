# C++20 features: when to use them, and their traps

Defaults for a project that has not decided otherwise. IDs are C++ Core Guidelines rules. A new
feature has to make the code clearer; "modern" is not a reason.

## Contents

- [Concepts](#concepts)
- [Ranges and views](#ranges-and-views)
- [span](#span)
- [std::format](#stdformat)
- [Smaller features worth using](#smaller-features-worth-using)
- [Threads](#threads)
- [Coroutines](#coroutines)
- [Modules](#modules)
- [Language changes that break older code](#language-changes-that-break-older-code)
- [C++23 features that look like C++20](#c23-features-that-look-like-c20)
- [Library support](#library-support)

## Concepts

- Constrain every template parameter (T.10). Take a standard concept first: `std::integral`,
  `std::invocable`, `std::same_as`, `std::ranges::input_range` (T.11).
- The short form for one type and one concept; `requires` for anything longer (T.13).
- Write your own concept only if it has a meaning you can name and more than one use. A concept for
  one member function is a `requires` clause (T.20).
- No `std::enable_if` in new C++20 code. Choose between implementations with `if constexpr` or with
  constrained overloads.

```cpp
template <std::ranges::input_range Range>
  requires std::convertible_to<std::ranges::range_reference_t<Range>,
                               std::string_view>
std::string Join(Range&& parts, std::string_view separator) {
  std::string result;
  bool first = true;
  for (std::string_view part : parts) {
    if (!std::exchange(first, false)) {
      result += separator;
    }
    result += part;
  }
  return result;
}

template <std::integral T>
[[nodiscard]] constexpr bool IsPowerOfTwo(T value) {
  return value > 0 && (value & (value - 1)) == 0;
}
static_assert(IsPowerOfTwo(64));
```

- A function that takes a callable and calls it at once is a constrained template. Use
  `std::function` only to store a callable, or to keep a definition out of a header.

## Ranges and views

Use the algorithms from `std::ranges` freely. They take the container itself and a projection:

```cpp
struct Session {
  std::string user;
  int bytes = 0;
};

void SortByTraffic(std::vector<Session>& sessions) {
  std::ranges::sort(sessions, std::ranges::greater{}, &Session::bytes);
}
```

Views are lazy and they borrow. Rules for them:

- About three steps, then give the parts names. A loop with two conditions is often clearer than a
  pipeline.
- Do not return a view of a local container. A view of an lvalue refers to it; a view of a temporary
  container takes it over (`std::ranges::owning_view`), which is safe but surprising.
- A pipeline that is stored and used later sees later changes of its source, or a dangling source. Use
  it where you build it.
- `views::filter` caches its first element. So it cannot be iterated when `const`, two threads must
  not share it, and changing an element so that it no longer matches is undefined behaviour.
- `filter` after `transform` calls the transformation twice for each element that passes. Filter
  first, or write a loop.
- C++20 has no `ranges::to`. Collect like this:

```cpp
std::vector<std::string> ActiveUsers(const std::vector<Session>& sessions) {
  std::vector<std::string> users;
  users.reserve(sessions.size());
  for (const Session& session : sessions) {
    if (session.bytes > 0) {
      users.push_back(session.user);
    }
  }
  return users;
}

std::vector<int> NonZeroTraffic(const std::vector<Session>& sessions) {
  auto active = sessions | std::views::filter([](const Session& session) {
                  return session.bytes > 0;
                });
  std::vector<int> result;
  std::ranges::transform(active, std::back_inserter(result), &Session::bytes);
  return result;
}
```

## span

- `std::span<const T>` for "some elements in a row", whoever owns them (R.14). `std::span<T>` if the
  function writes into them.
- It borrows: the rules for `string_view` apply.
- No bounds check: `operator[]` and `subspan` outside the range are undefined behaviour, and
  `span::at` comes only with C++26. Check the size before you read untrusted input.
- It does not convert between element types. For bytes use `std::as_bytes`, and `std::bit_cast` or
  `memcpy` to read a value out of them, never `reinterpret_cast` to a `struct`:

```cpp
[[nodiscard]] std::optional<std::uint32_t> ReadU32(
    std::span<const std::byte> data, std::size_t offset) {
  std::array<std::byte, sizeof(std::uint32_t)> raw{};
  if (offset > data.size() || data.size() - offset < raw.size()) {
    return std::nullopt;
  }
  std::ranges::copy(data.subspan(offset, raw.size()), raw.begin());
  return std::bit_cast<std::uint32_t>(raw);  // Host byte order.
}
```

## std::format

- The format string is checked at compile time, so it must be a constant. For one that is only known
  at run time, use `std::vformat` with `std::make_format_args`; it throws `std::format_error`. Never
  pass untrusted text as the format string.
- C++20 has no `std::print`: `std::cout << std::format("{}\n", value)`.
- C++20 cannot format a whole container.
- For your own type, specialize `std::formatter` and inherit the parsing:

```cpp
struct Endpoint {
  std::string host;
  int port = 0;
};

template <>
struct std::formatter<Endpoint> : std::formatter<std::string> {
  auto format(const Endpoint& endpoint, std::format_context& context) const {
    return std::formatter<std::string>::format(
        std::format("{}:{}", endpoint.host, endpoint.port), context);
  }
};
```

`format` must be `const`, or the code fails to compile with some library versions.

A project that has `fmt` or a logging library with its own formatting keeps using it.

## Smaller features worth using

| Feature | Instead of |
| --- | --- |
| `operator<=>` and `operator==` with `= default` | six hand-written comparisons |
| designated initializers for option `struct`s | positional `{5, true, false}` |
| `map.contains(key)`, `text.starts_with("x")` | `find() != end()`, `rfind("x", 0) == 0` |
| `std::erase_if(container, predicate)` | the erase-remove idiom |
| `std::bit_cast`, `std::popcount`, `std::has_single_bit`, `std::endian` | unions, `memcpy` by hand, bit tricks |
| `std::source_location::current()` as a default argument | `__FILE__` and `__LINE__` macros |
| `std::chrono` calendar types | `struct tm` arithmetic |
| `using enum` inside a `switch` | repeating the enum name |
| `std::midpoint`, `std::lerp`, `std::numbers::pi` | `(a + b) / 2`, `M_PI` |
| `std::make_unique_for_overwrite<T[]>(n)` | zeroing a buffer that is filled at once |

## Threads

```cpp
class Heartbeat {
 public:
  explicit Heartbeat(std::function<void()> send)
      : worker_([send = std::move(send)](const std::stop_token& stop) {
          std::mutex mutex;
          std::condition_variable_any wake;
          while (!stop.stop_requested()) {
            send();
            std::unique_lock lock(mutex);
            wake.wait_for(lock, stop, std::chrono::seconds{1},
                          [] { return false; });
          }
        }) {}

 private:
  std::jthread worker_;  // Last member: it is stopped and joined first.
};
```

- `std::jthread` requests a stop and joins in its destructor. A `std::thread` that is still joinable
  there ends the program.
- Members are destroyed in reverse order. Declare the thread **after** everything it uses.
- `condition_variable_any::wait` with a `stop_token` wakes up when a stop is requested. A
  `sleep_for` does not.
- Wait with a predicate, always (CP.42).
- One mutex per set of data that changes together. A class with a mutex says in a comment what it
  protects. Several mutexes: one `std::scoped_lock` for all of them (CP.21).
- `std::latch`, `std::barrier`, `std::counting_semaphore` and `atomic::wait` replace most hand-written
  condition variables.
- Atomic operations default to `seq_cst`. Use a weaker order only where a measurement asks for it, and
  write down the pairing. A counter that nothing else depends on may be `relaxed`.
- Pass data to a thread by value or by move (CP.31).

## Coroutines

C++20 has the language part and no library: no `task`, no `generator`. Do not write your own promise
type for one function. Use the coroutine library the project has; otherwise a callback, a future, or
an ordinary loop.

If the project uses them:

- Parameters by value, not by reference: the caller's temporaries are gone after the first suspension
  (CP.53).
- No capturing lambda as a coroutine: the captures die with the lambda object (CP.51).
- No lock held across `co_await` (CP.52).

## Modules

Not without a project decision. Compilers support the language part, but build systems, package
managers and analysis tools still differ, and a library that mixes `import` and `#include` is hard to
build elsewhere. Headers are the default. If the project uses modules, follow its module layout.

## Language changes that break older code

Check these when you raise a project from C++17:

- `u8"..."` is a `const char8_t[]` and no longer converts to `const char*`.
- A class with any user-declared constructor, even `= default` or `= delete`, is not an aggregate:
  `T{1, 2}` stops compiling.
- `operator==` is also tried with swapped arguments. A one-sided or non-`const` `operator==` can become
  ambiguous. Make it `const`, or a symmetric `friend`.
- `[=]` that captures `this` implicitly is deprecated: write `[=, this]` or name the captures.
- Compound assignment and `++` on a `volatile` variable are deprecated.
- `requires`, `concept`, `co_await`, `co_return`, `co_yield`, `consteval`, `constinit` and `char8_t` are
  keywords.
- Removed from the library: `std::result_of` (use `std::invoke_result`) and `construct`, `destroy` and
  `rebind` of `std::allocator`. `std::is_pod` is deprecated.

## C++23 features that look like C++20

Library: `<expected>`, `<print>`, `<generator>`, `<mdspan>`, `<flat_map>`, `<flat_set>`, `<stacktrace>`,
`<spanstream>`, `ranges::to`, `ranges::contains`, `ranges::starts_with`, `ranges::fold_left`,
`views::zip`, `views::enumerate`, `views::adjacent`, `views::chunk`, `views::slide`, `views::stride`,
`views::join_with`, `views::cartesian_product`, `views::repeat`, `views::as_const`, `views::as_rvalue`,
`string::contains`, `string::resize_and_overwrite`, `optional::and_then`, `optional::transform`,
`optional::or_else`, `std::to_underlying`, `std::unreachable`, `std::byteswap`, `std::invoke_r`,
`std::out_ptr`, `std::move_only_function`, formatting of containers.

Language: deducing `this`, `if consteval`, the `uz` suffix, `[[assume]]`, `static operator()`,
`operator[]` with several arguments, `auto(x)`, `#warning`, `#elifdef`, temporaries in a range-`for`
that live as long as the loop.

GCC 14 and Clang 18 accept `if consteval`, `1uz`, `[[assume]]` and `static operator()` in C++20 mode, and
GCC 14 also deducing `this`. Compile with `-std=c++20`, not `-std=gnu++20`, and with `-pedantic-errors`
to see most of them. A build with another compiler shows the rest.

## Library support

The language standard in the build file does not say what the library has. First version with the
feature, from the status pages of the two libraries (read in December 2026):

| Feature | libstdc++ (GCC) | libc++ (LLVM) |
| --- | --- | --- |
| `std::span` | 10 | 7 |
| ranges | 10 | 15 |
| `std::format` | 13 | 14 (its feature-test macro is set from 19) |
| `std::jthread`, `std::stop_token` | 10 | 20 (from 18 with `-fexperimental-library`) |
| `latch`, `barrier`, semaphores, `atomic::wait` | 11 | 11 |
| `std::source_location` | 11 | 16 |
| `std::bit_cast` | 11 | 14 |
| `std::atomic<std::shared_ptr<T>>` | 12 | no |
| `std::chrono` time zones | 14 | partly |

Compiler part, Clang: parenthesized initialization of aggregates from 16, deduction of template
arguments for aggregates from 17.

Test for a library feature with its macro from `<version>`, for example `__cpp_lib_jthread`, not with
the compiler version. Clang on Linux normally uses libstdc++: then its column counts.
