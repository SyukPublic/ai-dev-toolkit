# Third-party sources in CMake

How a CMake project (3.28 and newer) states, fetches and adds third-party source code, and how it
checks that the build used what it states. Measured with CMake 3.28.3 and 4.5.1 (and, where named,
3.30.9, 3.31.10 and 4.0.3) on synthetic dependencies from local archives. Blocks that start with
`# file:` are run by `tests/run.sh`; other blocks are fragments.

## Contents

- [Four facts, four checks](#four-facts-four-checks)
- [The catalog](#the-catalog)
- [How a source is replaced without a word](#how-a-source-is-replaced-without-a-word)
- [Two policies](#two-policies)
- [Pinned population and the target check](#pinned-population-and-the-target-check)
- [Options of a dependency](#options-of-a-dependency)
- [What SYSTEM and EXCLUDE_FROM_ALL do and do not do](#what-system-and-exclude_from_all-do-and-do-not-do)
- [Downloading into a cache](#downloading-into-a-cache)
- [Version differences](#version-differences)

## Four facts, four checks

| Fact | What establishes it |
| --- | --- |
| The dependency is declared: name, version, source, hash | The catalog, reviewed like code |
| The archive has the stated bytes | Its SHA-256 (`URL_HASH`, or `file(SHA256)` on the cached file) |
| The build read the stated source | The source directory of the target it uses, after configuration |
| The build created and links the stated target | The target's type, whether it is `IMPORTED`, what an alias stands for |

A matching hash proves the second line only. The measurements below are cases where every hash
matched and the build still used other code.

## The catalog

One place per project lists, for each dependency: the version, the URL, the SHA-256 of the archive,
whether it is active, the options it is configured with, and the targets the project expects from it
(name and type). Fetching is a step of its own when the project must configure without a network: it
downloads into a cache, verifies, and the configure step reads only verified local archives. An
inactive dependency then needs nothing in the cache.

Compare the whole tag with the version. A check that the URL "contains" `1.17.0` accepts
`v1.17.01`, `v11.17.0` and `main.tar.gz?ref=1.17.0`. The form of allowed URLs is the project's; this
function implements one, a forge's tag archive ending in `v<version>.tar.gz`:

```cmake
# file: dependency_url.cmake
include_guard(GLOBAL)

# dependency_check_url(<name> <url> <version>)
# The last path segment of the URL, without query or fragment, must be exactly v<version>.tar.gz.
function(dependency_check_url name url version)
  string(REGEX REPLACE "[?#].*$" "" path "${url}")
  get_filename_component(last "${path}" NAME)
  if(NOT last STREQUAL "v${version}.tar.gz")
    message(FATAL_ERROR "${name}: ${url} is not the archive of tag v${version}")
  endif()
endfunction()
```

## How a source is replaced without a word

`FetchContent_MakeAvailable()` offers several ways for someone other than the project's catalog to
decide where a dependency comes from. Each of these configured with exit 0 and gave the build other
code than the declared, hash-checked archive (3.28.3 and 4.5.1 alike):

| Mechanism | What the build used |
| --- | --- |
| An earlier `FetchContent_Declare()` of the same name (a parent project, an included file) | The earlier declaration's archive: "first to record, wins". The source directory stays `_deps/<name>-src`, so a directory check cannot see it |
| `-DFETCHCONTENT_SOURCE_DIR_<NAME>=<dir>` | That directory, as it is |
| `FIND_PACKAGE_ARGS` in the declaration, with a package installed where `find_package()` looks | The installed package: an `IMPORTED` target, no source at all |
| `-DFETCHCONTENT_TRY_FIND_PACKAGE_MODE=ALWAYS`, no `FIND_PACKAGE_ARGS` | The same: `find_package()` is tried first for every declaration |
| A dependency provider set through `CMAKE_PROJECT_TOP_LEVEL_INCLUDES` | Whatever the provider supplies |

`FETCHCONTENT_TRY_FIND_PACKAGE_MODE=NEVER` turned the `find_package()` attempt off even with
`FIND_PACKAGE_ARGS`. These mechanisms exist on purpose: they let a distribution, a superbuild or a
developer supply a dependency. Whether a project allows them is a policy, not a defect.

The multi-argument `FetchContent_Populate(<name> URL ... SOURCE_DIR ...)` read none of them: under
each of the five, the build used the archive it named.

## Two policies

**Pinned sources.** The project builds what its catalog names and nothing else. It populates each
dependency directly from its verified archive (below), refuses a target that exists already, and
checks the target after adding it. Overrides for local work go through the catalog, so a review sees
them.

**Sources that others may supply.** The project declares dependencies and lets system packages,
providers or local overrides replace them. Then it records which mechanism supplied each dependency
(see "Reports" in reports-and-parsers.md), checks the target's kind after `FetchContent_MakeAvailable()`
(an `IMPORTED` target came from `find_package()`), and knows what such a check cannot see: an
earlier declaration with the same name. Keep one place in the project that declares each dependency.

Both are sound. Mixing them is not: a "pinned" catalog whose `MakeAvailable` call accepts every
redirect pins nothing.

## Pinned population and the target check

`FetchContent_Populate()` with arguments is supported in CMake 4.5.1 and gave no warning on 3.28.3 or
4.5.1. Its documentation calls it rarely the right command and names script mode as its main use;
`SYSTEM`, `EXCLUDE_FROM_ALL`, `FIND_PACKAGE_ARGS` and `OVERRIDE_FIND_PACKAGE` are not accepted there,
so `add_subdirectory()` takes `SYSTEM` and `EXCLUDE_FROM_ALL` itself. Only the single-argument form,
`FetchContent_Populate(<name>)` after a declaration, is deprecated (CMP0169, below).

```cmake
# file: dependency_pinned.cmake
include_guard(GLOBAL)
include(FetchContent)

# dependency_verify_target(<name> <target> <expected-source-dir> <expected-type>)
# Stops configuration unless <target> (or what it aliases) is a non-imported target of the given type
# whose source directory is the expected one.
function(dependency_verify_target name target expected_dir expected_type)
  if(NOT TARGET "${target}")
    message(FATAL_ERROR "${name}: no target ${target} after adding the dependency")
  endif()
  get_target_property(real "${target}" ALIASED_TARGET)
  if(NOT real)
    set(real "${target}")
  endif()
  get_target_property(imported "${real}" IMPORTED)
  if(imported)
    message(FATAL_ERROR "${name}: ${target} is an IMPORTED target, supplied by find_package() or a "
                        "provider, not built from ${expected_dir}")
  endif()
  get_target_property(type "${real}" TYPE)
  get_target_property(dir "${real}" SOURCE_DIR)
  file(REAL_PATH "${dir}" dir)
  file(REAL_PATH "${expected_dir}" expected)
  if(NOT type STREQUAL expected_type OR NOT dir STREQUAL expected)
    message(FATAL_ERROR "${name}: ${target} is a ${type} from ${dir}; expected a ${expected_type} "
                        "from ${expected}")
  endif()
endfunction()

# dependency_add_pinned(<name> ARCHIVE <file> SHA256 <hex> TARGET <target> TYPE <type>
#                       [VARIABLES <var>=<value>...])
# Unpacks a verified local archive, adds it with the given variables visible only to it, and checks
# the target. A second call for the same name checks the target again and adds nothing.
function(dependency_add_pinned name)
  cmake_parse_arguments(PARSE_ARGV 1 arg "" "ARCHIVE;SHA256;TARGET;TYPE" "VARIABLES")
  foreach(required IN ITEMS ARCHIVE SHA256 TARGET TYPE)
    if(NOT arg_${required})
      message(FATAL_ERROR "${name}: ${required} is required")
    endif()
  endforeach()
  set(src "${CMAKE_BINARY_DIR}/_deps/${name}-src")
  set(bin "${CMAKE_BINARY_DIR}/_deps/${name}-build")
  get_property(added GLOBAL PROPERTY "dependency_pinned_${name}")
  if(added)
    dependency_verify_target("${name}" "${arg_TARGET}" "${src}" "${arg_TYPE}")
    return()
  endif()
  if(TARGET "${arg_TARGET}")
    message(FATAL_ERROR "${name}: a target ${arg_TARGET} exists already; it would not come from "
                        "${arg_ARCHIVE}")
  endif()
  if(NOT EXISTS "${arg_ARCHIVE}")
    message(FATAL_ERROR "${name}: ${arg_ARCHIVE} is missing; fetch it into the cache first")
  endif()
  FetchContent_Populate("${name}"
    URL "${arg_ARCHIVE}"
    URL_HASH "SHA256=${arg_SHA256}"
    DOWNLOAD_EXTRACT_TIMESTAMP FALSE
    SOURCE_DIR "${src}"
    BINARY_DIR "${bin}"
    SUBBUILD_DIR "${CMAKE_BINARY_DIR}/_deps/${name}-subbuild")
  block(SCOPE_FOR VARIABLES)
    # Let option() in the dependency take these values even if it requires an old CMake (CMP0077).
    set(CMAKE_POLICY_DEFAULT_CMP0077 NEW)
    foreach(assignment IN LISTS arg_VARIABLES)
      if(NOT assignment MATCHES "^([A-Za-z_][A-Za-z0-9_]*)=(.*)$")
        message(FATAL_ERROR "${name}: VARIABLES entry '${assignment}' is not NAME=VALUE")
      endif()
      set("${CMAKE_MATCH_1}" "${CMAKE_MATCH_2}")
    endforeach()
    add_subdirectory("${src}" "${bin}" SYSTEM EXCLUDE_FROM_ALL)
  endblock()
  dependency_verify_target("${name}" "${arg_TARGET}" "${src}" "${arg_TYPE}")
  set_property(GLOBAL PROPERTY "dependency_pinned_${name}" TRUE)
endfunction()
```

A use, with the archive from the cache and the variables that switch off the dependency's tests and
force a static library:

```cmake
# fragment
include(cmake/dependency_pinned.cmake)
dependency_add_pinned(fastcodec
  ARCHIVE "${DEPENDENCY_CACHE}/fastcodec-v2.4.1.tar.gz"
  SHA256 "<sha256 from the catalog>"
  TARGET fastcodec::fastcodec
  TYPE STATIC_LIBRARY
  VARIABLES FASTCODEC_BUILD_TESTS=OFF BUILD_SHARED_LIBS=OFF)
target_link_libraries(app PRIVATE fastcodec::fastcodec)
```

What the tests show for this function on 3.28.3 and 4.5.1: the five replacement mechanisms leave it
on the named archive; a target of the same name defined earlier stops configuration before anything
is added; a wrong hash stops it in the download step; a second call adds nothing; and after
`FetchContent_MakeAvailable()` the same `dependency_verify_target()` stops a target that
`find_package()` supplied and one built from a `FETCHCONTENT_SOURCE_DIR_<NAME>` directory, while it
passes the earlier declaration, as the table above says.

## Options of a dependency

A dependency's `option()` and `BUILD_SHARED_LIBS` decide which targets it creates and of which type.
Set them as normal variables for the dependency alone, before it is added, and check the result.

- **CMP0077 decides whether a normal variable reaches `option()`.** It is NEW in the dependency's
  directory only if the dependency's own `cmake_minimum_required()` is 3.13 or newer. With
  `cmake_minimum_required(VERSION 3.10)` in the dependency, `set(DEP_BUILD_TESTS OFF)` before
  `add_subdirectory()` was ignored (the option stayed `ON`, with a policy warning); with
  `set(CMAKE_POLICY_DEFAULT_CMP0077 NEW)` in the same scope it was honoured (3.28.3 and 4.5.1).
- **Keep the values in a scope of their own.** `block(SCOPE_FOR VARIABLES)` (3.25 and newer) around
  the `set()` calls and `add_subdirectory()` keeps them away from the rest of the project. With
  `-DBUILD_SHARED_LIBS=ON` on the command line, the dependency became a shared library; inside a
  block with `set(BUILD_SHARED_LIBS OFF)` it was static, and the project's cache still held `ON`.
- **No `CACHE ... FORCE` for a dependency's sake.** `set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)`
  made the dependency static too, and also rewrote the user's `ON` in the cache to `OFF` for every
  target of the project.
- **Check what came out**: the type of each expected target (`dependency_verify_target()`), and that
  the project's cache values after configuration are the ones it was given. To test a set of
  options, configure a throwaway parent project that sets the conflicting values on the command line
  (`-DBUILD_SHARED_LIBS=ON` and the dependency's own options) and compare.

## What SYSTEM and EXCLUDE_FROM_ALL do and do not do

Measured with `add_subdirectory(<dir> <bin> SYSTEM EXCLUDE_FROM_ALL)`, GCC 14, and the project's
`CMAKE_CXX_FLAGS` set to `-Wall -Wextra -Werror`:

| | Does | Does not |
| --- | --- | --- |
| `SYSTEM` | The dependency's include directories reach the project's sources as system ones: a warning in its header no longer failed the project's build | Change how the dependency's own sources compile: a warning in its `.cpp` still failed the build under the project's flags |
| `EXCLUDE_FROM_ALL` | Its targets the project does not use are not built (an executable of the dependency was not), and its `install()` rules are left out of `cmake --install` | Exclude what the project links: the library the project uses was built |

Without `EXCLUDE_FROM_ALL`, `cmake --install` of the project installed the dependency's library and
header too.

## Downloading into a cache

A download writes to a temporary name, the hash is checked on that file, and only a verified file
gets the name the configure step reads. `TLS_VERIFY` is given explicitly: its default is off before
CMake 3.31.

```cmake
# file: fetch_archive.cmake
# cmake -DURL=<url> -DSHA256=<hex> -DDEST=<cache>/<file> -P fetch_archive.cmake
cmake_minimum_required(VERSION 3.28)
foreach(var IN ITEMS URL SHA256 DEST)
  if(NOT DEFINED ${var} OR "${${var}}" STREQUAL "")
    message(FATAL_ERROR "fetch_archive: -D${var}=... is required")
  endif()
endforeach()
string(TOLOWER "${SHA256}" want)
if(EXISTS "${DEST}")
  file(SHA256 "${DEST}" have)
  if(NOT have STREQUAL want)
    message(FATAL_ERROR "fetch_archive: ${DEST} exists with SHA-256 ${have}, not ${want}; "
                        "check it and remove it by hand")
  endif()
  message(STATUS "fetch_archive: ${DEST} is present and verified")
  return()
endif()
string(RANDOM LENGTH 12 suffix)
set(part "${DEST}.${suffix}.part")
file(DOWNLOAD "${URL}" "${part}" TLS_VERIFY ON STATUS status)
list(GET status 0 code)
if(NOT code EQUAL 0)
  file(REMOVE "${part}")
  message(FATAL_ERROR "fetch_archive: download of ${URL} failed: ${status}")
endif()
file(SHA256 "${part}" got)
if(NOT got STREQUAL want)
  file(REMOVE "${part}")
  message(FATAL_ERROR "fetch_archive: ${URL} has SHA-256 ${got}, not ${want}; nothing published")
endif()
file(RENAME "${part}" "${DEST}" NO_REPLACE RESULT renamed)
# CMake 3.28 to 4.0 left the temporary name behind as a second link to the published file.
file(REMOVE "${part}")
if(NOT renamed STREQUAL "0")
  file(SHA256 "${DEST}" have)
  if(NOT have STREQUAL want)
    message(FATAL_ERROR "fetch_archive: ${DEST} appeared meanwhile with SHA-256 ${have}")
  endif()
  message(STATUS "fetch_archive: ${DEST} was published by another run; verified")
else()
  message(STATUS "fetch_archive: ${DEST} published")
endif()
```

- The hash is checked with `file(SHA256)` rather than `EXPECTED_HASH`: a mismatch under
  `EXPECTED_HASH` is a fatal error even with `STATUS` given, and it left the partial file in the
  cache (3.28.3 and 4.5.1), with no chance to remove it.
- `file(RENAME ... NO_REPLACE)` (3.21 and newer) refuses to replace a file that appeared meanwhile.
  After a successful rename, 3.28.3, 3.30.9, 3.31.10 and 4.0.3 left the temporary name as a second hard
  link to the published file; 4.5.1 did not. The script removes its own temporary name in both
  cases. Two processes publishing at once were not tested.
- The tests run this script against `file://` URLs. They show the hash, the publication and the
  cleanup; they say nothing about TLS, which only a network download exercises.

## Version differences

| Subject | 3.28 | Newer |
| --- | --- | --- |
| `CMAKE_TLS_VERIFY` default | off | on from 3.31 (help text of 3.30.9: off; 3.31.10, 4.0.3, 4.5.1: on). Set `TLS_VERIFY ON` explicitly while 3.28 to 3.30 must be supported |
| `FetchContent_Populate(<name>)` after a declaration (one argument) | allowed | CMP0169 (3.30): with the policy unset (a project requiring 3.28) 4.5.1 warned it is deprecated; with `cmake_minimum_required(VERSION 3.30)` it was an error; `cmake_policy(SET CMP0169 OLD)` let it run. Use `FetchContent_MakeAvailable()`, or the form with arguments |
| How `FetchContent` populates | a sub-build | CMP0168 (3.30): with the policy NEW the steps run directly, without a sub-build; some directory and output options, `SUBBUILD_DIR` among them, are ignored then |
| `FetchContent_Populate(<name> <options>...)` | supported | supported in 4.5.1, no warning |
| `file(RENAME ... NO_REPLACE)` leftover | the temporary name stays as a second link | gone in 4.5.1 (still there in 4.0.3) |

Sources: CMake documentation of `FetchContent`, `file()`, `add_subdirectory()`, `block()`,
policies CMP0077, CMP0135, CMP0168 and CMP0169, and the variable `CMAKE_TLS_VERIFY` (help text of
each version named above); the measurements above.
