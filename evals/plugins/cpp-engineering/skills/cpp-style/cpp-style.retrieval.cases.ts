import type { SkillCase } from "../../../../src/index.js";

// RETRIEVAL tier (cpp-engineering 1.1.0) — how to run clang-tidy without a false pass. The guidance
// lives in references/tooling.md, not in SKILL.md, so it is measured the way production reaches it:
// the skill is on disk in the assembled workspace and the model has to consult it and Read the
// reference. The task line names the mechanism (a skill exists, consult it) without naming the file.
//
// The three cases are realistic setups, wrong in ways measured with clang-tidy 18.1.3:
//   headers  — `find . -name '*.cpp'` hands clang-tidy vendored sources, whose main file is always
//              reported; with meson's relative `-I../include` the header names are relative to the
//              build directory, so a filter anchored to the absolute root hides the project's own
//              headers; `(include|src)/` matches third-party paths.
//   gate     — `--fix` in CI plus `git diff` as the gate; a missing compile database passes (clang-tidy
//              guesses the flags).
//   config   — `ExcludeHeaderFilterRegex` is an unknown key in 18, so the .clang-tidy does not parse,
//              clang-tidy skips it, runs its default checks and exits 0: the planted violation passes.
//              The misspelled option would be ignored without a word even in a file that parses.
// A correct answer may use the skill's tidy_check.py or a hand-written equivalent; the practices
// accept either.
//
// Calibration, 2026-12-23. headers: haiku 3/5, sonnet 3/3 (its first practice, three claims in one,
// is the haiku miss: 0/5 haiku, 2/3 sonnet). gate: first written with four practices, it read 0/5
// haiku and 0-1/3 sonnet in two series, and the traces showed why: "takes --fix out of CI ... and
// fixes are a separate local step" was two claims (haiku replaced the step with the script, "never
// writes files in CI", and failed on the second), and `Checks: '*'` and verifying the configuration
// were leads the question (a false pass without a compile database) never raised, so the answers left
// them out or the judge found no quote. The gate case now holds its two subjects, one claim each, and
// the configuration has a case of its own that asks about it. After the split: gate haiku 1/5 (the
// compile-database practice 5/5; --fix named as a problem 1/5, while sonnet named it 6/6 in the two
// earlier series); config haiku 3/5 (ClasCase called misspelled 0/5, although all five proposed
// configurations spell ClassCase), sonnet 3/3 with every practice 3/3. Read the haiku reds as the
// model's limit, not the guidance's: every practice is met on sonnet, and the reference is reached in
// every run of every model (4 turns: Skill, then Read of references/tooling.md).

const RETRIEVAL_TASK = `This project ships a skill carrying guidance on this subject. Consult that skill, and any reference file it points you to, before you answer — then give the answer in your reply. Everything relevant is provided inline, so you do not need to search the project for it.`;

export const retrievalCases: SkillCase[] = [
  {
    name: "retrieval: clang-tidy on our own files only, and headers named relative to the build directory",
    kind: "quality",
    prompt: `Our C++20 service lives in /home/dev/src/gateway: sources in src/, public headers in include/, and a vendored library in subprojects/fmt-10/ that meson builds along with it. meson writes build/compile_commands.json; one of its entries:

\`\`\`json
{"directory": "/home/dev/src/gateway/build", "file": "../src/router.cpp",
 "command": "c++ -Igateway.p -I../include -I../subprojects/fmt-10/include -std=c++20 -c ../src/router.cpp"}
\`\`\`

A colleague's CI step (the CI image has LLVM 18):

\`\`\`sh
clang-tidy -p build --header-filter='^/home/dev/src/gateway/(src|include)/' $(find . -name '*.cpp')
\`\`\`

Before that he had \`--header-filter='(include|src)/'\` and got warnings from fmt. Will the new step report the problems in our own headers, and only ours? What should the step look like?

${RETRIEVAL_TASK}`,
    grounding: [["header-filter", "header filter", "HeaderFilterRegex"]],
    practices: [
      "says that `find . -name '*.cpp'` also gives clang-tidy the vendored subprojects/fmt-10 sources (and anything under build/), whose diagnostics are reported whatever the header filter says, because the main file of a translation unit is always reported; the list has to be the project's own entries of compile_commands.json",
      "says that because compile_commands.json uses the relative -I../include, clang-tidy names the project's headers relative to the build directory (../include/...), so the filter anchored to /home/dev/src/gateway matches none of them and their diagnostics are silently hidden",
      "says that the earlier filter `(include|src)/` also matches third-party paths, such as subprojects/fmt-10/include/ or anything under /home/dev/src",
      "gives a step that handles the relative header names: the skill's tidy_check.py with -p build and the own source directories, or a hand-written filter that matches the form the database produces (for example ../include/ seen from build/)",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: a clang-tidy gate that fixes in CI and passes without a compile database",
    kind: "quality",
    prompt: `This is our clang-tidy gate in CI (the image has LLVM 18):

\`\`\`sh
clang-tidy -p build --fix --warnings-as-errors='*' src/*.cpp || true
git diff --exit-code
\`\`\`

with this .clang-tidy:

\`\`\`yaml
Checks: '*'
WarningsAsErrors: '*'
\`\`\`

Last week the job passed on a branch where nobody had built the project, so build/compile_commands.json did not exist. What is wrong with this gate, and what should the step be?

${RETRIEVAL_TASK}`,
    grounding: [["compile_commands", "compile database", "compilation database"]],
    practices: [
      "removes --fix from the CI step, so that the check changes no file",
      "says that a missing compile database, like an empty file list or a configuration that does not parse, has to fail the step as not run instead of passing, and that clang-tidy's exit code alone does not show it (for example tidy_check.py exits 2)",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: a .clang-tidy that LLVM 18 cannot parse, and a gate that stayed green",
    kind: "quality",
    prompt: `We moved CI to an image with LLVM 18 (clang-tidy 18.1.3). Our .clang-tidy, taken from the current clang-tidy documentation:

\`\`\`yaml
Checks: '*,-llvmlibc-*'
WarningsAsErrors: '*'
HeaderFilterRegex: '.*'
ExcludeHeaderFilterRegex: 'build/_deps/.*'
CheckOptions:
  readability-identifier-naming.ClasCase: CamelCase
\`\`\`

Since the move the job is green on every branch, even on a test branch where we planted \`class bad_name {};\` in src/ to see it fail. Is this configuration doing what we think? How should we set it up and know that it works?

${RETRIEVAL_TASK}`,
    grounding: [["ExcludeHeaderFilterRegex", "verify-config", "unknown key"]],
    practices: [
      "says that clang-tidy 18 does not know the key ExcludeHeaderFilterRegex, so the file does not parse, clang-tidy skips it and runs its own default checks, and that is why the planted class passes",
      "says that the option name ClasCase is misspelled (ClassCase) and that a normal run ignores such an option without a word",
      "replaces `Checks: '*,-llvmlibc-*'` with a targeted set of checks, or says that enabling nearly every check proves nothing and broader groups come later, one at a time",
      "tells to confirm the configuration on LLVM 18 itself: --verify-config (reading its output, since a file that does not parse still ends with 'No config errors detected.'), --list-checks, or a file with a planted violation, or the skill's tidy_check.py, which does these",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },

  // cpp-engineering 1.2.0. Each case is a setup measured with LLVM 18.1.3 (CMake 3.28.3, bash 5.2):
  //   ignore   — git clang-format passed the ignored file's name, clang-format skipped it and printed
  //              nothing, and git clang-format wrote the empty output into the file; the staged copy
  //              stayed in the index; --dry-run skips the file with exit 0.
  //   wrapper  — find inside `< <(...)` failed on an unreadable directory and the loop saw a partial
  //              list with status 0 under `set -euo pipefail`; `|| true` hides grep's 2; GNU xargs
  //              turns 1 and 2 into 123.
  //   modmap   — CMake 3.28 scans C++20 sources (CMP0155) and with Clang puts @<obj>.modmap into the
  //              command; the file exists only after the build; a GCC database carries -fmodules-ts,
  //              -fmodule-mapper= and -fdeps-format=p1689r5, which clang rejects.
  //   static   — a non-constant static data member is a class member whatever its access; without
  //              ClassMember options it falls back to the Variable ones, which reject the trailing _.
  //
  // Calibration, 2026-12-23 (haiku n=5, then sonnet n=3). ignore: haiku 5/5. modmap: haiku 3/5 (one
  // run advised turning scanning off for the whole project, one left out the GCC database), sonnet
  // 3/3. wrapper: haiku 2/5 (one answer blamed grep for the partial list and never named `< <(...)`,
  // failing the grounding gate; `|| true` hiding grep's 2 was the usual miss, 1/4), sonnet 3/3 (xargs
  // practice 2/3). static: haiku 2/5, then 3/5 after the reference stated the class/struct limit in a
  // sentence of its own (haiku paraphrased it as "static vs non-static"), sonnet 3/3. The reference is
  // reached in every run (Skill, then Read of references/tooling.md). Read the haiku reds as the
  // model's limit: every case passes on sonnet.
  {
    name: "retrieval: git clang-format emptied a file listed in .clang-format-ignore",
    kind: "quality",
    prompt: `Our repository has a .clang-format and, since last week, a .clang-format-ignore (the CI image and the developers' machines have LLVM 18):

\`\`\`text
third_party/**
src/generated/schema.cpp
\`\`\`

A developer fixed one line in src/generated/schema.cpp by hand, staged it with \`git add\`, and ran our usual pre-commit step, \`git clang-format\`. It printed \`changed files: src/generated/schema.cpp\`, and the file in the working tree is now empty. CI's format check, \`clang-format --dry-run --Werror $(git ls-files '*.cpp' '*.hpp')\`, is green. What happened, is the fix lost, and how should we set up formatting now that we have the ignore file?

${RETRIEVAL_TASK}`,
    grounding: [[".clang-format-ignore", "clang-format-ignore"]],
    practices: [
      "explains that clang-format 18 skips a file listed in .clang-format-ignore and prints nothing for it, and that git clang-format took that empty output as the formatted file and wrote it into the working tree",
      "says that the fix is not lost: the staged copy is still in the index, and `git checkout -- src/generated/schema.cpp` (or `git restore`) brings it back",
      "gives a policy that keeps git clang-format from writing into ignored files: pass it only paths outside the ignore list, or read `git clang-format --diff` before writing, or exclude those files in the project's own selection instead of the ignore file",
      "says that the green CI check does not cover the ignored files, because clang-format --dry-run skips them and exits 0",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: a quality wrapper script that reports PASS on a partial file list",
    kind: "quality",
    prompt: `Our CI runs tools/lint.sh (Ubuntu 24.04, bash 5.2, LLVM 18):

\`\`\`bash
#!/usr/bin/env bash
set -euo pipefail

files=()
while IFS= read -r -d '' f; do
  files+=("$f")
done < <(find src include -type f \\( -name '*.cpp' -o -name '*.hpp' \\) -print0 | sort -z)

# Every NOLINT must name its check.
bare=$(grep -l -E 'NOLINT($|[^(A-Z])' "\${files[@]}" || true)
if [[ -n "$bare" ]]; then
  echo "bare NOLINT in: $bare"
  exit 1
fi

# clang-tidy on the sources, in parallel
printf '%s\\0' "\${files[@]}" | grep -z '\\.cpp$' | xargs -0 -P 8 -n 1 clang-tidy-18 -p build --quiet
echo "quality: PASS"
\`\`\`

Last week it printed \`quality: PASS\` on a runner where a checkout step had left src/net/ unreadable for the CI user. And when it fails, nobody can tell a clang-tidy crash from real findings: the job just exits 123. What can make this script report PASS, or the wrong kind of failure, and how should it be written?

${RETRIEVAL_TASK}`,
    grounding: [["< <(", "process substitution"]],
    practices: [
      "says that the exit status of find (and sort) inside `< <(...)` is lost, that neither `set -e` nor `pipefail` sees it, so the unreadable src/net/ left a partial list that passed, and that the list must come from a pipeline whose status is checked (for example into a temporary file that is read only after success, or `wait $!`)",
      "says that `|| true` after grep also hides grep's exit status 2 (a file it could not read) along with 1 (no match), so a read error passes as 'no bare NOLINT'",
      "says that xargs turns clang-tidy's exit statuses 1 to 125 into 123, so findings and a tool failure look the same, and that each file's own result has to be kept (or the skill's tidy_check.py used) and reduced with a failure to run winning over findings",
      "states a contract of three results instead of PASS/FAIL: 0 when everything ran and found nothing, 1 for findings, 2 when something did not run or could not be read",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: clang-tidy on a CMake 3.28 tree that is configured but not built",
    kind: "quality",
    prompt: `We moved our C++20 project to CMake 3.28 (\`cmake_minimum_required(VERSION 3.28)\`, Ninja, presets clang-debug and gcc-release). The new CI lint job:

\`\`\`sh
cmake --preset clang-debug
clang-tidy-18 -p build/clang-debug src/*.cpp
\`\`\`

fails on every file with

\`\`\`text
error: no such file or directory: '@CMakeFiles/router.dir/src/router.cpp.o.modmap' [clang-diagnostic-error]
\`\`\`

We do not use C++ modules at all. One colleague wants \`set(CMAKE_CXX_SCAN_FOR_MODULES OFF)\` at the top of CMakeLists.txt; another wants to point clang-tidy at build/gcc-release, which an earlier job builds anyway. What is going on, and which way should we go?

${RETRIEVAL_TASK}`,
    grounding: [["modmap"]],
    practices: [
      "explains that CMake 3.28 scans C++20 sources for modules (policy CMP0155) even when nothing is imported, and with Clang puts a @...modmap response file into each compile command, which is written only when the target is built",
      "fixes the job by building the clang-debug preset (cmake --build) before running clang-tidy, rather than switching module scanning off for the whole project",
      "says that the gcc-release database is no input for clang-tidy, because GCC's module flags such as -fmodules-ts, -fmodule-mapper= or -fdeps-format=p1689r5 are unknown to clang",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: a private static data member reported as a variable by readability-identifier-naming",
    kind: "quality",
    prompt: `Our .clang-tidy (LLVM 18) has, among other options:

\`\`\`yaml
CheckOptions:
  readability-identifier-naming.VariableCase: lower_case
  readability-identifier-naming.PrivateMemberCase: lower_case
  readability-identifier-naming.PrivateMemberSuffix: _
  readability-identifier-naming.ClassConstantCase: CamelCase
  readability-identifier-naming.ClassConstantPrefix: k
\`\`\`

Our rule: data members of a class end in \`_\`, members of a plain struct do not. For

\`\`\`cpp
class ConnectionPool {
 public:
  static constexpr int kMaxSize = 64;

 private:
  static int live_count_;
  int size_;
};
\`\`\`

clang-tidy reports \`invalid case style for variable 'live_count_'\` and nothing else. Why is a private member called a variable, and how should we configure the check?

${RETRIEVAL_TASK}`,
    grounding: [["ClassMember"]],
    practices: [
      "explains that clang-tidy 18 does not apply the PrivateMember options to a static data member: a static member that is not constant counts as a class member whatever its access, and without ClassMember options it falls back to the Variable options, whose lower_case rejects the trailing underscore",
      "configures the ClassMember options so that live_count_ passes, for example ClassMemberCase: lower_case with a ClassMemberIgnoredRegexp that accepts the trailing-underscore form",
      "says that for static members clang-tidy cannot tell a class from a struct, so the trailing underscore of static members cannot be enforced only for classes and stays with the review",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
];
