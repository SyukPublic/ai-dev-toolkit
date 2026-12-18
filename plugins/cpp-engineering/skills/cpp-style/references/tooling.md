# Tools: clang-format, clang-tidy, warnings, sanitizers

Anything a tool can check belongs in a tool. The files below are starting points for a project that has
none and wants them. Do not add them unasked, and never replace an existing configuration with them.

## Contents

- [.clang-format](#clang-format)
- [.clang-tidy](#clang-tidy)
- [Warnings](#warnings)
- [Sanitizers](#sanitizers)
- [Bringing the tools into existing code](#bringing-the-tools-into-existing-code)

## .clang-format

Google layout, which the naming defaults of this skill also follow. The explicit lines pin what the
base style would guess from the file or what differs between clang-format versions.

```yaml
Language: Cpp
BasedOnStyle: Google
Standard: c++20
ColumnLimit: 80
DerivePointerAlignment: false
PointerAlignment: Left
IncludeBlocks: Preserve
InsertNewlineAtEOF: true
```

- `Standard: c++20` makes it parse `<=>`, `requires` and coroutines correctly.
- 80 columns is the Google rule. 100 is common too; the project decides once.
- Fix one version of clang-format for everybody and for CI. Two versions format differently.

## .clang-tidy

Checks with few false positives, and the naming table of `SKILL.md` as configuration, as far as
clang-tidy can express it (the notes below say where it cannot):

```yaml
Checks: >
  -*,
  bugprone-*,
  -bugprone-easily-swappable-parameters,
  clang-analyzer-*,
  concurrency-*,
  cppcoreguidelines-init-variables,
  cppcoreguidelines-pro-type-member-init,
  cppcoreguidelines-slicing,
  cppcoreguidelines-special-member-functions,
  google-explicit-constructor,
  google-global-names-in-headers,
  misc-const-correctness,
  misc-definitions-in-headers,
  modernize-use-nullptr,
  modernize-use-override,
  modernize-make-unique,
  performance-*,
  -performance-enum-size,
  readability-identifier-naming
WarningsAsErrors: ''
HeaderFilterRegex: '(include|src)/'
CheckOptions:
  readability-identifier-naming.ClassCase: CamelCase
  readability-identifier-naming.StructCase: CamelCase
  readability-identifier-naming.EnumCase: CamelCase
  readability-identifier-naming.TypeAliasCase: CamelCase
  readability-identifier-naming.TypeAliasIgnoredRegexp: '^(.*_type|(const_)?iterator)$'
  readability-identifier-naming.ConceptCase: CamelCase
  readability-identifier-naming.TypeTemplateParameterCase: CamelCase
  readability-identifier-naming.FunctionCase: CamelCase
  readability-identifier-naming.FunctionIgnoredRegexp: '^(main|swap|begin|end)$'
  readability-identifier-naming.MethodCase: CamelCase
  readability-identifier-naming.MethodIgnoredRegexp: '^[a-z][a-z0-9_]*$'
  readability-identifier-naming.VariableCase: lower_case
  readability-identifier-naming.ParameterCase: lower_case
  readability-identifier-naming.PublicMemberCase: lower_case
  readability-identifier-naming.PrivateMemberCase: lower_case
  readability-identifier-naming.PrivateMemberSuffix: _
  readability-identifier-naming.ProtectedMemberCase: lower_case
  readability-identifier-naming.ProtectedMemberSuffix: _
  readability-identifier-naming.EnumConstantCase: CamelCase
  readability-identifier-naming.EnumConstantPrefix: k
  readability-identifier-naming.GlobalConstantCase: CamelCase
  readability-identifier-naming.GlobalConstantPrefix: k
  readability-identifier-naming.ClassConstantCase: CamelCase
  readability-identifier-naming.ClassConstantPrefix: k
  readability-identifier-naming.NamespaceCase: lower_case
  readability-identifier-naming.MacroDefinitionCase: UPPER_CASE
  readability-identifier-naming.MacroDefinitionIgnoredRegexp: '^[A-Z][A-Z0-9_]*_H_$'
  cppcoreguidelines-special-member-functions.AllowSoleDefaultDtor: true
```

- `CamelCase` is clang-tidy's name for what this skill calls `PascalCase`.
- `MethodIgnoredRegexp` lets accessors (`size()`, `set_limit()`) and the names of standard concepts
  pass. It also lets a wrongly named `snake_case` method pass: that part stays with the review.
- `MacroDefinitionIgnoredRegexp` is for include guards: clang-tidy does not accept the trailing
  underscore of `FRAME_PARSER_H_` as `UPPER_CASE`.
- The project's prefix of macros (`GATEWAY_ASSERT`) is not checked. `MacroDefinitionPrefix` can do it
  where every macro has the same prefix; otherwise it stays with the review.
- clang-tidy needs the compiler flags of each file. A `compile_commands.json`
  (`CMAKE_EXPORT_COMPILE_COMMANDS=ON`, or Ninja's `compdb`) is the usual way; for one file, give them
  after `--`: `clang-tidy src/frame_parser.cpp -- -std=c++20 -Iinclude`. Without the flags, its errors
  about missing headers mean nothing.
- `// NOLINT(check-name): reason` at one line. Never a bare `NOLINT`.

## Warnings

| Compiler | Start with |
| --- | --- |
| GCC, Clang | `-Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion -Wnon-virtual-dtor -Woverloaded-virtual` |
| MSVC | `/W4 /permissive-` |

`-Wconversion` and `-Wsign-conversion` are noisy in old code: switch them on for new targets first. Make
warnings errors in CI, not in the build files that users of a library see. Set the standard without
extensions: `CMAKE_CXX_EXTENSIONS OFF`.

Warnings find some dangling borrows, and each compiler finds different ones. GCC 13 and newer warn
under `-Wall` about a reference to a temporary owner (`-Wdangling-reference`, as in
`for (auto& x : Load().items())`). Clang warns by default about a `string_view` made from a string
that dies at once (`-Wdangling-gsl`), a `string_view` element of a range-`for` over a `transform` view
included; GCC is silent about that one. The `bugprone-dangling-handle` check of clang-tidy finds a
`string_view` variable made from a temporary string. None of them sees every case: run the tests under
AddressSanitizer too.

## Sanitizers

- AddressSanitizer with UndefinedBehaviorSanitizer (`-fsanitize=address,undefined`) on the test suite.
  It finds at run time what this skill calls defects: dangling views, use after free, signed overflow.
- ThreadSanitizer (`-fsanitize=thread`) in a separate build. It does not combine with
  AddressSanitizer.
- They see only what the tests execute. A clean run is not a proof.

## Bringing the tools into existing code

- Format only the changed lines: `git clang-format <base-branch>`.
- A reformat of the whole code base is one commit with nothing else in it, agreed with the team, listed
  in `.git-blame-ignore-revs`.
- Derive the `.clang-tidy` naming options from the code that exists. A configuration that makes the whole
  project wrong will be switched off.
- Switch on checks group by group, and fix or suppress with a reason before the next group.
