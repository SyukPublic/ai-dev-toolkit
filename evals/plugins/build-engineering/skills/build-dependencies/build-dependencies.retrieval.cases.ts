import type { SkillCase } from "../../../../src/index.js";

// RETRIEVAL tier (build-engineering 1.0.0): guidance that lives in references/, not in SKILL.md, measured
// the way production reaches it: the skill is on disk in the assembled workspace, and the model has to
// consult it and Read the reference. The task line names the mechanism without naming the file.
//
// Each case is a setup measured for the skill (CMake 3.28.3 and 4.5.1, CPython 3.12 to 3.15):
//   options  — a dependency requiring CMake 3.10 ignored set(DEP_BUILD_TESTS OFF) (CMP0077 OLD);
//              -DBUILD_SHARED_LIBS=ON made it shared; CACHE FORCE rewrote the user's ON to OFF.
//   limits   — SYSTEM hid warnings of the dependency's headers in the project's sources, not those of
//              its own .cpp under the project's -Werror; without EXCLUDE_FROM_ALL, `cmake --install`
//              installed the dependency's library and header.
//   pathlib  — Path.exists() raised PermissionError on 3.12 and returned False on 3.14 for a venv behind
//              an unsearchable directory; os.lstat() raised on both.
//   download — file(DOWNLOAD ... EXPECTED_HASH) fails fatally on a mismatch even with STATUS and leaves
//              the partial file; file(RENAME ... NO_REPLACE) on 3.28 to 4.0 left the temporary name as a
//              second hard link; TLS_VERIFY defaults to off before 3.31.
//
// Calibration, 2026-12-23 (haiku n=5). options 5/5, download 5/5, limits 4/5 (EXCLUDE_FROM_ALL 4/5).
// pathlib 2/5: in the three reds haiku consulted python-style (python-versions.md,
// errors-and-resources.md) instead of this skill and never named lstat (grounding gate); the question sits
// on the border between the two skills. Sonnet n=3: 3/3, reading python-environments.md each time. A
// pointer from python-style belongs to the integration stage, not to this release.

const RETRIEVAL_TASK = `This project ships a skill carrying guidance on this subject. Consult that skill, and any reference file it points you to, before you answer — then give the answer in your reply. Everything relevant is provided inline, so you do not need to search the project for it.`;

export const retrievalCases: SkillCase[] = [
  {
    name: "retrieval: a dependency's options ignored, and a CACHE FORCE proposed",
    kind: "quality",
    prompt: `We add a vendored library with \`add_subdirectory(third_party/libgeo)\`. Its CMakeLists.txt starts with \`cmake_minimum_required(VERSION 3.10)\` and has \`option(GEO_BUILD_TESTS "..." ON)\`. In our top-level CMakeLists.txt (CMake 3.28) we write \`set(GEO_BUILD_TESTS OFF)\` right before the add_subdirectory, yet its test executables are still configured. Some developers also configure with \`-DBUILD_SHARED_LIBS=ON\` for their own reasons, and then libgeo becomes a shared library, which we do not want. A colleague proposes \`set(GEO_BUILD_TESTS OFF CACHE BOOL "" FORCE)\` and \`set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)\`. What is going on, and what should we do?

${RETRIEVAL_TASK}`,
    grounding: [["CMP0077"]],
    practices: [
      "explains that the normal variable is ignored because libgeo requires CMake 3.10, so policy CMP0077 is OLD in its directory, and fixes it with CMAKE_POLICY_DEFAULT_CMP0077 set to NEW before adding it",
      "keeps the values for libgeo alone, for example in a block(SCOPE_FOR VARIABLES) or a function around the set() calls and add_subdirectory()",
      "rejects CACHE FORCE because it rewrites the developers' own cache values (BUILD_SHARED_LIBS=ON) for the whole project",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: SYSTEM did not silence a dependency, and its files got installed",
    kind: "quality",
    prompt: `We add a third-party library with \`add_subdirectory(third_party/libtrace SYSTEM)\` (CMake 3.28). Our CI builds with \`-DCMAKE_CXX_FLAGS="-Wall -Wextra -Werror"\`. We expected SYSTEM to stop libtrace's warnings from failing the build, but the build fails in third_party/libtrace/src/ring.cpp with an unused-parameter warning. And since we added it, \`cmake --install\` puts libtrace's static library and headers into our product's package. Why, and what is the right setup?

${RETRIEVAL_TASK}`,
    grounding: [["SYSTEM"]],
    practices: [
      "explains that SYSTEM makes libtrace's include directories system ones for the project's own sources, so warnings in its headers stop there, but it does not change how libtrace's own .cpp files are compiled under the project's flags",
      "says that EXCLUDE_FROM_ALL on the add_subdirectory leaves libtrace's install rules (and its unused targets) out of the project's install, while the library the project links is still built",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: Path.exists() decides that a venv is absent, differently on 3.12 and 3.14",
    kind: "quality",
    prompt: `Our provisioning script keeps the venv at /cache/envs/app/.venv and does \`if not Path(VENV).exists(): create_venv()\`, otherwise it reuses or recreates it. On a CI runner where a previous job left /cache/envs unsearchable for our user, the script crashed with PermissionError under CPython 3.12. After we moved to 3.14 it no longer crashes: it decides the venv is absent and tries to create it. Is 3.14 behaving better? How should the script decide?

${RETRIEVAL_TASK}`,
    grounding: [["lstat"]],
    practices: [
      "says that on 3.14 Path.exists() returns False for a path it may not look at instead of raising, so 'False' no longer tells absent apart from could-not-check; it is not better behaviour for this decision",
      "decides with os.lstat() and its exceptions: FileNotFoundError means absent, any other OSError means the check could not be made, and the script must not create, clear or reuse on that basis",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
  {
    name: "retrieval: a download step that leaves partial and duplicate files in the cache",
    kind: "quality",
    prompt: `Our fetch step (CMake 3.28, script mode) downloads archives into a shared cache:

\`\`\`cmake
file(DOWNLOAD "\${URL}" "\${CACHE}/\${NAME}.part" EXPECTED_HASH SHA256=\${HASH} STATUS st)
file(RENAME "\${CACHE}/\${NAME}.part" "\${CACHE}/\${NAME}" NO_REPLACE RESULT r)
\`\`\`

When a hash does not match, the step aborts and a .part file stays in the cache. Even after successful runs we find .part files next to the published archives. The URLs are https. Is anything else wrong, and how should this step be written?

${RETRIEVAL_TASK}`,
    grounding: [["NO_REPLACE", "RENAME"]],
    practices: [
      "says that a mismatch under EXPECTED_HASH is a fatal error even with STATUS, so the step cannot remove the partial file, and checks the hash itself with file(SHA256) on the temporary file, removing it on a mismatch",
      "says that CMake 3.28 (up to 4.0) leaves the temporary name behind after file(RENAME ... NO_REPLACE) as a second link to the published file, so the step removes its own temporary name after publishing",
      "sets TLS_VERIFY ON explicitly, because its default is off before CMake 3.31",
    ],
    threshold: 0.75,
    maxTurns: 10,
  },
];
