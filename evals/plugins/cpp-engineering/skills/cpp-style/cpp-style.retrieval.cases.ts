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
];
