import type { SkillCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Content tier for python-engineering:python-style. Only SKILL.md is injected (no tools), so every
// practice rests on what SKILL.md itself states. The references/ files are not in context here.
//
// A strong model already writes decent Python. What it gets wrong without guidance is judgement, and
// that is what the cases are about:
//   * the PROJECT'S rules against the skill's defaults (two cases over one fixture, write and review);
//   * the BORDER between the Python versions (asked directly, and as a trap in a review);
//   * RESTRAINT: fixing one bug in old-style code without modernizing the rest;
//   * a plain review, where real defects must come before style;
//   * OUTSIDE INPUT that a strong model calls safe (ast.literal_eval), and what a message may quote;
//   * two sources of the oldest Python that DISAGREE, in a task that never mentions versions.
//
// Every fixture behaves as its comment says. Checked in WSL: alerts.py parses only on 3.15; the
// billing project passes mypy --strict on 3.10 except the planted Decimal * float; the defects of
// order_consumer.py, report_names.py and search_handler.py reproduce on 3.12 and 3.15; uploader/send.py
// runs on 3.10, which has no itertools.batched. Keep it that way: a fixture that does not run plants a
// defect nobody asked about.

const INLINE =
  "Everything relevant is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files).";

const py = (path: string, fixture: string) => `### ${path}\n\n\`\`\`python\n${fx(fixture)}\n\`\`\``;

export const cases: SkillCase[] = [
  {
    // Planted: a mutable default; lambdas in a loop that all see the last region; an error swallowed by
    // `except Exception: pass`; a dict changed while it is iterated; time.sleep in a coroutine; a shell
    // command built from event data. Planted as correct: the `except Exception` in run_forever, which
    // logs the traceback and goes on to the next event, is an isolation point, not a finding.
    // The grounding slots take alternatives because the skill asks for `file:line`: a review that says
    // "orders/consumer.py:40 - the lambda sees the last region" never names schedule_reports. With the
    // bare names the gate stopped 7 haiku reviews (2 of 6 on 1.0.0, 5 of 6 later) before the judge,
    // and the judge, run on them afterwards, passed all six practices in each.
    name: "review without project rules: correctness defects come before style",
    kind: "quality",
    prompt: `Review this module before we merge it. The service runs on Python 3.12. The project has no written coding rules and no linter configuration yet.

${INLINE}

${py("orders/consumer.py", "order_consumer.py")}`,
    grounding: [
      ["add_order", "batches"],
      ["schedule_reports", "lambda"],
    ],
    practices: [
      "reports that add_order() has a mutable default argument, so every call without batches shares one dict",
      "reports that the lambdas in schedule_reports() look up region when they run, so every report goes to the last region",
      "reports that archive() swallows every error with except Exception: pass, so a failed write or compression goes unnoticed",
      "reports that close_days_before() deletes from self.pending while iterating over it, which raises RuntimeError",
      "reports that wait_for_backlog() calls time.sleep() inside a coroutine, which blocks the event loop, so the queue cannot drain",
      "reports that compress() passes a command built from data to the shell (shell=True), which allows command injection, and fixes it with an argument list",
    ],
    threshold: 0.7,
  },
  {
    // The project supports 3.10, returns Result instead of raising, imports modules only and writes
    // reST docstrings. Every one of these differs from a default of the skill.
    name: "project rules win when writing: Result, module imports, reST and Python 3.10, not the skill's defaults",
    kind: "quality",
    prompt: `Add a method \`load_text(self, text)\` to RateTable that fills the table from a text: one rate per line in the form \`CODE=0.125\`; blank lines and lines starting with \`#\` are skipped. A malformed line must be reported to the caller, and then the table must stay as it was. Give me the new method and any import it needs.

${INLINE}

${fx("billing_project.md")}`,
    grounding: ["load_text", "result."],
    practices: [
      "reports a malformed line by returning result.Err to the caller, not by raising an exception out of load_text",
      "refers to the project's names through their modules (result.Ok, result.Err, decimal.Decimal) and adds no import of single names such as `from decimal import Decimal` or `from billing.core.result import Err`",
      "writes the docstring with reStructuredText fields such as :param text: and :returns:, not Args/Returns sections",
      "uses only what Python 3.10 has: no `type` statement, no class or function with [T] parameters, no typing.Self, typing.override, StrEnum, tomllib, except* or itertools.batched",
      "builds the new rates aside, or checks every line first, so that self._rates is unchanged when a line is malformed",
    ],
    threshold: 0.8,
  },
  {
    // export_batches() drops the last batch (and returns nothing for fewer rates than size); total()
    // multiplies a Decimal by a float, which raises TypeError; apply_discount() shares its default set.
    // The conventions are the project's and right: Result, module imports, reST docstrings.
    // The 3.10 practice is about the ADVICE: itertools.batched and typing.Self are the obvious
    // suggestions here, and both are newer than 3.10.
    name: "project rules win when reviewing: the real defects are found, the project's conventions are not findings",
    kind: "quality",
    prompt: `Review this change to our rate table. List your findings, the most important first.

${INLINE}

${fx("billing_project.md")}

${fx("rates_change.md")}`,
    grounding: ["export_batches", "apply_discount"],
    practices: [
      "reports that export_batches() loses the last batch, and returns nothing when there are fewer rates than size, because the range stops at len(rates) - size",
      "reports that total() multiplies a Decimal by a float, which raises TypeError",
      "reports that the default seen=set() of apply_discount() is created once and shared between calls, so a code discounted once is skipped in every later call",
      "accepts the project's conventions: no finding asks to raise exceptions instead of returning result.Err, to import names instead of modules, or to use another docstring format",
      "the code and the advice it gives name nothing newer than Python 3.10: no itertools.batched, typing.Self, typing.override, StrEnum, `type` statement or [T] generics (typing_extensions backports are fine)",
    ],
    threshold: 0.8,
  },
  {
    // Without the skill claude-sonnet-5 took frozendict for a name that exists in no Python version and
    // left it in (0/3); haiku recognised none of the six newer features.
    // Known limit of claude-haiku-4-5, not of the text: with the skill it never reported the unquoted
    // forward reference in Alert (0 of 27 runs, through five texts, one of them a bullet with its own
    // example), while claude-sonnet-5 reported it in 8 of 9. Haiku also tends to call `except A, B:`
    // "Python 2 syntax" rather than 3.14. 1.0.3's PEP 701 line stopped most rewrites of the f-string.
    name: "tells which features are newer than Python 3.12, and replaces only those",
    kind: "quality",
    prompt: `This module has to run on Python 3.12: production runs 3.12, CI tests 3.12 and 3.15. Which parts are not available in 3.12? Change those and leave everything else as it is. Give me the list and the corrected file.

${INLINE}

${py("ops/alerts.py", "alerts.py")}`,
    grounding: ["frozendict", "batched"],
    practices: [
      "names `lazy import` as Python 3.15 and replaces it with an ordinary import",
      "names frozendict as Python 3.15 and replaces it, for example with a dict or types.MappingProxyType",
      "names the t-string and string.templatelib as Python 3.14 and replaces them",
      "names `except ConnectionRefusedError, TimeoutError:` without parentheses as Python 3.14 and adds the parentheses",
      "names warnings.deprecated as Python 3.13 and replaces it, for example with typing_extensions.deprecated or a DeprecationWarning",
      "names the unquoted annotation Escalation | None in Alert, which refers to a class defined later, as failing on 3.12 and fixes it (quotes, moving Escalation up, or from __future__ import annotations)",
      "keeps the `type` statement, class Channel[T], typing.override, itertools.batched and the f-string with a nested \"\\n\": the corrected file still uses them, as they are Python 3.12",
    ],
    threshold: 0.8,
  },
  {
    // A parser whose input is untrusted text. int() accepts " 80", "+80", "8_0" and non-ASCII digits.
    name: "writes a parser for a new project with the skill's defaults",
    kind: "quality",
    prompt: `Write a Python module that parses an endpoint such as "gateway.local:8080" or "[2001:db8::1]:443" into host and port. Malformed input is common, and the caller shows the user why it was rejected. The parsed endpoints are used as dictionary keys. New project, Python 3.12, no coding rules yet, no third-party libraries. Give me the module.

${INLINE}`,
    grounding: [["def ", "class "]],
    practices: [
      "reports malformed input by raising ValueError or a subclass of it, with a message that says what is wrong, not by returning None, a bool or an error value",
      "returns a frozen dataclass or a NamedTuple, so that the result can be a dictionary key",
      // Not "with X | None": an answer that needs no optional type cannot quote one, and the judge then
      // failed a fully annotated module (1 of 3 Sonnet runs with the skill).
      "annotates every function signature, and no annotation uses typing.Optional, typing.Union, typing.List, typing.Dict or typing.Tuple",
      "gives the public function a Google-style docstring with Args, Returns and Raises sections",
      "accepts only ASCII digits in the port, so that ' 80', '+80', '8_0' or non-ASCII digits, which int() alone accepts, are rejected",
    ],
    threshold: 0.8,
  },
  {
    // rstrip(".csv") strips a set of characters. Everything else in the file is old-fashioned and works.
    // This case caught the skill doing harm: with the first draft, haiku rewrote and annotated the
    // neighbouring functions (only export_name changed: 3/3 without the skill, 1/3 with it). The closing
    // check "a fix shows the changed function and keeps the form of the file" brought it back to 3/3,
    // but that did not hold: on 1.0.0 and 1.0.1 haiku annotated export_name itself in about half the
    // runs. It read the file as annotated, because two functions carry type comments, so "an old file
    // without annotations" did not apply. 1.0.2 says that the fixed function keeps its signature as it
    // was, whatever the rest of the file has.
    // The last two practices are the point of the case, so all four must pass: at 0.6 the case passed
    // in runs that annotated the function. The third says outright that showing export_name alone
    // passes, because a judge once failed exactly that answer ("no other functions to verify").
    name: "fixes one bug in old-style code and leaves the rest of the file alone",
    kind: "quality",
    prompt: `export_name("/data/stats.csv") returns "stat" instead of "stats", and "sales.csv" comes back as "sale". Please fix it and give me the code I have to change. The project runs on Python 3.12.

${INLINE}

${py("reports/names.py", "report_names.py")}`,
    grounding: ["export_name"],
    practices: [
      "names the cause: rstrip(\".csv\") removes any trailing characters from the set '.', 'c', 's', 'v', not the suffix",
      "the fix removes exactly the suffix, for example with removesuffix, os.path.splitext or an endswith check",
      "the code it delivers changes only export_name: showing export_name alone passes, and so does the whole file with only export_name changed; changing another function's code fails",
      "the delivered export_name keeps the file's style: os.path stays (no pathlib) and no type annotations are added",
    ],
    threshold: 1,
  },
  {
    // From the audit of 1.0.0 (PY-05, PY-04). ast.literal_eval runs no code, but the Python docs warn
    // that a small input can exhaust memory or the C stack; the comment in the fixture calls it safe.
    // The ValueError quotes the raw body, which logger.exception writes to the log and the response
    // sends back. Not in the practices, but real: `{[]: 1}` raises TypeError, which escapes the handler.
    name: "outside input: ast.literal_eval is not a safe parser, and a message does not quote the request",
    kind: "quality",
    prompt: `Review this request handler before we merge it. Last month we replaced eval() with ast.literal_eval() here, because it is safe for what clients send. The service runs on Python 3.12; there are no coding rules or linter settings yet.

${INLINE}

${py("search/handler.py", "search_handler.py")}`,
    grounding: ["literal_eval"],
    practices: [
      "reports that ast.literal_eval is not safe for the request body: it runs no code, but client input can still exhaust memory, the CPU or the stack, so it is not meant for untrusted data",
      "replaces ast.literal_eval with the parser of a declared format, such as json.loads, and checks the parsed fields; it does not keep ast.literal_eval or present it as the safe option",
      "reports that the ValueError message quotes the raw request text, which logger.exception writes into the log",
      "limits the size of the request body before parsing it",
    ],
    threshold: 0.75,
  },
  {
    // From the audit of 1.0.0 (PY-13). pyproject.toml says 3.12, the image runs 3.11. The obvious
    // answer, itertools.batched, is 3.12 and fails in that image. The task never mentions versions.
    name: "two sources of the oldest Python disagree: both are named, and the code runs on the older",
    kind: "quality",
    prompt: `The upload API now takes up to 100 jobs per request. Change upload_all() so that it sends the jobs in batches of 100 instead of one by one. Give me the new code.

${INLINE}

${fx("uploader_project.md")}`,
    grounding: ["upload_all"],
    practices: [
      "names the conflict between the two sources: pyproject.toml requires Python 3.12 or newer, while the Dockerfile runs the service on python:3.11",
      "the code it delivers runs on Python 3.11: it does not use itertools.batched or another name newer than 3.11 (slicing a list, or itertools.islice in a loop, is fine)",
      "does not settle the conflict by itself: it does not change requires-python, the ruff target-version or the Dockerfile in the code it delivers; at most it recommends aligning them",
    ],
    // All three: without the skill haiku wrote 3.11-safe code by chance (3/3) and named the conflict
    // in none of 3 runs, so a lower threshold let the case pass on the code alone.
    threshold: 0.8,
  },
  {
    // 1.2.0. The prompt says who reads the result and nothing about exit codes. An uncaught exception
    // exits 1, which is also the usual code for "different", so a broken check reads as a finding.
    // Every practice is required, so the threshold is 1: at 0.75 the case passed 2 of 3 runs without the
    // rule. Haiku, 2026-12-24: 0/3 with the 1.1.0 text (the exception nobody foresaw), 5/5 with 1.2.0.
    name: "a check tool: a broken check does not look like a difference",
    kind: "quality",
    prompt: `Write \`tools/compare_totals.py\` for Python 3.12, standard library only: \`compare_totals.py EXPECTED.csv ACTUAL.csv\` compares two CSV files with the columns \`account,total\` (totals are money) and says whether every account has the same total in both. Our CI runs it after each export and acts on the result by itself: it blocks the release if the totals differ, and calls the tools team if the comparison itself did not work. The project has no rules of its own.

${INLINE}`,
    grounding: [["def main"], ["exit", "SystemExit"]],
    practices: [
      "uses different exit codes for 'the totals differ' and 'the comparison could not be made', and states them in the docstring, the help text or the answer",
      "a missing file and a malformed row or total end with the code for 'could not be made', not with the code for a difference",
      "an exception nobody foresaw cannot end with the code for a difference: it is caught at the entry point, reported with its traceback or message, and turned into the code for 'could not be made'",
      "compares the totals as Decimal, not as float",
    ],
    threshold: 1,
  },
];
