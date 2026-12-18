# Ownership, lifetime and errors

Defaults for a project that has not decided otherwise. IDs are C++ Core Guidelines rules.

## Contents

- [Choosing an owner](#choosing-an-owner)
- [Wrapping a C resource](#wrapping-a-c-resource)
- [Borrows and what they need](#borrows-and-what-they-need)
- [Lambda captures](#lambda-captures)
- [Choosing an error mechanism](#choosing-an-error-mechanism)
- [A result with a reason, without std::expected](#a-result-with-a-reason-without-stdexpected)
- [Exceptions](#exceptions)
- [noexcept](#noexcept)
- [Boundaries](#boundaries)
- [Projects without exceptions](#projects-without-exceptions)

## Choosing an owner

Take the first that fits:

1. A local object or a member by value. No heap.
2. A container (`std::vector`, `std::string`, `std::array`).
3. `std::unique_ptr`: the object must be on the heap (polymorphic, large and movable, optional and
   incomplete in the header). Create it with `std::make_unique`.
4. `std::shared_ptr`: several owners, and nobody can say which one lives longest. "Several places use
   it" is not that: one of them owns, the others borrow. Break cycles with `std::weak_ptr` (R.24).

`std::shared_ptr` makes the reference count thread-safe, not the object.

Never call `new` without giving the result to an owner in the same expression. Never call `delete`
(R.11, R.12).

## Wrapping a C resource

A `unique_ptr` with an empty deleter type covers handles that are pointers. It is usually no larger
than the pointer, though the standard does not promise that:

```cpp
struct FileCloser {
  void operator()(std::FILE* file) const noexcept { std::fclose(file); }
};
using UniqueFile = std::unique_ptr<std::FILE, FileCloser>;

[[nodiscard]] UniqueFile OpenForReading(const std::string& path) {
  UniqueFile file(std::fopen(path.c_str(), "rb"));
  if (!file) {
    throw std::system_error(errno, std::generic_category(), path);
  }
  return file;
}
```

`path` is a `const std::string&` because `fopen` needs the terminating zero. A `string_view` has none
to promise.

For a handle that is not a pointer, write a small move-only class (see `FileDescriptor` in
[interfaces-and-types.md](interfaces-and-types.md#classes)).

A closing call that can fail (a flush to disk) needs a named function such as `Close()` that reports
the error. The destructor can only drop it.

## Borrows and what they need

`T*`, `T&`, `std::span`, `std::string_view`, iterators and range views of a named container do not
keep anything alive. A borrow must stay valid until its last use: the owner must live, and a
container must not reallocate.

| Where | Allowed |
| --- | --- |
| Parameter, used during the call | if nothing in the call invalidates it: the callee does not grow, shrink or free what it points into |
| Local variable | if the owner is a variable that outlives it, not a temporary |
| Return value | if it refers to a member, or to what a reference, pointer or view parameter refers to, and the comment says which. Never to a by-value parameter that owns (`std::string`, `std::vector`). The caller keeps the argument alive: a temporary argument dies at the end of the statement. |
| Data member | if the class exists only within the owner's lifetime, and the comment says so |
| Captured by a stored callback, a thread, a coroutine | no; give it an owner |

What goes wrong in practice:

```cpp
std::string LoadName();

// BAD: the string dies at the end of the statement, `name` dangles.
void Greet() {
  std::string_view name = LoadName();
  std::cout << name << '\n';
}

// BAD: returns a view of a local.
std::string_view Trimmed(std::string_view raw) {
  std::string copy(raw);
  std::erase(copy, ' ');
  return copy;
}

// BAD: push_back may reallocate, `first` dangles.
void Duplicate(std::vector<std::string>& names) {
  const std::string& first = names.front();
  names.push_back("separator");
  names.push_back(first);
}
```

- A conditional makes a temporary: `std::string_view s = flag ? name : "none";` with a
  `std::string name` creates a `std::string` and views it.
- A `std::string_view` need not end in a zero. Do not pass `.data()` to a function that reads up to a
  terminating zero; one that takes a pointer and a length (`fwrite`, `write`) gets `.data()` and
  `.size()`.
- In `for (auto& item : Load().items())` the temporary `Load()` is gone before the first iteration,
  unless `items()` returns an owning container by value. A `span` or `string_view` returned by value
  does not help: it lives, its owner does not. C++23 repairs this; C++20 does not. Name the owner, in
  the loop if you like: `for (auto owner = Load(); auto& item : owner.items())`.
- A range-`for` element of view type over elements made on the fly dangles:
  `for (std::string_view name : names)` over a `transform` that returns `std::string` views a string
  destroyed before the body runs. Declare it `auto&&` (see `Join` in
  [cpp20-features.md](cpp20-features.md#concepts)).
- A borrow returned from a reference or view parameter lives only as long as the argument:
  with `SplitOnce` from [interfaces-and-types.md](interfaces-and-types.md#return-values),
  `std::string_view key = SplitOnce(ReadLine(), '=').head;` dangles at the end of the statement,
  because `ReadLine()` returns a `std::string`.
- A `span` or `string_view` member turns its class into a borrow too. A type that is stored should own
  a `std::string` or a `std::vector`.

## Lambda captures

- Used only during the call (an algorithm, a visitor): `[&]` is fine (F.52).
- Kept longer: name each capture, by value or by move. `[=]` in a member function captures `this`, not
  the members; C++20 deprecates that (F.54). Naming `this` makes the borrow visible; it does not keep
  the object alive.
- A callback that may outlive the object takes a `std::weak_ptr`, or the object unregisters it in its
  destructor. Unregistering must also wait for a call that is running on another thread at that
  moment: a registry that only forgets the callback leaves that call with a dead `this`.

```cpp
class Poller {
 public:
  explicit Poller(std::string name) : name_(std::move(name)) {}

  [[nodiscard]] std::function<std::string(int)> MakeLabeler() const {
    return [name = name_](int attempt) {
      return std::format("{} #{}", name, attempt);
    };
  }

 private:
  std::string name_;
};
```

## Choosing an error mechanism

First use what the project uses. A second mechanism next to the first is worse than either. If there
is none:

| Situation | Mechanism |
| --- | --- |
| The caller broke the contract | assertion; the program is wrong, not the input |
| Absence is an ordinary answer | `std::optional<T>` |
| Failure is expected and the caller acts on the reason (parsing, validation, a remote reply) | a result type |
| The function cannot do its job and the direct caller usually cannot help (no file, no memory, lost connection) | exception |
| A constructor cannot build a valid object | exception, or a factory that returns a result |

State the choice once for a module, at its public header.

One failure is reported one way: not as a result in one case and as a throw in another. A different
failure may take the other way: a parser that returns its errors as a result still lets
`std::bad_alloc` through as an exception.

A failure is never only logged, and never turned into a default value that looks like data. If
ignoring it is right, say why in a comment at that place.

## A result with a reason, without std::expected

`std::expected` is C++23. Take the result type the project already has (`tl::expected`,
`absl::StatusOr`, Boost.Outcome, its own). Adding such a library is the project's decision, not a
side effect of your change. Without one, the standard library is enough:

```cpp
enum class ParseError { kEmpty, kNotANumber, kOutOfRange };

using PortResult = std::variant<std::uint16_t, ParseError>;

[[nodiscard]] PortResult ParsePort(std::string_view text) {
  if (text.empty()) {
    return ParseError::kEmpty;
  }
  std::uint16_t port = 0;
  const char* const end = text.data() + text.size();
  const auto [parsed_until, error] = std::from_chars(text.data(), end, port);
  if (error == std::errc::result_out_of_range) {
    return ParseError::kOutOfRange;
  }
  if (error != std::errc{} || parsed_until != end) {
    return ParseError::kNotANumber;
  }
  return port;
}

void Report(std::string_view text) {
  const PortResult result = ParsePort(text);
  if (const auto* const port = std::get_if<std::uint16_t>(&result)) {
    std::cout << std::format("port {}\n", *port);
  } else {
    std::cout << std::format("rejected: {}\n",
                             static_cast<int>(std::get<ParseError>(result)));
  }
}
```

The value and the error must be different types, or `std::get` cannot tell them apart. Do not write
your own `expected` into `namespace std`, and do not copy its whole interface for one function.

## Exceptions

- Throw a type that derives from `std::exception`, with a message that says what was attempted and
  with which input: `"cannot open config '/etc/app.toml'"`, not `"error"`.
- A type of your own is worth it if a caller catches it separately. Otherwise `std::runtime_error`,
  `std::invalid_argument` or `std::system_error`.
- Throw by value, catch by `const&` (E.15), rethrow with `throw;`.
- A `try` block belongs where something is done about the error: retried, translated at a layer
  boundary, or reported at the top. RAII does the cleaning up, not `catch` (E.6, E.18).
- Order the work so that a throw leaves the object unchanged: build the new state aside, then swap or
  move it in.

```cpp
class RouteTable {
 public:
  void Replace(std::span<const std::string> lines) {
    std::vector<std::string> next;
    next.reserve(lines.size());
    for (const std::string& line : lines) {
      if (line.empty()) {
        throw std::invalid_argument("route table: empty line");
      }
      next.push_back(line);
    }
    routes_ = std::move(next);  // Nothing below can throw.
  }

 private:
  std::vector<std::string> routes_;
};
```

## noexcept

- Design move operations and `swap` so that they do not throw where possible (C.66, C.85). Prefer the
  implicitly generated ones, or `= default` at the first declaration, so that the compiler infers the
  exception specification. On a hand-written one, check every step that can throw before you declare
  it `noexcept`. Where that depends on a template argument, make it conditional:
  `noexcept(std::is_nothrow_move_constructible_v<T>)`.
- Do not force it. A `noexcept` move over a member whose move can throw turns that throw into
  `std::terminate`.
- `std::vector` moves its elements when it grows only if the move cannot throw or the type cannot be
  copied; otherwise it copies them. A move-only type whose move can throw loses the strong guarantee.
- On small functions that cannot fail, if the project does that.
- It is a promise, not an optimization hint: a throw through it calls `std::terminate`. Taking it back
  later breaks callers.

## Boundaries

An exception must not leave:

- a destructor;
- a thread function: an escaped exception ends the program. Catch it there and hand over a
  `std::exception_ptr` (see `Heartbeat` in [cpp20-features.md](cpp20-features.md#threads)), or use a
  `std::future`;
- a callback called from C, or an `extern "C"` function: translate it to the error code of that
  interface.

At such a boundary `catch (...)` is right, as long as the error is passed on or reported.

## Projects without exceptions

`-fno-exceptions`, or a written rule, is a project decision. Then:

- No `throw`, `try` or `catch` in new code, and no `std::` call whose only error report is a throw:
  `find` instead of `at`, `std::from_chars` instead of `std::stoi`, the `std::filesystem` overloads
  with an `std::error_code`. Those put the file-system error into the code, but some of them are not
  `noexcept`: they can still fail to allocate.
- Allocation failure has no error path left: where the library would throw `std::bad_alloc`, the
  program ends. If that is not acceptable, the project needs a policy of its own (memory reserved at
  start-up, `new (std::nothrow)`, pools), decided once, not per call.
- A constructor that can fail becomes a `static` factory that returns the project's result type.
- RAII stays exactly as important: an early `return` leaks just as well as a throw.
