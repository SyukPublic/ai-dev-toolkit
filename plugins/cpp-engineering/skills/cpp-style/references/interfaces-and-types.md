# Interfaces, classes and types

Defaults for a project that has not decided otherwise. IDs are C++ Core Guidelines rules. Where a rule
or an example needs C++20 it says so; in a C++17 project leave that part out, as `SKILL.md` says.

## Contents

- [Parameters](#parameters)
- [Return values](#return-values)
- [Strong types instead of look-alike parameters](#strong-types-instead-of-look-alike-parameters)
- [Classes](#classes)
- [Equality and ordering](#equality-and-ordering)
- [const, constexpr, consteval, constinit](#const-constexpr-consteval-constinit)
- [Initialization and auto](#initialization-and-auto)
- [Integers](#integers)
- [Headers](#headers)
- [Comments](#comments)

## Parameters

| The function ... | Parameter |
| --- | --- |
| reads a small value (a number, an enum, a view, a pointer) | `T` |
| reads anything larger | `const T&` |
| reads text and needs no terminating zero | `std::string_view` by value |
| reads contiguous elements | `std::span<const T>` by value (C++20; before it, `const std::vector<T>&` or a pointer and a size) |
| modifies the caller's object | `T&` |
| stores a copy | `T` by value, then `std::move` into the member |
| takes ownership | `std::unique_ptr<T>` by value |
| shares ownership, and really keeps its share | `std::shared_ptr<T>` by value |
| may get nothing, and does not keep it | `const T*` or `T*`, checked before use |
| forwards to another function | `T&&` in a template, with `std::forward` |

- A function that only uses the object takes `T&` or `const T&`, not a smart pointer (F.7, R.30). A
  `const std::shared_ptr<T>&` parameter is right only for a function that may keep a share, but not
  always (R.36); otherwise `const T&` says it better.
- `const` on a by-value parameter means nothing in a declaration. Leave it out of the header.
- A default argument beats a second overload that only fills it in (F.51). Do not put one on a
  virtual function (C.140).
- More than about four parameters: group them into a `struct`. With designated initializers (C++20)
  the call reads like named arguments:

```cpp
struct ConnectOptions {
  std::chrono::milliseconds timeout{500};
  int retries = 3;
  bool keep_alive = false;
};

bool Connect(std::string_view host, const ConnectOptions& options = {});

bool ConnectToGateway() {
  return Connect("gateway.local", {.retries = 5, .keep_alive = true});
}
```

Designated initializers must follow the declaration order of the members. Clang only warns about a
wrong order, GCC rejects it.

## Return values

- Return by value. Copies of a local object are elided or moved; `std::move` in the `return` gets in
  the way (F.48).
- Several results: a `struct` with named members, not `std::pair` or `std::tuple` (F.21).

```cpp
struct Split {
  std::string_view head;
  std::string_view tail;
};

// Both parts refer to `text`: they dangle when its owner is gone, and a
// temporary argument is gone at the end of the caller's statement.
[[nodiscard]] constexpr Split SplitOnce(std::string_view text, char separator) {
  const auto position = text.find(separator);
  if (position == std::string_view::npos) {
    return {text, {}};
  }
  return {text.substr(0, position), text.substr(position + 1)};
}

static_assert(SplitOnce("key=value", '=').tail == "value");
```

- `const T&` as a return type is for a member that lives as long as the object. Say so if the caller
  could keep it.
- "Nothing found" is `std::optional<T>` for a value and `const T*` for an element that stays in a
  container. Not `-1`, not an empty string.
- `[[nodiscard]]` on factories, on pure functions that could be mistaken for a mutation (`empty()`,
  `Normalized()`), and on every result that carries an error. Not on everything.

## Strong types instead of look-alike parameters

`void Mirror(int, int, bool)` compiles with its arguments in any order. Give the meaning a type:

```cpp
enum class Direction { kIngress, kEgress };

struct PortId {
  std::uint16_t value = 0;
  friend bool operator==(const PortId&, const PortId&) = default;
};

void MirrorPort(PortId source, PortId target, Direction direction);
```

The defaulted `==` is C++20; before it, write it out.

Two parameters of one strong type can still be swapped (`source`, `target`); then an options `struct`
is the stronger answer (I.24).

For time use `std::chrono`, for raw bytes `std::byte` or `std::uint8_t` as the project does, for a
closed set of choices an `enum class` instead of a `bool` or a string. In a `switch` over an
`enum class` handle every enumerator and leave `default` out: the compiler then reports a new
enumerator you forgot.

## Classes

- `struct` if every combination of member values is valid, `class` if there is something to protect
  (C.2). A `class` has no public data.
- Order inside a class: `public`, `protected`, `private`; in each, types, constants, constructors and
  assignment, destructor, functions, data (NL.16).
- **Rule of zero.** Build the class from members that manage themselves and declare no special member
  functions (C.20). If one of them is needed, decide about all five:

```cpp
class FileDescriptor {
 public:
  explicit FileDescriptor(int handle) noexcept : handle_(handle) {}

  FileDescriptor(const FileDescriptor&) = delete;
  FileDescriptor& operator=(const FileDescriptor&) = delete;

  FileDescriptor(FileDescriptor&& other) noexcept
      : handle_(std::exchange(other.handle_, kInvalid)) {}
  FileDescriptor& operator=(FileDescriptor&& other) noexcept {
    if (this != &other) {
      Close();
      handle_ = std::exchange(other.handle_, kInvalid);
    }
    return *this;
  }

  ~FileDescriptor() { Close(); }

  [[nodiscard]] int get() const noexcept { return handle_; }

 private:
  static constexpr int kInvalid = -1;

  void Close() noexcept;

  int handle_ = kInvalid;
};
```

- A constructor leaves a usable object or throws (C.41, C.42). No `Init()` that the caller must
  remember. Where exceptions are off, use a `static` factory that returns a result and a private
  constructor.
- No trivial getter and setter pairs for a member that could simply be public in a `struct` (C.131).
- A free function is better than a member if it needs only the public interface (C.4).
- Inheritance is for an interface with several implementations: a pure abstract base with a virtual
  destructor (C.121). For reuse of code, hold a member instead.
- A polymorphic type is not copied by value; delete its copy operations (C.67).

## Equality and ordering

Let the compiler write them (C++20):

```cpp
struct Version {
  int major_number = 0;
  int minor_number = 0;
  int patch_number = 0;

  auto operator<=>(const Version&) const = default;
};

static_assert(Version{1, 2, 3} < Version{1, 3, 0});
static_assert(Version{1, 2, 3} == Version{1, 2, 3});
```

- A defaulted `<=>` also declares `==`. A `<=>` you write yourself does **not**: without an `==` next
  to it, `a == b` does not compile.
- Members are compared in declaration order. If that order is not the meaning, write the comparison.
- A `double` member makes the result `std::partial_ordering`: a NaN is unordered with everything.
  `std::sort` and `std::set` need a strict weak order on the values that really occur, and doubles
  without a NaN have one. If a NaN can occur, decide what happens to it: reject it at the input, or
  order with `std::strong_order`, which puts every `double` in one order.
- Only `==` makes sense for many types. Then default only `==`.

## const, constexpr, consteval, constinit

| Use | For |
| --- | --- |
| `const` | every local, reference and member function that does not modify |
| `constexpr` variable | a value known at compile time; `inline constexpr` in a header |
| `constexpr` function | a function that can also run at compile time and has a use there |
| `consteval` (C++20) | a function that must never run at run time, such as a checked literal |
| `constinit` (C++20) | a mutable variable with static storage that must not depend on initialization order |

Members of a type that should be assignable are neither `const` nor references: they delete the
assignment operators (C.12). Make the members private instead.

A global mutable object needs a reason (I.2). Pass the dependency in.

## Initialization and auto

- Initialize at the declaration, and declare when you have the value (ES.20, ES.22). Use a lambda that
  you call at once if a `const` needs several steps (ES.28).
- `{}` prevents narrowing. Know the one trap: for a container, `{}` means the list of elements.

```cpp
// The checks need C++20, where std::vector is constexpr; the trap is older.
static_assert(std::vector<int>(10).size() == 10);  // ten zeros
static_assert(std::vector<int>{10}.size() == 1);   // one element, 10
```

- `auto` for iterators, lambdas, casts and `make_unique`, where the type is visible or pointless.
  Spell the type if the reader has to know it. `auto` copies: write `const auto&` in a loop over
  larger elements, and `auto*` for a pointer.

## Integers

- `int` for ordinary numbers, a fixed-width type where the width is part of a format or protocol,
  unsigned for bits. Not unsigned to say "never negative" (ES.101, ES.106).
- A count or a position in a container has the container's type, not `int`: an `int` overflows first.
- Mixed signs convert silently: `-1 < 1u` is false.

```cpp
// The difference type cannot overflow on any vector; an int counter can.
[[nodiscard]] std::ptrdiff_t CountNegative(const std::vector<int>& values) {
  return std::ranges::count_if(values, [](int value) { return value < 0; });
}

static_assert(std::cmp_less(-1, 1U));
static_assert(!std::in_range<std::uint8_t>(300));
```

This block is C++20. In C++17, `std::count_if(values.begin(), values.end(), ...)` returns the same
type, and the two checks need a comparison written by hand.

A range-`for` needs no index at all; take one only if the position matters, and then a signed one:
`for (std::ptrdiff_t i = 0; i < std::ssize(values); ++i)` (`std::ssize` is C++20).
`std::in_range<T>(x)` checks a conversion before you make it.

## Headers

```cpp
#ifndef GATEWAY_FRAME_FRAME_PARSER_H_
#define GATEWAY_FRAME_FRAME_PARSER_H_

#include <cstddef>
#include <optional>
#include <span>

namespace gateway {

[[nodiscard]] std::optional<int> PayloadOffset(
    std::span<const std::byte> frame);

}  // namespace gateway

#endif  // GATEWAY_FRAME_FRAME_PARSER_H_
```

`std::span` makes this header C++20; the rules below are older.

- The guard name comes from the path, so it is unique. `#pragma once` is fine where the project uses
  it; do not mix them.
- The `.cpp` file includes its own header first. That proves the header compiles on its own.
- Include what you use. Do not rely on a header that another header happens to include (SF.10).
- Forward-declare your own types if that removes an include from a header. Never forward-declare
  something from `std`.
- Function definitions in a header: templates, `constexpr`, and short `inline` ones. Everything else
  belongs in the `.cpp` file.
- File extensions: what the project has, otherwise `.h` and `.cpp` (SF.1).

## Comments

A comment on a declaration tells the caller what the signature cannot: what the function promises,
units, what may be null, who owns what, how long a borrow must live, what is thread-safe, which errors
come back. If the signature says it, write nothing.

A comment in a body gives the reason for a surprising step, not a description of it. Remove
commented-out code; Git has it. A `TODO` names a ticket or an owner if the project does that.
