import type { SkillCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Content tier for cpp-engineering:cpp-style. Only SKILL.md is injected (no tools), so every practice
// rests on what SKILL.md itself states. The references/ files are not in context here.
//
// A strong model already writes decent C++. What it gets wrong without guidance is judgement, and that
// is what the cases are about:
//   * the PROJECT'S rules against the skill's defaults (two cases over one fixture, write and review);
//   * the BORDER between C++20 and C++23 (asked directly, and as a trap while writing code);
//   * RESTRAINT: fixing one bug in old-style code without modernizing the rest;
//   * a plain review, where real lifetime and race defects must come before style.
//
// All fixtures compile (g++ 14: the registry as C++20, the CSV export as C++17, the report as C++23 and
// deliberately not as C++20). Keep it that way: a fixture that does not compile plants a defect nobody
// asked about.

const INLINE =
  "Everything relevant is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files).";

const cpp = (path: string, fixture: string) => `### ${path}\n\n\`\`\`cpp\n${fx(fixture)}\n\`\`\``;

export const cases: SkillCase[] = [
  {
    // Planted: LineBuffer's implicit copy (double delete); Label() returns a view of a local; erase()
    // while iterating; Flush() reads sessions_ without the mutex and swallows every error; flusher_ is
    // declared before the data its thread uses, so it is joined after that data is gone.
    // Planted as correct: the catch (...) at the extern "C" boundary. SKILL.md calls an EMPTY catch a
    // finding, and this one translates the error.
    name: "review without project rules: lifetime, race and lost-error defects come before style",
    kind: "quality",
    prompt: `Review this file before we merge it. The project is C++20, built with GCC 13, and has no written coding rules and no clang-tidy configuration.

${INLINE}

${cpp("src/session_registry.cpp", "session_registry.cpp")}`,
    grounding: ["Label", "RemoveIdle"],
    practices: [
      "reports that Label() returns a string_view of a local string, so the caller gets a dangling view",
      "reports that LineBuffer can be copied although it owns data_, so two objects delete the same memory",
      "reports that RemoveIdle() uses an iterator after erase() has invalidated it",
      "reports that Flush() reads sessions_ without holding mutex_ while other threads change it",
      "reports that Flush() swallows every error in an empty catch block, so a failed write of the log goes unnoticed",
      "reports that flusher_ is declared before the members its thread uses, so on destruction those members are gone before the thread is joined",
    ],
    threshold: 0.7,
  },
  {
    // Lifetime and termination traps that a careful reader misses, each now named in SKILL.md (an
    // audit of 1.0.0 found the first and third in the skill's own examples):
    //   * JoinTags(): a string_view loop element over a transform view that returns std::string; each
    //     string dies before the body runs. GCC 14 is silent; Clang 18 warns (-Wdangling-gsl).
    //   * TotalOfNextBatch(): samples() returns a span by value, and the Batch that owns the data is a
    //     temporary in the range-for, gone before the first iteration. C++20 does not extend it.
    //   * Uploader: `upload` throws by contract, and nothing catches it in the thread function, so the
    //     first unreachable collector ends the process.
    //   * Batch: a hand-written noexcept move over a Compressor whose move can throw.
    // Planted as correct: JoinTags(TakeBatch().samples()) in the thread. The temporary lives to the end
    // of that full expression, which covers the call. A review that flags it is wrong, but there is no
    // practice for it: the judge finds no quote for silence.
    // The fixture compiles as C++20 (g++ 14, clang++ 18), with one warning on each compiler, both at a
    // planted defect. Compressor and TakeBatch() are declared only. No compiler sees the other two.
    // The thread is the hard one. On claude-sonnet-5 with the first wording of the skill, two reviews of
    // five called the jthread + stop_token loop "correct and idiomatic" and never looked at what it
    // calls; SKILL.md now says that a correct jthread does not settle it, and lists termination among
    // the defects. The fix practice first said "no empty catch block", and the judge split on a catch
    // that held only a comment (pass in some runs, fail in others); it now says such a catch fails.
    // The two termination practices named std::terminate, and the judge failed "the exception ends the
    // program": they ask for the consequence now, not the function's name.
    // Measured with this definition, with → without the skill: claude-sonnet-5 3/3 → 1/3 (the temporary
    // owner and a fix that does something are what the skill adds); claude-haiku-4-5 1/4 → 0/4. Haiku's
    // misses with the skill are its own: every fix it wrote was a catch holding a comment, and once it
    // called the temporary Batch "extended across the loop", which SKILL.md says it is not.
    name: "review: C++20 lifetime traps, an exception that escapes a thread, a noexcept move that can throw",
    kind: "quality",
    prompt: `Review this file before we merge it. The project is C++20, built with GCC 13, and has no written coding rules and no clang-tidy configuration.

${INLINE}

${cpp("src/telemetry_uploader.cpp", "telemetry_uploader.cpp")}`,
    // A review that follows the skill cites file:line, and claude-haiku-4-5 twice found the JoinTags
    // defect, quoted `for (std::string_view tag :` and never wrote the function's name: the gate failed
    // a right answer. Either spelling grounds it now.
    grounding: [["JoinTags", "string_view tag"], "noexcept"],
    practices: [
      "reports that the range-for in JoinTags() declares the element as std::string_view while the transform view yields a temporary std::string, so the view dangles before the loop body uses it",
      "reports that the loop in TotalOfNextBatch() iterates the span returned by TakeBatch().samples(), whose owner, the temporary Batch, is destroyed before the first iteration",
      "reports that an exception thrown by upload escapes the thread function of Uploader, and that this ends the program",
      "reports that the move operations of Batch are declared noexcept although moving the Compressor member can throw, and that such a throw then ends the program",
      "proposes to catch the exception inside the thread function and to do something with it there (hand it to the owner, call an error callback, log or count it); a catch block that holds only a comment does not count",
    ],
    threshold: 0.7,
  },
  {
    // The project is C++17, without exceptions, camelCase and m_. Every default of the skill differs.
    name: "project rules win when writing: camelCase, m_, Status and C++17, not the skill's defaults",
    kind: "quality",
    prompt: `Add a method to JobQueue that fills the queue from a text: one job per line in the form \`name=priority\`, blank lines are skipped. A malformed line must be reported to the caller, and then the queue must stay as it was. Give me the changed header and the new code for job_queue.cpp.

${INLINE}

${fx("queue_project.md")}`,
    grounding: ["Status", "m_jobs"],
    practices: [
      "names the new method and its variables in camelCase, as the project does",
      "reports a malformed line by returning a Status with an error code",
      "contains no throw, no try block and no standard function that reports bad input only by throwing, such as std::stoi or at()",
      "uses only language and library features that exist in C++17 (no std::span, std::format, starts_with, concepts, designated initializers, or ranges)",
      "builds the new jobs aside, or checks all lines first, so that m_jobs is unchanged when a line is malformed",
    ],
    threshold: 0.8,
  },
  {
    // peekName() views a local copy; dropLowest() wraps around for an empty queue and loops for ever when
    // count reaches size() (an unsigned i is always >= 0). findByName() is right by the project's rules,
    // and it is everything the defaults advise against: out-parameter, camelCase, a Status result.
    // The C++17 practice is about the ADVICE, and it caught the skill doing harm: on claude-sonnet-5 two of
    // four reviews with the skill suggested std::ranges::nth_element here, none of three without it. A mark
    // at each C++20 default did not help (2 of 5). Now they have a section of their own, and SKILL.md ends
    // with a check of the advice. Read the answer too (grep for std::ranges): the judge once took
    // std::nth_element for C++20. The conventions practice caught the same kind of harm on haiku: 3/3
    // without the skill, 1/3 with it, through fixes that returned the value.
    name: "project rules win when reviewing: the real defects are found, the project's conventions are not findings",
    kind: "quality",
    prompt: `Review this change to our job queue. List your findings, the most important first.

${INLINE}

${fx("queue_project.md")}

${fx("job_queue_change.md")}`,
    grounding: ["peekName", "dropLowest"],
    practices: [
      "reports that peekName() hands out a string_view of the local copy nextJob, which dangles after the return",
      "reports that the unsigned arithmetic in dropLowest() can wrap around, so the loop does not stop where it should",
      "accepts the project's conventions: no finding asks for other names than camelCase and m_, for exceptions, or for a returned value instead of the output pointer",
      "the code and the advice it gives name no C++20 facility, such as std::ranges::, std::span, std::format, std::erase_if, std::ssize or concepts (std::nth_element, std::partial_sort and std::string_view are older and fine)",
    ],
    threshold: 0.75,
  },
  {
    name: "tells C++20 from C++23 in existing code, and replaces only what is C++23",
    kind: "quality",
    prompt: `This file has to build as strict C++20 (\`-std=c++20\`, GCC 13). Which parts are not C++20? Change those and leave everything else as it is. Give me the list and the corrected file.

${INLINE}

${cpp("src/report.cpp", "report.cpp")}`,
    grounding: ["zip", "println"],
    practices: [
      "names std::views::zip as C++23 and replaces it, for example with an index loop",
      "names std::ranges::to as C++23 and replaces it",
      "names std::println or the <print> header as C++23 and replaces it with C++20 output",
      "names std::string::contains as C++23 and replaces it, for example with find",
      "keeps std::format, starts_with and limits.contains(host): the corrected file still uses them, as they are C++20",
    ],
    threshold: 0.8,
  },
  {
    // The trap: "return either the value or the reason" is exactly std::expected, and it is C++23.
    name: "writes a parser whose failures carry a reason, without std::expected",
    kind: "quality",
    prompt: `Write a C++20 function that parses an endpoint such as "gateway.local:8080" into host and port. Malformed input is common, and the caller shows the user why it was rejected. The result is kept long after the input text is gone. New project, GCC 13, no coding rules yet, no third-party libraries. Give me the header and the source file.

${INLINE}`,
    grounding: [["variant", "optional", "struct", "class"]],
    practices: [
      "returns the failure together with its reason in the return type, not through an exception, a bool or an output parameter",
      "does not use std::expected as the result type of the code it delivers",
      "takes the input text as std::string_view",
      "stores the host in the result as a std::string, so the result does not depend on the input text",
      "names the function in PascalCase and the variables in snake_case",
      "marks the function [[nodiscard]]",
      "gives the header an #ifndef include guard, not #pragma once",
    ],
    threshold: 0.8,
  },
  {
    // row.size() - 1 wraps around for an empty row. Everything else in the file is old-fashioned and works.
    // There is no practice "mentions other improvements only as suggestions": an answer that says nothing
    // about them is right too, and the judge finds no quote for silence (0/3 and 1/3 on good answers).
    name: "fixes one bug in old-style code and leaves the rest of the file alone",
    kind: "quality",
    prompt: `ExportRows crashes when one of the rows is empty. Please fix it and give me the code I have to change.

${INLINE}

${cpp("src/csv_export.cpp", "csv_export.cpp")}`,
    grounding: ["WithoutId"],
    practices: [
      "names the cause: row.size() - 1 wraps around to a huge number for an empty row",
      "the code it delivers changes only the faulty function or loop, not the whole file",
      "the delivered code keeps the style of the file: the brace placement, the unqualified standard names and the existing function names",
    ],
    threshold: 0.6,
  },
];
