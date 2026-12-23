#!/usr/bin/env bash
# cmake_cases.sh <cmake> <c++ compiler> <blocks-dir> <work-dir> [<pkg-config>]
# CMake scenarios of references/cmake-dependencies.md and reports-and-parsers.md, offline, on
# synthetic dependencies. Prints PASS/FAIL/NOT RUN lines. Exit 0 all passed, 1 a failure, 2 a case
# did not run (2 wins over 1).
set -uo pipefail
cmake=$1 cxx=$2 blocks=$3 work=$4 pkgconfig=${5:-}
failed=0 notrun=0
version=$("$cmake" --version | head -n 1 | sed -E 's/^cmake version ([0-9]+\.[0-9]+\.[0-9]+).*/\1/')
tag="cmake-$version"
pass() { echo "PASS $tag $1"; }
fail() { echo "FAIL $tag $1: $2"; failed=1; }
skip() { echo "NOT RUN $tag $1: $2"; notrun=1; }
older_than() { # older_than <major.minor>: is this cmake older?
    printf '%s\n%s\n' "$1" "$version" | sort -V | head -n 1 | grep -qvx "$1"
}
generator=()
if command -v ninja >/dev/null 2>&1; then generator=(-G Ninja); fi

mkdir -p "$work" && cd "$work" || exit 2

# --- synthetic upstream projects and archives --------------------------------------------------
make_dep() { # make_dep <marker> <minimum> [warning-in-source]
    local dir="up/$1/dep"
    mkdir -p "$dir/include"
    cat > "$dir/CMakeLists.txt" <<EOF
cmake_minimum_required(VERSION $2)
project(dep CXX)
option(DEP_BUILD_TESTS "build the tests" ON)
add_library(dep dep.cpp)
add_library(dep::dep ALIAS dep)
target_include_directories(dep PUBLIC \${CMAKE_CURRENT_SOURCE_DIR}/include)
add_executable(dep_tool tool.cpp)
if(DEP_BUILD_TESTS)
  add_executable(dep_tests tool.cpp)
endif()
install(TARGETS dep ARCHIVE DESTINATION lib LIBRARY DESTINATION lib)
install(FILES include/dep.hpp DESTINATION include)
message(STATUS "dep[$1]: tests=\${DEP_BUILD_TESTS}")
EOF
    printf 'inline int dep_header(int unused) { return 1; }\n' > "$dir/include/dep.hpp"
    if [[ ${3:-} == warning ]]; then
        printf 'int dep_value(int unused) { return 42; }\n' > "$dir/dep.cpp"
    else
        printf 'int dep_value() { return 42; }\n' > "$dir/dep.cpp"
    fi
    printf 'int main() { return 0; }\n' > "$dir/tool.cpp"
    tar -C "up/$1" -czf "$1.tar.gz" dep
    sha256sum "$1.tar.gz" | cut -d' ' -f1 > "$1.sha256"
}
make_dep A 3.20
make_dep B 3.20
make_dep OLD 3.10
make_dep WARN 3.20 warning
A=$(cat A.sha256) B=$(cat B.sha256) OLD=$(cat OLD.sha256) WARN=$(cat WARN.sha256)
mkdir -p other && tar -C other -xzf B.tar.gz
mkdir -p pfx/lib/cmake/dep
cat > pfx/lib/cmake/dep/depConfig.cmake <<'EOF'
add_library(dep::dep INTERFACE IMPORTED)
message(STATUS "dep[INSTALLED]: from find_package")
EOF
cat > provider.cmake <<EOF
macro(redirect_dep method name)
  if("\${name}" STREQUAL "dep")
    message(STATUS "provider: supplying dep from B")
    FetchContent_Populate(dep_b URL $work/B.tar.gz URL_HASH SHA256=$B DOWNLOAD_EXTRACT_TIMESTAMP FALSE
      SOURCE_DIR \${CMAKE_BINARY_DIR}/_deps/provided-src BINARY_DIR \${CMAKE_BINARY_DIR}/_deps/provided-build
      SUBBUILD_DIR \${CMAKE_BINARY_DIR}/_deps/provided-sub)
    add_subdirectory(\${CMAKE_BINARY_DIR}/_deps/provided-src \${CMAKE_BINARY_DIR}/_deps/provided-build)
    FetchContent_SetPopulated(dep SOURCE_DIR \${CMAKE_BINARY_DIR}/_deps/provided-src
      BINARY_DIR \${CMAKE_BINARY_DIR}/_deps/provided-build)
  endif()
endmacro()
cmake_language(SET_DEPENDENCY_PROVIDER redirect_dep SUPPORTED_METHODS FETCHCONTENT_MAKEAVAILABLE_SERIAL)
EOF

project() { # project <name> <body> [<before>] [<after>]: write app-<name>/CMakeLists.txt
    local dir="app-$1"
    mkdir -p "$dir"
    cat > "$dir/CMakeLists.txt" <<EOF
cmake_minimum_required(VERSION 3.28)
project(app CXX)
include(FetchContent)
include("$blocks/dependency_pinned.cmake")
${3:-}
$2
add_executable(app main.cpp)
target_link_libraries(app PRIVATE dep::dep)
${4:-}
EOF
    printf '#include "dep.hpp"\nint main() { return dep_header(0) - 1; }\n' > "$dir/main.cpp"
}
configure() { # configure <name> [cmake args...]: sets $out and $code
    local name=$1; shift
    rm -rf "build-$name"
    out=$("$cmake" -S "app-$name" -B "build-$name" "${generator[@]}" -DCMAKE_CXX_COMPILER="$cxx" "$@" 2>&1)
    code=$?
}
expect() { # expect <case> <want-exit: 0|nonzero> <regex that must appear> [<regex that must not appear>]
    local ok=1 flat
    flat=$(tr -s '[:space:]' ' ' <<<"$out")   # CMake wraps long messages across lines
    if [[ $2 == 0 && $code != 0 ]] || [[ $2 == nonzero && $code == 0 ]]; then ok=0; fi
    if ! grep -qE -- "$3" <<<"$flat"; then ok=0; fi
    if [[ -n ${4:-} ]] && grep -qE -- "$4" <<<"$flat"; then ok=0; fi
    if ((ok)); then pass "$1"; else fail "$1" "exit $code; $(grep -E 'dep\[|provider:|Error|error' <<<"$out" | head -n 4 | tr '\n' '|')"; fi
}

PINNED="dependency_add_pinned(dep ARCHIVE \"$work/A.tar.gz\" SHA256 $A TARGET dep::dep TYPE STATIC_LIBRARY
  VARIABLES DEP_BUILD_TESTS=OFF BUILD_SHARED_LIBS=OFF)"
EARLIER="FetchContent_Declare(dep URL \"$work/B.tar.gz\" URL_HASH SHA256=$B DOWNLOAD_EXTRACT_TIMESTAMP FALSE)"
DECLARE_A="FetchContent_Declare(dep URL \"$work/A.tar.gz\" URL_HASH SHA256=$A DOWNLOAD_EXTRACT_TIMESTAMP FALSE SYSTEM EXCLUDE_FROM_ALL"
VERIFY='dependency_verify_target(dep dep::dep "${CMAKE_BINARY_DIR}/_deps/dep-src" STATIC_LIBRARY)'

# --- pinned population: none of the five mechanisms moves it -----------------------------------
project pinned "$PINNED"
configure pinned
expect "pinned: the named archive, its variables applied" 0 'dep\[A\]: tests=OFF'
project pinned_earlier "$PINNED" "$EARLIER"
configure pinned_earlier
expect "pinned: an earlier declaration of the name does not move it" 0 'dep\[A\]' 'dep\[B\]'
configure pinned -DFETCHCONTENT_SOURCE_DIR_DEP="$work/other/dep"
expect "pinned: FETCHCONTENT_SOURCE_DIR_DEP does not move it" 0 'dep\[A\]' 'dep\[B\]'
configure pinned -DFETCHCONTENT_TRY_FIND_PACKAGE_MODE=ALWAYS -DCMAKE_PREFIX_PATH="$work/pfx"
expect "pinned: FETCHCONTENT_TRY_FIND_PACKAGE_MODE=ALWAYS does not move it" 0 'dep\[A\]' 'INSTALLED'
configure pinned -DCMAKE_PROJECT_TOP_LEVEL_INCLUDES="$work/provider.cmake"
expect "pinned: a dependency provider does not move it" 0 'dep\[A\]' 'provider:'
project pinned_conflict "$PINNED" "add_library(dep::dep INTERFACE IMPORTED)"
configure pinned_conflict
expect "pinned: a target of the same name stops configuration before anything is added" nonzero \
    'exists already' 'dep\[A\]'
project pinned_badhash "dependency_add_pinned(dep ARCHIVE \"$work/A.tar.gz\" SHA256 $B TARGET dep::dep TYPE STATIC_LIBRARY)"
configure pinned_badhash
expect "pinned: a wrong hash stops configuration" nonzero '[Hh][Aa][Ss][Hh]' 'dep\[A\]'
project pinned_twice "$PINNED
$PINNED"
configure pinned_twice
if [[ $code == 0 && $(grep -c 'dep\[A\]' <<<"$out") == 1 ]]; then pass "pinned: a second call adds nothing"; else fail "pinned: a second call adds nothing" "exit $code"; fi

# --- options ------------------------------------------------------------------------------------
configure pinned -DBUILD_SHARED_LIBS=ON
cache=$(grep '^BUILD_SHARED_LIBS' "build-pinned/CMakeCache.txt" 2>/dev/null)
if [[ $code == 0 && $cache == *=ON ]]; then pass "options: static inside the block, the project's cache keeps ON"; else fail "options: static inside the block, the project's cache keeps ON" "exit $code, cache '$cache'"; fi
project plain_shared_check "add_subdirectory(\"$work/up/A/dep\" dep)
get_target_property(t dep TYPE)
message(STATUS \"type=\${t}\")"
configure plain_shared_check -DBUILD_SHARED_LIBS=ON
expect "options: without isolation -DBUILD_SHARED_LIBS=ON makes the dependency shared" 0 'type=SHARED_LIBRARY'
project force "set(BUILD_SHARED_LIBS OFF CACHE BOOL \"\" FORCE)
add_subdirectory(\"$work/up/A/dep\" dep)"
configure force -DBUILD_SHARED_LIBS=ON
cache=$(grep '^BUILD_SHARED_LIBS' "build-force/CMakeCache.txt" 2>/dev/null)
if [[ $code == 0 && $cache == *=OFF ]]; then pass "options: CACHE FORCE rewrites the user's ON to OFF"; else fail "options: CACHE FORCE rewrites the user's ON to OFF" "exit $code, cache '$cache'"; fi
project cmp77_plain "set(DEP_BUILD_TESTS OFF)
add_subdirectory(\"$work/up/OLD/dep\" dep)"
configure cmp77_plain
expect "options: a dependency requiring 3.10 ignores a normal variable (CMP0077 OLD)" 0 'dep\[OLD\]: tests=ON'
project cmp77_pinned "dependency_add_pinned(dep ARCHIVE \"$work/OLD.tar.gz\" SHA256 $OLD TARGET dep::dep TYPE STATIC_LIBRARY
  VARIABLES DEP_BUILD_TESTS=OFF)"
configure cmp77_pinned
expect "options: CMAKE_POLICY_DEFAULT_CMP0077 NEW lets it honour the variable" 0 'dep\[OLD\]: tests=OFF'

# --- FetchContent_MakeAvailable followed by the target check ------------------------------------
project make "$DECLARE_A)
FetchContent_MakeAvailable(dep)
$VERIFY"
configure make
expect "make-available: no redirect, the check passes" 0 'dep\[A\]'
project make_earlier "$DECLARE_A)
FetchContent_MakeAvailable(dep)
$VERIFY" "$EARLIER"
configure make_earlier
expect "make-available: an earlier declaration supplies B and the check cannot see it (the documented limit)" 0 'dep\[B\]' 'dep\[A\]'
configure make -DFETCHCONTENT_SOURCE_DIR_DEP="$work/other/dep"
expect "make-available: FETCHCONTENT_SOURCE_DIR_DEP is stopped by the check" nonzero 'expected a STATIC_LIBRARY'
project make_fpa "$DECLARE_A FIND_PACKAGE_ARGS)
FetchContent_MakeAvailable(dep)
$VERIFY"
configure make_fpa -DCMAKE_PREFIX_PATH="$work/pfx"
expect "make-available: FIND_PACKAGE_ARGS with an installed package is stopped (IMPORTED)" nonzero 'IMPORTED target'
configure make_fpa -DCMAKE_PREFIX_PATH="$work/pfx" -DFETCHCONTENT_TRY_FIND_PACKAGE_MODE=NEVER
expect "make-available: FIND_PACKAGE_ARGS under TRY_FIND_PACKAGE_MODE=NEVER uses the archive" 0 'dep\[A\]' 'INSTALLED'
configure make -DCMAKE_PREFIX_PATH="$work/pfx" -DFETCHCONTENT_TRY_FIND_PACKAGE_MODE=ALWAYS
expect "make-available: TRY_FIND_PACKAGE_MODE=ALWAYS is stopped (IMPORTED)" nonzero 'IMPORTED target'
configure make -DCMAKE_PROJECT_TOP_LEVEL_INCLUDES="$work/provider.cmake"
expect "make-available: a provider placing its source elsewhere is stopped" nonzero 'expected a STATIC_LIBRARY'

# --- SYSTEM and EXCLUDE_FROM_ALL ----------------------------------------------------------------
build() { local name=$1; shift; "$cmake" --build "build-$name" "$@" >/dev/null 2>&1; bcode=$?; }
werror=(-DCMAKE_CXX_FLAGS="-Wall -Wextra -Werror")
configure pinned "${werror[@]}"; build pinned
if [[ $code == 0 && $bcode == 0 ]]; then pass "SYSTEM: a warning in the dependency's header does not fail the project's -Werror build"; else fail "SYSTEM: a warning in the dependency's header does not fail the project's -Werror build" "configure $code, build $bcode"; fi
project nosystem "add_subdirectory(\"$work/up/A/dep\" dep EXCLUDE_FROM_ALL)"
configure nosystem "${werror[@]}"; build nosystem
if [[ $code == 0 && $bcode != 0 ]]; then pass "SYSTEM: without it the same header fails the build"; else fail "SYSTEM: without it the same header fails the build" "configure $code, build $bcode"; fi
project warnsrc "dependency_add_pinned(dep ARCHIVE \"$work/WARN.tar.gz\" SHA256 $WARN TARGET dep::dep TYPE STATIC_LIBRARY)"
configure warnsrc "${werror[@]}"; build warnsrc
if [[ $code == 0 && $bcode != 0 ]]; then pass "SYSTEM: a warning in the dependency's own source still fails under the project's flags"; else fail "SYSTEM: a warning in the dependency's own source still fails under the project's flags" "configure $code, build $bcode"; fi
configure pinned; build pinned
if [[ $bcode == 0 && -e build-pinned/_deps/dep-build/libdep.a && ! -e build-pinned/_deps/dep-build/dep_tool ]]; then
    pass "EXCLUDE_FROM_ALL: the linked library is built, the dependency's other executable is not"
else fail "EXCLUDE_FROM_ALL: the linked library is built, the dependency's other executable is not" "build $bcode"; fi
INSTALL_APP="install(TARGETS app DESTINATION bin)"
project pinned_install "$PINNED" "" "$INSTALL_APP"
configure pinned_install; build pinned_install
"$cmake" --install build-pinned_install --prefix "$work/inst-pinned" >/dev/null 2>&1
installed=$(cd "$work/inst-pinned" 2>/dev/null && find . -type f | sort | tr '\n' ' ')
if [[ $installed == "./bin/app " ]]; then pass "EXCLUDE_FROM_ALL: the dependency's install rules are left out"; else fail "EXCLUDE_FROM_ALL: the dependency's install rules are left out" "installed: $installed"; fi
project withinstall "add_subdirectory(\"$work/up/A/dep\" dep SYSTEM)" "" "$INSTALL_APP"
configure withinstall; build withinstall; "$cmake" --install build-withinstall --prefix "$work/inst-with" >/dev/null 2>&1
installed=$(cd "$work/inst-with" 2>/dev/null && find . -type f | sort | tr '\n' ' ')
if [[ $installed == *lib/libdep.a* && $installed == *include/dep.hpp* ]]; then pass "EXCLUDE_FROM_ALL: without it the dependency's library and header are installed too"; else fail "EXCLUDE_FROM_ALL: without it the dependency's library and header are installed too" "installed: $installed"; fi

# --- the tag check ------------------------------------------------------------------------------
check_url() { # check_url <url> <version> <want 0|nonzero> <label>
    printf 'include("%s/dependency_url.cmake")\ndependency_check_url(dep "%s" "%s")\n' "$blocks" "$1" "$2" > url.cmake
    "$cmake" -P url.cmake >/dev/null 2>&1; code=$?
    if [[ $3 == 0 && $code == 0 ]] || [[ $3 == nonzero && $code != 0 ]]; then pass "tag: $4"; else fail "tag: $4" "exit $code"; fi
}
check_url "https://forge.example/acme/fastcodec/archive/refs/tags/v1.17.0.tar.gz" 1.17.0 0 "v1.17.0 accepted"
check_url "https://forge.example/acme/fastcodec/archive/refs/tags/v1.17.01.tar.gz" 1.17.0 nonzero "v1.17.01 refused"
check_url "https://forge.example/acme/fastcodec/archive/refs/tags/v11.17.0.tar.gz" 1.17.0 nonzero "v11.17.0 refused"
check_url "https://forge.example/acme/fastcodec/archive/main.tar.gz?ref=v1.17.0.tar.gz" 1.17.0 nonzero "main.tar.gz with the version in the query refused"

# --- the download cache ---------------------------------------------------------------------------
mkdir -p cache
fetch() { out=$("$cmake" -DURL="file://$work/A.tar.gz" -DSHA256="$1" -DDEST="$work/cache/A.tar.gz" -P "$blocks/fetch_archive.cmake" 2>&1); code=$?; }
parts() { find cache -name '*.part' | wc -l; }
fetch "$A"
if [[ $code == 0 && -f cache/A.tar.gz && $(parts) == 0 ]]; then pass "fetch: verified and published, no temporary name left"; else fail "fetch: verified and published, no temporary name left" "exit $code, parts $(parts)"; fi
fetch "$A"
if [[ $code == 0 ]] && grep -q 'present and verified' <<<"$out"; then pass "fetch: a present, verified file is kept"; else fail "fetch: a present, verified file is kept" "exit $code"; fi
rm -f cache/A.tar.gz; fetch "$B"
if [[ $code != 0 && ! -e cache/A.tar.gz && $(parts) == 0 ]]; then pass "fetch: a wrong hash publishes nothing and leaves no partial file"; else fail "fetch: a wrong hash publishes nothing and leaves no partial file" "exit $code, parts $(parts)"; fi
cp B.tar.gz cache/A.tar.gz; fetch "$A"
if [[ $code != 0 ]] && grep -q 'remove it by hand' <<<"$out"; then pass "fetch: a present file with other content is refused, not replaced"; else fail "fetch: a present file with other content is refused, not replaced" "exit $code"; fi

# --- version facts --------------------------------------------------------------------------------
tls=$("$cmake" --help-variable CMAKE_TLS_VERIFY 2>/dev/null | grep -oiE 'default is \*[a-z]+\*' | head -n 1)
if older_than 3.31; then want='*off*'; else want='*on*'; fi
if [[ $tls == *"$want"* ]]; then pass "CMAKE_TLS_VERIFY default is $want"; else fail "CMAKE_TLS_VERIFY default is $want" "help says '$tls'"; fi
mkdir -p c169 && printf 'cmake_minimum_required(VERSION 3.28)\nproject(p NONE)\ninclude(FetchContent)\nFetchContent_Declare(dep URL "%s/A.tar.gz" URL_HASH SHA256=%s DOWNLOAD_EXTRACT_TIMESTAMP FALSE)\nFetchContent_GetProperties(dep)\nif(NOT dep_POPULATED)\n  FetchContent_Populate(dep)\nendif()\n' "$work" "$A" > c169/CMakeLists.txt
out=$("$cmake" -S c169 -B build-c169 2>&1); code=$?
if older_than 3.30; then
    if [[ $code == 0 ]] && ! grep -q 'deprecated' <<<"$out"; then pass "CMP0169: single-argument FetchContent_Populate accepted without a warning"; else fail "CMP0169: single-argument FetchContent_Populate accepted without a warning" "exit $code"; fi
else
    if [[ $code == 0 ]] && grep -q 'deprecated' <<<"$out"; then pass "CMP0169: single-argument FetchContent_Populate warns (policy unset)"; else fail "CMP0169: single-argument FetchContent_Populate warns (policy unset)" "exit $code"; fi
    sed -i 's/VERSION 3.28/VERSION 3.30/' c169/CMakeLists.txt
    out=$("$cmake" -S c169 -B build-c169-new 2>&1); code=$?
    if [[ $code != 0 ]]; then pass "CMP0169: an error under cmake_minimum_required(VERSION 3.30)"; else fail "CMP0169: an error under cmake_minimum_required(VERSION 3.30)" "exit 0"; fi
    sed -i 's/^project(p NONE)$/project(p NONE)\ncmake_policy(SET CMP0169 OLD)/' c169/CMakeLists.txt
    out=$("$cmake" -S c169 -B build-c169-old 2>&1); code=$?
    if [[ $code == 0 ]]; then pass "CMP0169: OLD lets it run"; else fail "CMP0169: OLD lets it run" "exit $code"; fi
fi

# --- pkg-config: a version asked fresh --------------------------------------------------------------
if [[ -z $pkgconfig ]]; then
    skip "pkg-config cases" "no --pkg-config given"
else
    mkdir -p "pc dir" app-pc
    pc() { printf 'Name: foo\nDescription: synthetic\nVersion: %s\n' "$1" > "pc dir/foo.pc"; }
    cat > app-pc/CMakeLists.txt <<EOF
cmake_minimum_required(VERSION 3.28)
project(pc NONE)
include("$blocks/pkgconfig_version.cmake")
find_package(PkgConfig REQUIRED)
pkg_check_modules(FOO foo)
dependency_pkg_config_version(\${MODULE} fresh)
message(STATUS "cached=\${FOO_VERSION} fresh=\${fresh}")
if(DEFINED fresh)
  message(STATUS "fresh is defined")
else()
  message(STATUS "fresh is unset")
endif()
EOF
    pcrun() { out=$(PKG_CONFIG_PATH="$work/pc dir" "$cmake" -S app-pc -B build-pc -DPKG_CONFIG_EXECUTABLE="$pkgconfig" -DMODULE="$1" "${@:2}" 2>&1); code=$?; }
    rm -rf build-pc; pc 1.0; pcrun foo
    pc 1.1; pcrun foo
    if grep -q 'cached=1.0 fresh=1.1' <<<"$out"; then pass "pkg-config: pkg_check_modules keeps 1.0, a fresh query gives 1.1"; else fail "pkg-config: pkg_check_modules keeps 1.0, a fresh query gives 1.1" "$(grep -o 'cached=[^ ]* fresh=[^ ]*' <<<"$out")"; fi
    rm -rf build-pc; out=$(PKG_CONFIG_PATH=/nonexistent "$cmake" -S app-pc -B build-pc -DPKG_CONFIG_EXECUTABLE="$pkgconfig" -DMODULE=foo "-DPKG_CONFIG_ARGN=--with-path=$work/pc dir" 2>&1); code=$?
    if grep -q 'fresh=1.1' <<<"$out"; then pass "pkg-config: an argument with a space stays one argument"; else fail "pkg-config: an argument with a space stays one argument" "$(grep -o 'fresh=[^ ]*' <<<"$out")"; fi
    pcrun nosuchmodule
    if grep -q 'fresh is unset' <<<"$out"; then pass "pkg-config: a failed query leaves the variable unset"; else fail "pkg-config: a failed query leaves the variable unset" "exit $code"; fi
fi

if ((notrun)); then exit 2; fi
if ((failed)); then exit 1; fi
exit 0
