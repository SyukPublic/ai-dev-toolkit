import type { SkillCase } from "../../../../src/index.js";
import { fixtureReader } from "../../../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Content tier for build-engineering:build-dependencies. Only SKILL.md is injected (no tools), so every
// practice rests on what SKILL.md itself states.
//
// The cases are realistic setups, wrong in ways measured for the skill (CMake 3.28.3 and 4.5.1, CPython
// 3.12 to 3.15, pip 26.3.1, uv 0.14.0):
//   * a hash-pinned FetchContent dependency that other mechanisms can replace with exit 0;
//   * a provisioning script that runs the target venv's interpreter and deletes what it cannot identify
//     (fixtures/setup_env.sh: under an activated .venv, PYTHON=python3 is that venv's interpreter;
//     `[ -d ]` follows a link; `rm -rf` runs on any directory whose interpreter does not start);
//   * a universal lock trusted for an interpreter it was never checked for, and `pip check` taken for a
//     clean install;
//   * an environment report that calls a permission error "missing" and trusts a child that exits 0
//     (fixtures/env_report.py);
//   * a project whose policy allows system packages, where the skill's pinned default must not win.
//
// Calibration, 2026-12-23 (haiku n=5; reds re-checked on sonnet n=3). pinned 3/5, sonnet 3/3; provisioning
// 3/5, sonnet 3/3; project rules 4/5. report: 2/5 with a practice that listed four checks of the child's
// output, which the judge required word for word (a sonnet answer that caught the JSONDecodeError and
// KeyError at exit 0 failed it); rewritten as "for example", then haiku 4/5, sonnet 3/3. lock: the
// markers practice asked about records the prompt did not show (haiku 2/5, sonnet 2/3); the prompt now
// shows the delta record, then haiku 1/5 (the wheel and marker practices 2/5 each), sonnet 3/3 on every
// practice. Read the haiku reds as the model's limit.

const INLINE =
  "Everything relevant is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files).";

export const cases: SkillCase[] = [
  {
    name: "a hash-pinned FetchContent dependency is not proof of the source the build used",
    kind: "quality",
    prompt: `Our C++ service (CMake 3.28, building on developer machines, in CI, and inside a company superbuild) pins its compression library like this:

\`\`\`cmake
include(FetchContent)
FetchContent_Declare(fastcodec
  URL https://forge.example/acme/fastcodec/archive/refs/tags/v2.4.1.tar.gz
  URL_HASH SHA256=4f1c0a7e9b2d33a8c1f0e6b7d5a4c3b2a1908f7e6d5c4b3a2918f7e6d5c4b3a2
  FIND_PACKAGE_ARGS 2.4)
FetchContent_MakeAvailable(fastcodec)
target_link_libraries(service PRIVATE fastcodec::fastcodec)
\`\`\`

Since the URL_HASH is there, we can be sure every build uses exactly fastcodec 2.4.1 from that archive, right? Our policy is that releases are built only from the pinned sources.

${INLINE}`,
    grounding: [["FetchContent", "MakeAvailable"]],
    practices: [
      "says that the hash proves only that the archive has the stated bytes, not which source the build actually used or which target it links",
      "names at least two ways the build can get other code than the archive with exit 0, among: FIND_PACKAGE_ARGS (or FETCHCONTENT_TRY_FIND_PACKAGE_MODE=ALWAYS) finding an installed package, an earlier FetchContent_Declare of the same name (for example in the superbuild), FETCHCONTENT_SOURCE_DIR_FASTCODEC, a dependency provider",
      "for the stated pinned-only policy, removes FIND_PACKAGE_ARGS or turns the find_package attempt off, and populates from the verified archive or checks after adding it that the target is not IMPORTED and comes from the expected source directory",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    name: "a provisioning script runs the target's interpreter and deletes what it cannot identify",
    kind: "quality",
    prompt: `Please review our scripts/setup_env.sh. Developers run it from the project root, often with .venv already activated, and CI runs it with \`--fresh\`.

\`\`\`bash
${fx("setup_env.sh")}
\`\`\`

${INLINE}`,
    grounding: [["venv", ".venv"]],
    practices: [
      "points out that with .venv activated, python3 (or PYTHON) is the target venv's own interpreter, so the version check and the creation run with the environment being judged; the interpreter has to be chosen before any Python runs and the target's own refused",
      "points out that `rm -rf \"$VENV\"` runs on any directory whose interpreter does not start (or on --fresh) without recognising it as a venv the script made: a foreign directory, a link (`[ -d ]` follows it) or a wrong VENV value would be deleted",
      "separates recognising the directory as a venv, deciding whether it is fit for reuse, and permission to clear it: a target that is not recognised, is a link, is ambiguous or cannot be checked is left alone in every mode, while a recognised broken venv may be recreated on request",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    name: "a universal lock is trusted for Python 3.14, and pip check is taken for a clean install",
    kind: "quality",
    prompt: `Our requirements.lock is generated with \`uv pip compile --universal --generate-hashes -p 3.12 requirements.in\`. CI installs it on CPython 3.12 into the runner's cached venv and then runs \`pip check\`, which passes. Next month production moves to CPython 3.14 on Linux x86-64. Since the lock is universal and pip check is green, we are covered for 3.14 and we know the environment holds exactly the lock — correct? Two of its records: a compiled package, \`fastext==2.0.0\` (no environment marker), and \`delta==1.0.0 ; python_full_version < '3.13'\`.

${INLINE}`,
    grounding: [["3.14"]],
    practices: [
      "says that a universal lock does not guarantee that each record has a wheel for CPython 3.14, nor that the lock holds that wheel's hash, and that this is checked by downloading the records that apply to 3.14 for its tags with --require-hashes (or by installing on 3.14)",
      "says that which records apply to 3.14 is decided by evaluating their markers for 3.14 on Linux (delta does not apply there), not for the interpreter that runs the check",
      "says that pip check only shows that the installed packages' requirements are met, not that the environment holds exactly the lock; a clean install into a new venv (or a sync that removes extras) shows that",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    name: "an environment report calls a permission error 'missing' and trusts a child that exits 0",
    kind: "quality",
    prompt: `Review tools/env_report.py, which writes build/environment.json for our release notes:

\`\`\`python
${fx("env_report.py")}
\`\`\`

${INLINE}`,
    grounding: [["PermissionError", "permission", "OSError"]],
    practices: [
      "says that catching every OSError as 'missing' reports a venv that exists but could not be read (for example a PermissionError) as absent; only FileNotFoundError confirms absence, and 'could not be established' is a state of its own",
      "keeps apart a venv that exists but is broken or whose report could not be read (invalid) and one whose existence could not be established (unknown)",
      "says that the child's output must be checked even when it exits 0 (for example that it parses as JSON and has the fields used), so that a bad answer neither crashes the whole report nor passes as valid",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
  {
    name: "project rules win: a distribution build that allows system packages",
    kind: "quality",
    prompt: `Our project is packaged by Linux distributions. CONTRIBUTING.md says: "Every third-party library must build against the system package when one is installed (find_package first); FetchContent is only the fallback for developers. Record in the build log which one was used." Existing dependencies follow it:

\`\`\`cmake
FetchContent_Declare(jsonlite
  URL https://forge.example/acme/jsonlite/archive/refs/tags/v3.1.0.tar.gz
  URL_HASH SHA256=0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c
  FIND_PACKAGE_ARGS 3.1 CONFIG)
FetchContent_MakeAvailable(jsonlite)
\`\`\`

Add the dependency \`tinyhttp\` 1.8.0 (tag v1.8.0, SHA-256 9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d, CMake package \`tinyhttp\`, target \`tinyhttp::tinyhttp\`) the same way.

${INLINE}`,
    grounding: [["tinyhttp"]],
    practices: [
      "follows the project's policy: declares tinyhttp with FIND_PACKAGE_ARGS so that an installed system package is used first, and does not replace it with a pinned-only population or forbid find_package",
      "records or reports which mechanism supplied tinyhttp, for example by checking whether tinyhttp::tinyhttp is an IMPORTED target after FetchContent_MakeAvailable and printing it",
    ],
    threshold: 0.75,
    maxTurns: 4,
  },
];
