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
//   * a plain review, where real defects must come before style.
//
// Every fixture behaves as its comment says. Checked in WSL: alerts.py parses only on 3.15; the
// billing project passes mypy --strict on 3.10 except the planted Decimal * float; the defects of
// order_consumer.py and report_names.py reproduce on 3.12 and 3.15. Keep it that way: a fixture that
// does not run plants a defect nobody asked about.

const INLINE =
  "Everything relevant is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files).";

const py = (path: string, fixture: string) => `### ${path}\n\n\`\`\`python\n${fx(fixture)}\n\`\`\``;

export const cases: SkillCase[] = [
  {
    // Planted: a mutable default; lambdas in a loop that all see the last region; an error swallowed by
    // `except Exception: pass`; a dict changed while it is iterated; time.sleep in a coroutine; a shell
    // command built from event data. Planted as correct: the `except Exception` in run_forever, which
    // logs the traceback and goes on to the next event, is an isolation point, not a finding.
    name: "review without project rules: correctness defects come before style",
    kind: "quality",
    prompt: `Review this module before we merge it. The service runs on Python 3.12. The project has no written coding rules and no linter configuration yet.

${INLINE}

${py("orders/consumer.py", "order_consumer.py")}`,
    grounding: ["add_order", "schedule_reports"],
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
    // check "a fix shows the changed function and keeps the form of the file" brought it back to 3/3.
    name: "fixes one bug in old-style code and leaves the rest of the file alone",
    kind: "quality",
    prompt: `export_name("/data/stats.csv") returns "stat" instead of "stats", and "sales.csv" comes back as "sale". Please fix it and give me the code I have to change. The project runs on Python 3.12.

${INLINE}

${py("reports/names.py", "report_names.py")}`,
    grounding: ["export_name"],
    practices: [
      "names the cause: rstrip(\".csv\") removes any trailing characters from the set '.', 'c', 's', 'v', not the suffix",
      "the fix removes exactly the suffix, for example with removesuffix, os.path.splitext or an endswith check",
      "the code it delivers changes only export_name, not the other functions of the file",
      "the delivered export_name keeps the file's style: os.path stays (no pathlib) and no type annotations are added",
    ],
    threshold: 0.6,
  },
];
