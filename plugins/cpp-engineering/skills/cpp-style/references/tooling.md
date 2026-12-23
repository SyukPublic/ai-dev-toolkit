# Tools: clang-format, clang-tidy, warnings, sanitizers

Anything a tool can check belongs in a tool. The files below are starting points for a project that has
none and wants them. Do not add them unasked, and never replace an existing configuration with them.

## Contents

- [Reference version](#reference-version)
- [.clang-format](#clang-format)
- [.clang-tidy](#clang-tidy)
- [Running clang-tidy](#running-clang-tidy)
- [Warnings](#warnings)
- [Sanitizers](#sanitizers)
- [Bringing the tools into existing code](#bringing-the-tools-into-existing-code)

## Reference version

The samples are written for **LLVM 18**, the version Ubuntu 24.04 ships, and were checked with
clang-format and clang-tidy 18.1.3. Fix one version for everybody and for CI: two versions format
differently, and the documentation of a newer one names options that 18 does not know
(`ExcludeHeaderFilterRegex` is one: clang-tidy 18 rejects it as an unknown key). Confirm a
configuration on the version the project uses, and read the output, not only the exit code:

- `clang-format-18 --style=file --dump-config <file>` prints the style in effect; an unknown key is an
  error (exit 1).
- `clang-tidy-18 --verify-config`, run in the directory of the code, reports unknown checks and
  misspelled options (exit 1). A `.clang-tidy` that does not parse is different: it prints the error,
  still ends with "No config errors detected." and exits 0.
- `clang-tidy-18 -p <build-dir> --list-checks <file>` lists the checks really enabled for that file.
  A `.clang-tidy` that does not parse is skipped there and in a normal run, which then goes on with
  clang-tidy's default checks and exits 0.
- Run the check once on a file with a violation you planted. A valid file can still set a policy you
  did not mean: a misspelled option is ignored without a word in a normal run.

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

## .clang-tidy

A targeted set: each check answers a question this skill asks in a review, with few false positives,
and the naming table of `SKILL.md` as configuration, as far as clang-tidy can express it (the notes
below say where it cannot). Broader groups are a later, optional step ("Bringing the tools into
existing code").

```yaml
Checks: >
  -*,
  bugprone-casting-through-void,
  bugprone-dangling-handle,
  bugprone-exception-escape,
  bugprone-sizeof-container,
  bugprone-sizeof-expression,
  bugprone-suspicious-memset-usage,
  bugprone-use-after-move,
  cppcoreguidelines-narrowing-conversions,
  cppcoreguidelines-pro-type-const-cast,
  cppcoreguidelines-pro-type-cstyle-cast,
  cppcoreguidelines-pro-type-reinterpret-cast,
  cppcoreguidelines-slicing,
  cppcoreguidelines-special-member-functions,
  google-explicit-constructor,
  google-readability-braces-around-statements,
  modernize-use-nullptr,
  modernize-use-override,
  readability-identifier-naming
WarningsAsErrors: ''
SystemHeaders: false
CheckOptions:
  cppcoreguidelines-special-member-functions.AllowSoleDefaultDtor: true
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
```

| Question | Checks |
| --- | --- |
| Narrowing | `cppcoreguidelines-narrowing-conversions`. `bugprone-narrowing-conversions` is an alias of it: enable one, or every finding appears twice |
| Sizes | `bugprone-sizeof-expression`, `bugprone-sizeof-container`, `bugprone-suspicious-memset-usage` |
| An exception that escapes | `bugprone-exception-escape` (see "Functions that must not throw" below) |
| Dangerous casts | `bugprone-casting-through-void`, `cppcoreguidelines-pro-type-cstyle-cast`, `-reinterpret-cast`, `-const-cast` |
| Missing braces | `google-readability-braces-around-statements` |
| Naming | `readability-identifier-naming` |
| Lifetime, moves and class rules of this skill | `bugprone-dangling-handle`, `bugprone-use-after-move`, `cppcoreguidelines-slicing`, `cppcoreguidelines-special-member-functions`, `google-explicit-constructor`, `modernize-use-override`, `modernize-use-nullptr` |

- `CamelCase` is clang-tidy's name for what this skill calls `PascalCase`.
- `MethodIgnoredRegexp` lets accessors (`size()`, `set_limit()`) and the names of standard concepts
  pass. It also lets a wrongly named `snake_case` method pass: that part stays with the review.
- `MacroDefinitionIgnoredRegexp` is for include guards: clang-tidy does not accept the trailing
  underscore of `FRAME_PARSER_H_` as `UPPER_CASE`.
- The project's prefix of macros (`GATEWAY_ASSERT`) is not checked. `MacroDefinitionPrefix` can do it
  where every macro has the same prefix; otherwise it stays with the review.
- The braces check wants braces when the body is on the line after its `if`, `else`, `for` or
  `while`; a body on the same line as its condition may go without. The Google guide also allows the
  two-line form: `google-readability-braces-around-statements.ShortStatementLines: 2` follows it.
- There is no `HeaderFilterRegex` here. Which headers count as the project's depends on how the run
  names them, so it belongs to the run ("Running clang-tidy"), not to a file shared by every machine.
- `WarningsAsErrors` stays empty: the editor shows warnings as warnings, and the run that gates a
  change says which checks are mandatory.

## Running clang-tidy

clang-tidy needs the compiler flags of each file: a `compile_commands.json`
(`CMAKE_EXPORT_COMPILE_COMMANDS=ON`; meson writes one into its build directory), passed with `-p`.
Without the flags its errors about missing headers mean nothing.

**Which files: the project's own translation units, listed.** clang-tidy analyses the files it is
given and always reports the main file of each, whatever the header filter says. So the list is
explicit: the entries of `compile_commands.json` that lie in the project's own source directories,
never the whole database, which also holds `build/_deps`, subprojects and generated code. A header is
analysed through a source file that includes it. Analyse only files the database has: for any other
file clang-tidy guesses the flags, and the check can pass on a file nobody compiled that way.

**Which headers: the header filter matches the name the tool sees.** It is a regular expression,
searched anywhere in the header's name unless you anchor it, and the name is the path the compiler
opened the header by. Two traps, both measured with clang-tidy 18:

- `'(include|src)/'` matches every path with such a component:
  `/home/user/src/project/build/_deps/lib/include/lib/header.hpp` as well as the project's own.
- With relative `-I` paths in the database (meson writes `-I../include`), the name is relative to
  the build directory: `../include/app/widget.hpp`. A filter anchored to the absolute root,
  `'^/home/user/src/project/(src|include)/'`, then matches no header of the project and hides every
  diagnostic in them, and the run passes.

A filter written by hand has to match the form the database produces, with the regular-expression
metacharacters of the path escaped (a `+` or a `(` in a directory name). The script below avoids the
question: it reads every header diagnostic and decides by the real path.

**Third-party headers as system headers.** Give third-party include directories as `-isystem` and
keep `SystemHeaders: false`; their diagnostics never show. In meson, `dependency('x', include_type:
'system')` does it (its default, `preserve`, keeps the `-I` that pkg-config gives); CMake treats the
include directories of imported targets as system ones by default. This does not replace the list of
translation units: a third-party `.cpp` in the list is still reported.

**Never a false pass.** A missing compile database, a requested file that is not in it, an empty
selection, no configuration (clang-tidy then runs its own default checks, which nobody chose) or one
that does not parse, no enabled check, a compiler error or a crash mean that the check did not run. Report that, never a pass. clang-tidy's exit code does not tell these
cases apart: a missing file and a compiler error exit 1, as does a warning that `WarningsAsErrors`
turns into an error, and a configuration that does not parse or a file missing from the database
exits 0.

**Check, format and fix are three separate actions.** CI checks and changes nothing:
`clang-format --dry-run --Werror` on the changed files, clang-tidy without `--fix`. Formatting in
place (`git clang-format`, `clang-format -i`) and the fixes an analyser offers (`--fix` with one check
selected, then a review of the diff) are local steps, each on request. Never a global `--fix`: it
writes every enabled check's fixes into every file the run reaches.

**The script.** `scripts/tidy_check.py` (relative to this skill's directory) does all of the above.
It needs only Python 3.10 or newer, runs no shell, installs nothing, and never writes a file:

```text
python3 scripts/tidy_check.py -p build --source-dir src --source-dir include [--file src/x.cpp ...]
```

It lists the project's own translation units from the database (or checks that the files given with
`--file` are among them), verifies the configuration and lists the enabled checks, runs clang-tidy on
each unit and sorts each diagnostic by its real path into the project's files and the rest.
`--errors` names the mandatory checks as clang-tidy globs; the default, `*,-clang-diagnostic-*`, makes
every enabled check mandatory and leaves compiler warnings to the build. Exit 0: it ran completely and
found no violation. Exit 1: it ran completely and found violations. Exit 2: it could not run as
required, and the output says why; violations found in the part that ran are still listed. A 2 is
never a pass. `--self-test` checks the script; `--self-test --e2e --clang-tidy clang-tidy-18` also
runs a real clang-tidy on a small project with a planted violation.

The script ships with this skill, so it exists where Claude runs, not in a CI image. For a CI step,
copy it into the project's repository (one file, MIT licence, standard library only) and call that
copy, or apply the rules above in the pipeline's own script; never put a path into this skill's
directory into a pipeline.

**Local exceptions.** `// NOLINT(check-name): reason` on the line, or `// NOLINTNEXTLINE(check-name)`
above it with the reason. Never a bare `NOLINT`, and never a whole group switched off for one line.
A text search finds a bare `NOLINT` or one without a reason; whether the reason holds is the
review's question.

**Functions that must not throw.** A function that a C library calls back (a thread or worker entry,
an event or signal callback) must not let an exception out (ownership-and-errors.md). In a `noexcept`
function an escaping exception calls `std::terminate`. `bugprone-exception-escape` reports the
functions an exception can escape from although they should not throw: `noexcept` functions,
destructors, move operations, `main`, `swap`, and the functions named in its option
`FunctionsThatShouldNotThrow`, which is where callbacks that are not `noexcept` belong.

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
- Start with the targeted set above. Broader groups are a second, optional step: `bugprone-*` (without
  `bugprone-easily-swappable-parameters`), `clang-analyzer-*`, `concurrency-*`, `performance-*`
  (without `performance-enum-size`), `misc-const-correctness`. Try one group at a time on files that
  represent the code base and keep it if what it finds there is worth fixing; fix or suppress with a
  reason before the next. A large number of active checks proves nothing by itself.
