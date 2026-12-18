# Reviewing C++ code

## 1. Know the yardstick first

- The project's coding rules, decision records, `.clang-format`, `.clang-tidy`, the standard and the
  flags in the build files. If you cannot see them, ask for them or say that you reviewed against the
  defaults.
- What the change is for. Review the change; mention an old problem only if the change makes it worse
  or depends on it, and mark it as old.
- A rule of the project that you would not have chosen is still the rule. Code that follows it is no
  style or interface finding. No rule makes a defect acceptable: undefined behaviour, a race, a leak
  or a dangling reference is reported anyway.

## 2. Pass one: defects

Go through the lifetime of every object and the path of every error.

| Look at | Ask |
| --- | --- |
| Each `string_view`, `span`, reference, pointer, iterator, view that is stored, returned or captured | Which object does it refer to, and does that one live longer? Is that object a temporary, such as the `Load()` in `Load().items()`? |
| Each range-`for` whose element is a `string_view`, a `span` or another view | Are the elements made on the fly (a `transform` view)? Then each one is destroyed before the body runs. |
| Each reference or iterator into a container | Is the container changed while it is in use? |
| Each lambda given to a thread, a timer, a callback | What does it capture by reference, or through `this`? Can an exception leave it? |
| Each `noexcept` on a move or `swap` written by hand | Can a member or a step throw? Then that throw ends the program. |
| Each `new`, `fopen`, `socket`, `lock()` | Which destructor undoes it on every path, the early `return` and the throw included? |
| Each destructor, copy and move function | Are all five consistent? Is a base class deleted through a pointer without a virtual destructor? |
| Each call whose result is dropped | Did it carry an error? |
| Each `catch` | Is the error handled, passed on or reported? |
| Each variable used by two threads | Is it written while another thread can read it? Then which mutex or atomic protects it, everywhere? Data that nobody writes after the thread starts, or that is read only after `join()`, needs neither. |
| Each index, size and conversion | Can it be empty, negative, too large? Signed compared with unsigned? `size() - 1` of an empty container? |
| Each read of external bytes | Is the length checked before the read? A `reinterpret_cast` to a `struct`? |
| Each member initializer list | Does a member use one that is declared after it? |
| Each moved-from object | Is it used again in a way that depends on its value? Assigning a new value and destroying it are fine, and so is an operation without a precondition, such as `clear()`. |

## 3. Pass two: interfaces

- Can a caller swap two arguments, forget a step, ignore an error or misread the ownership?
- Does the function do one thing? Does its name say it?
- Is there a C++23 feature in a C++20 project? Is a feature used that the project's oldest library does
  not have?
- Is there a template, a base class or a `shared_ptr` that one concrete type, one function or one owner
  could replace?

## 4. Pass three: style

- Names, headers, `const`, comments: against the project's rule, or the default if it has none.
- One finding per pattern, with one example and "also at lines ...".
- Formatting is one sentence: "run clang-format on the changed lines".

## 5. Before you report

- **Read the code again for each finding.** Name the input or the sequence that makes it fail. If you
  cannot, it is a question or a style remark, not a defect. A failure that follows from the types and
  the standard counts even if no test reaches it: name the condition, such as "more than `INT_MAX`
  matches" or "the member's move throws".
- Check that the fix compiles with the project's standard and follows the project's rules.
- Leave out: a different but equal way to write it, a micro-optimization without a measurement (Per.6),
  a rule with no consequence here.

## Format

```
## Defects
1. `src/session.cpp:42` - `name` views a temporary.
   `LoadName()` returns a `std::string` by value; it is destroyed at the end of line 42 and line 44
   reads freed memory.
   Fix: `const std::string name = LoadName();`
   Rule: no view of a temporary (default of this skill).

## Interface
...

## Style
...

## Not checked
No build and no clang-tidy run; `.clang-tidy` was not provided.
```

Leave out an empty section. If there is nothing to report, say so in one sentence and name what you
checked.
