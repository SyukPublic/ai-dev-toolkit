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

A `unique_ptr` with a deleter type costs nothing and covers handles that are pointers:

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
[interfaces-and-types.md](${CLAUDE_SKILL_DIR}/references/interfaces-and-types.md#classes)).

A closing call that can fail (a flush to disk) needs a named function such as `Close()` that reports
the error. The destructor can only drop it.

## Borrows and what they need

`T*`, `T&`, `std::span`, `std::string_view`, iterators and range views do not keep anything alive.

| Where | Allowed |
| --- | --- |
| Parameter, used during the call | always |
| Local variable | if the owner is a variable that outlives it, not a temporary |
| Return value | if it refers to a parameter or a member, and the comment says which |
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
- `std::string_view` is not zero-terminated. Do not pass `.data()` to a C function.
- In `for (auto& item : Load().items())` the temporary `Load()` is gone before the first iteration,
  unless `items()` returns by value. C++23 repairs this; C++20 does not. Name the object first.
- A `span` or `string_view` member turns its class into a borrow too. A type that is stored should own
  a `std::string` or a `std::vector`.

## Lambda captures

- Used only during the call (an algorithm, a visitor): `[&]` is fine (F.52).
- Kept longer: name each capture, by value or by move. `[=]` in a member function captures `this`, not
  the members; C++20 deprecates that (F.54).
- A callback that may outlive the object takes a `std::weak_ptr`, or the object unregisters it in its
  destructor.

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

- Always on move constructor, move assignment and `swap`. `std::vector` copies instead of moving when
  it grows if the move constructor may throw.
- On small functions that cannot fail, if the project does that.
- It is a promise, not an optimization hint: a throw through it calls `std::terminate`. Taking it back
  later breaks callers.

## Boundaries

An exception must not leave:

- a destructor;
- a thread function: an escaped exception ends the program. Catch it there and hand over a
  `std::exception_ptr`, or use a `std::future`;
- a callback called from C, or an `extern "C"` function: translate it to the error code of that
  interface.

At such a boundary `catch (...)` is right, as long as the error is passed on or reported.

## Projects without exceptions

`-fno-exceptions`, or a written rule, is a project decision. Then:

- No `throw`, `try` or `catch` in new code, and no `std::` call whose only error report is a throw:
  `find` instead of `at`, `std::from_chars` instead of `std::stoi`, the `std::filesystem` overloads
  with an `std::error_code`.
- A constructor that can fail becomes a `static` factory that returns the project's result type.
- RAII stays exactly as important: an early `return` leaks just as well as a throw.
