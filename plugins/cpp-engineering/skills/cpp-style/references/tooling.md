# Tools: clang-format, clang-tidy, warnings, sanitizers

Anything a tool can check belongs in a tool. The files below are starting points for a project that has
none and wants them. Do not add them unasked, and never replace an existing configuration with them.

## Contents

- [Reference version](#reference-version)
- [.clang-format](#clang-format)
- [.clang-tidy](#clang-tidy)
- [Running clang-tidy](#running-clang-tidy)
- [Running clang-format](#running-clang-format)
- [A project's own wrapper script](#a-projects-own-wrapper-script)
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
  readability-identifier-naming.ClassMemberCase: lower_case
  readability-identifier-naming.ClassMemberIgnoredRegexp: '^[a-z][a-z0-9]*(_[a-z0-9]+)*_$'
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
- Static data members follow other options. clang-tidy 18 sorts a static data member that is not
  constant as a class member whatever its access, and the `Private`/`Protected` options do not reach
  it; without `ClassMember` options it falls back to the `Variable` ones, and `lower_case` does not
  accept a trailing underscore, so `pending_count_`, named as the table above asks, was reported.
  With the two `ClassMember` lines, `pending_count_` passes, and so does `pending_count`, whatever the
  access and in a `struct` too. What no option can check: for static members clang-tidy does not tell
  a `class` from a `struct`, so the rule "`_` on a class's static members, none on a struct's" stays
  with the review (a `ClassMemberSuffix: _` would demand it of a struct's too). The expression
  admits a single underscore between lowercase words and one at the end; a double underscore
  (reserved in C++, as in `pending__count_`) and a leading one are reported. `lower_case` itself still
  admits a double underscore inside a name (`pending__count`). Measured on 18.1.3 with static and
  non-static members of every access, constants and `constexpr` constants (which stay `kPascalCase`
  through the `ClassConstant` options).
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

**A database clang-tidy can load.** One entry it cannot read makes clang-tidy 18 drop the whole file:
it prints "Error while trying to load a compilation database", then "Running without flags.", and
analyses every file without the build's flags, with exit 0 when that compiles. Measured causes: an
entry with neither `command` nor `arguments`, `arguments` that is not a list, a key other than
`directory`, `file`, `command`, `arguments` and `output`, no `directory`. An empty `directory` crashed
it, and an `arguments` list that does not start with the compiler lost its first flag, which clang
took for the compiler. Generators write valid entries; a database merged or edited by hand is where
this happens.

**A database from a tree that is configured but not built.** CMake 3.28 and newer scan C++20 sources
for modules (policy CMP0155, in force under `cmake_minimum_required(VERSION 3.28)`), also in a project
that imports none. With Clang and Ninja the compile command then reads a response file,
`@CMakeFiles/<target>.dir/<source>.o.modmap`, relative to the entry's `directory`, which appears only
when the target is built. Before that, clang-tidy reports `no such file or directory:
'@CMakeFiles/...modmap'` for the file and exits 1. Build first, then check, and keep the build an
explicit step:

```text
cmake --preset <profile>
cmake --build --preset <profile>
python3 scripts/tidy_check.py -p <build-dir> --source-dir src
```

With the database and its response files in place, only the last command is needed. Do not switch
scanning off for the whole project for the analyser's sake. Where a target certainly imports no module,
`set_target_properties(<target> PROPERTIES CXX_SCAN_FOR_MODULES OFF)` removes the reference for that
target; sources in a `CXX_MODULES` file set always need the scan. A database written for GCC is no
input for clang-tidy once scanning is on: `-fmodules-ts`, `-fmodule-mapper=` and
`-fdeps-format=p1689r5` are unknown to clang, and each unit is a compiler error. Use the database of a
Clang build. Measured with CMake 3.28.3, Ninja 1.11.1, Clang 18 and GCC 14.

**Compiler warnings are not in the run.** A `Checks` list that starts with `-*` also removes the
compiler's warnings (`clang-diagnostic-*`) from clang-tidy's output, and `WarningsAsErrors` or
`--warnings-as-errors` raise only what is enabled; they enable nothing. Measured: an unused label that
`-Wall` reports was absent under the sample above and present with `clang-diagnostic-*` added to
`Checks`. A clean clang-tidy run says nothing about compiler warnings: the GCC build and the Clang build
check those, each finding its own. A `-Werror` in the compile command is another matter: the warning
becomes a compiler error, clang-tidy reports it whatever `Checks` says, and prints "Error while
processing" for the file.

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

**Never a false pass.** A missing compile database or one clang-tidy cannot load, a requested file
that is not in it, an empty selection, no configuration (clang-tidy then runs its own default checks,
which nobody chose) or one that does not parse, no enabled check, a compiler error or a crash mean
that the check did not run. Report that, never a pass. clang-tidy's exit code does not tell these
cases apart: a missing file and a compiler error exit 1, as does a warning that `WarningsAsErrors`
turns into an error, and a configuration that does not parse, a file missing from the database or a
database it could not load exits 0.

**Read the output by the place of a message, not by a word in it.** clang-tidy 18 quotes the source
line under each diagnostic (`   12 | <code>`), so a string literal in the quoted code can hold any
word a wrapper searches for. A diagnostic is a header line: a location, the level, the message and a
`[check]` tag. clang-tidy's own messages ("Error while processing", "Error parsing", "Running without
flags.") start a line of their own. A header without a `[check]` tag is not a finding of the
configured checks: an unparsable `.clang-tidy` next to a header was reported that way
(`<dir>/.clang-tidy:2:6: error: Unexpected token`), with exit 0. A wrapper that cannot place a line
has not established the result. The format is the one of 18; check it again after an LLVM update.

**Check, format and fix are three separate actions.** CI checks and changes nothing:
`clang-format --dry-run --Werror` on the changed files, clang-tidy without `--fix`. Formatting in
place (`git clang-format`, `clang-format -i`; read "Running clang-format" first) and the fixes an
analyser offers (`--fix` with one check selected, then a review of the diff) are local steps, each on
request. Never a global `--fix`: it writes every enabled check's fixes into every file the run
reaches.

**The script.** `scripts/tidy_check.py` (relative to this skill's directory) does all of the above.
It needs only Python 3.10 or newer, runs no shell, installs nothing, and never writes a file:

```text
python3 scripts/tidy_check.py -p build --source-dir src --source-dir include [--file src/x.cpp ...]
```

It checks every entry of the database as clang-tidy 18 reads it, lists the project's own translation
units from it (or checks that the files given with `--file` are among them), verifies the
configuration and lists the enabled checks. It does not run a unit whose compile command reads a
response file that does not exist yet, and says to build first. It runs clang-tidy on each of the
others, once for every compile command the database has for the file, reads the output by the place
of each line, and sorts each diagnostic by its real path into the project's files and the rest. It
only reads a `command` (split by the platform's rules); it never runs one.
`--errors` names the mandatory checks as clang-tidy globs; the default, `*,-clang-diagnostic-*`, makes
every enabled check mandatory and leaves compiler warnings to the build. Exit 0: it ran completely and
found no violation. Exit 1: it ran completely and found violations. Exit 2: it could not run as
required, or a result could not be established (an output line it cannot place, an internal error),
and the output says why; violations found in the part that ran are still listed. 2 wins over 1
whatever the order in which the parallel runs finish. A 2 is never a pass. `--self-test` checks the
script; `--self-test --e2e --clang-tidy clang-tidy-18` also runs a real clang-tidy on a small project
with planted violations and the traps above.

The script ships with this skill, so it exists where Claude runs, not in a CI image. For a CI step,
copy it into the project's repository (one file, MIT licence, standard library only) and call that
copy, or apply the rules above in the pipeline's own script; never put a path into this skill's
directory into a pipeline.

**Local exceptions.** `// NOLINT(check-name): reason` on the line, or `// NOLINTNEXTLINE(check-name)`
above it with the reason. Never a bare `NOLINT`, and never a whole group switched off for one line.
A text search finds a bare `NOLINT` or one without a reason; whether the reason holds is the
review's question.

**POSIX headers.** `modernize-deprecated-headers` (not in the set above; it comes with `modernize-*`)
asks for `<csignal>` instead of `<signal.h>`. `<csignal>` promises what the C++ standard declares;
`pthread_sigmask` and `sigtimedwait` are POSIX, and POSIX declares them in `<signal.h>`. That
`<csignal>` brings them along in one standard library promises nothing about another. Keep the
documented header in POSIX code, and do not change the program's signal handling for a style check.
Where the project enables the check and it reports that line, and the project's rules allow local
exceptions, suppress it on that line, naming the check and the reason:

```cpp
// NOLINTNEXTLINE(modernize-deprecated-headers): POSIX declares sigtimedwait and pthread_sigmask here.
#include <signal.h>
```

Measured with clang-tidy 18: the check reported `<signal.h>` and `<stdint.h>`, not `<pthread.h>`, and
the comment silenced that one line. It is an exception for POSIX declarations, not for C headers:
`std::uint32_t` still comes from `<cstdint>`.

**Functions that must not throw.** A function that a C library calls back (a thread or worker entry,
an event or signal callback) must not let an exception out (ownership-and-errors.md). In a `noexcept`
function an escaping exception calls `std::terminate`. `bugprone-exception-escape` reports the
functions an exception can escape from although they should not throw: `noexcept` functions,
destructors, move operations, `main`, `swap`, and the functions named in its option
`FunctionsThatShouldNotThrow`, which is where callbacks that are not `noexcept` belong.

## Running clang-format

Four actions, each with its own way to fail: checking the format, formatting in place, preparing the
formatted text of a whole set of files, and writing it. Measured with clang-format 18.1.3.

**Checking.** `clang-format --dry-run --Werror <files>` exits 1 for a file that would change and for
a configuration it cannot use (an unknown key) alike; the output says which. `--dump-config` once per
configuration proves that the configuration parses, not that each file was processed.

**`.clang-format-ignore` (LLVM 18 and newer).** A file it matches is skipped without a word:
`--dry-run --Werror` and `-i` exit 0 and leave it as it is, and `clang-format <file>` prints nothing and
exits 0. Through standard input with `--assume-filename=<file>` the same file is formatted: 18.1.3
does not consult the ignore file there. **`git clang-format` empties such a file**: with a changed
line in a file listed in `.clang-format-ignore`, it passed the file name, got the empty output and
wrote it into the working tree (`--diff` shows every line of the file removed). The staged copy stays
in the index (`git checkout -- <file>` restores it). So decide the policy explicitly: which files are
excluded from formatting, and by what. Where `.clang-format-ignore` is the mechanism, run
`git clang-format` only on paths outside it (`git clang-format <commit> -- <paths>`) and read
`--diff` before writing; where the project's own selection is the mechanism, keep no ignore file the
tools would read differently.

**A script that writes the formatted text itself.**

- Give the formatter the original's bytes on standard input with `--assume-filename=<file>`, and take
  its output into a file, never into a shell variable: command substitution drops the trailing
  newlines (it kept 6 of 7 bytes).
- Check the exit status and that the output is there. A non-empty original with an empty result is a
  failure and is never written: that is what an ignored or failed run produces. An empty original
  gives an empty result; a file of whitespace became one newline (7 bytes became 1), so the rule is
  about empty results, not about blank ones.
- Prepare the whole set first. Compare each result with its original byte for byte, with three
  outcomes: equal, different, or one of the two could not be read. Write only when every file was
  prepared.
- A write can still fail part way: report which files were written and which were not. Preparing
  everything first protects against the failures of preparation; it does not make an update of several
  files atomic, and no claim of that is made without a mechanism for it.

## A project's own wrapper script

A script that runs the tools over a list of files can report a pass where nothing was checked. The
rules below hold for any such script, in any language; the examples are Bash, measured with bash 5.2
and GNU grep, findutils and xargs on Ubuntu 24.04. `scripts/tidy_check.py` follows them for
clang-tidy.

**Three results.** 0: every required check ran on every file it should and found nothing. 1: they all
ran and found violations. 2: something did not run or could not be read, or a result cannot be
classified. 2 wins over 1 whatever the order in which parallel parts finish, and the output still
lists the violations found and says why the rest did not run. Keep the causes apart: no match, a read
error, a violation and an incomplete check are four different things, and the advice follows the
cause (a configuration error is not "run the formatter").

**The list of files is a result too.** A command inside `< <(...)` runs as a process of its own
whose exit status nobody reads: neither `set -e` nor `pipefail`, which covers only the pipeline it is
part of, sees it fail.

```bash
set -euo pipefail
files=()
while IFS= read -r -d '' file; do
    files+=("$file")
done < <( { printf 'ok.cpp\0'; exit 2; } | sort -z)
printf 'loop=%s files=%s\n' "$?" "${#files[@]}"   # prints loop=0 files=1
```

A non-empty list proves nothing: with one readable file and one directory it could not read, `find`
gives the same picture. Run the generator as an ordinary pipeline into a temporary file and read the
file only after it succeeded (bash 4.4 and newer also give the status of the last process
substitution through `wait $!`):

```bash
set -euo pipefail
list=$(mktemp)
trap 'rm -f "$list"' EXIT
if ! find src include -type f \( -name '*.cpp' -o -name '*.hpp' \) -print0 | sort -z > "$list"; then
    echo "cannot list the files: not checked" >&2
    exit 2
fi
files=()
while IFS= read -r -d '' file; do
    files+=("$file")
done < "$list"
```

Validate the whole set before anything is formatted in place.

**No match is not a read error.** grep exits 0 for a match, 1 for none and 2 when it could not read a
file (missing or unreadable). `grep ... || true` turns all three into 0. Every required input is
either read or the run is incomplete; that holds for the list of allowed suppressions too.

```bash
set -uo pipefail
violations=0
incomplete=0
for file in "$@"; do
    status=0
    grep -n -E -- 'NOLINT(NEXTLINE|BEGIN|END)?($|[^(A-Z])' "$file" || status=$?
    case $status in
        0) violations=1 ;;      # found: a suppression without a check name
        1) ;;                   # no match
        *) incomplete=1 ;;      # 2: the file could not be read
    esac
done
if (( incomplete )); then exit 2; fi
if (( violations )); then exit 1; fi
exit 0
```

A text search reads only the files it is given. clang-tidy opens a header only through a `.cpp` that
includes it, so a header no selected `.cpp` includes is not analysed: say which of the project's own
headers a text scan covers, and keep that scan apart from the analysis.

**Parallel runs keep each file's result.** GNU xargs turns a child's exit status from 1 to 125 into
123 and stops with 124 at 255: a violation (1) and a tool failure (2) arrive as the same 123. If the
contract tells them apart, each job writes its own status (one file per job, or a runner that reports
per job), the script checks that every planned job has one, and then reduces them: any 2 gives 2,
otherwise any 1 gives 1. A job that timed out, was killed by a signal or left no status makes the run
2.

**One policy for links.** `find -type f` leaves out a symbolic link to a file, and `[ -f link ]`
follows it and is true. An explicit argument then reaches a file the automatic mode never selects,
possibly outside the tree. Use one policy for both modes. The simple one rejects an explicit link
(`[ -L "$file" ]`) and checks the physical location of each file's directory (`cd -P` and `pwd -P`,
which also resolves a `..` after a link). A policy that allows links checks the fully resolved target,
its extension and the excluded directories.

**Test it on its failures.**

| Case | Expected |
| --- | --- |
| The generator returns one file and then fails | 2; no file formatted |
| A file without findings, everything else succeeds | 0 |
| A forbidden suppression in one file, the second file cannot be read | 2; both causes reported |
| A `.cpp` given, the forbidden suppression in an own header it includes | 1 where the policy covers that header |
| A link to a file outside the tree given after a good file | 2; neither file changed |
| A configuration error of the formatter | 2; the cause named, no advice to reformat |

Run the tests that write in a throwaway tree. Root reads what permission bits forbid: test
unreadable files as an unprivileged user, or simulate the failure; never change the permissions of a
real project.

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

- Format only the changed lines: `git clang-format <base-branch>`, after the `.clang-format-ignore`
  check of "Running clang-format".
- A reformat of the whole code base is one commit with nothing else in it, agreed with the team, listed
  in `.git-blame-ignore-revs`.
- Derive the `.clang-tidy` naming options from the code that exists. A configuration that makes the whole
  project wrong will be switched off.
- Start with the targeted set above. Broader groups are a second, optional step: `bugprone-*` (without
  `bugprone-easily-swappable-parameters`), `clang-analyzer-*`, `concurrency-*`, `performance-*`
  (without `performance-enum-size`), `misc-const-correctness`. Try one group at a time on files that
  represent the code base and keep it if what it finds there is worth fixing; fix or suppress with a
  reason before the next. A large number of active checks proves nothing by itself.
