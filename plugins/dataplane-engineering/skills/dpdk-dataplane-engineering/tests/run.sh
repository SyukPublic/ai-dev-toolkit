#!/bin/sh
# Checks of the dpdk-dataplane-engineering skill against one installed DPDK (25.11 or 26.11).
# For maintainers after changing a reference or a test, and for anyone who wants to confirm the
# skill's version facts on their own DPDK install. Nothing runs it automatically.
#
#   sh tests/run.sh [--prefix DIR] [--only TEXT]
#
# --prefix  a DPDK install prefix (it holds lib/pkgconfig/libdpdk.pc); without it, pkg-config's
#           libdpdk is used. The install needs the bus/vdev, mempool/ring, net/null and net/ring
#           drivers (a default build has them); without net/pcap (it needs libpcap) or dpdk-testpmd the
#           tests that use them are reported as N/A.
# --only    run only the checks whose file name contains TEXT.
# Environment: CC (default cc), CXX (default c++), CSTD (default c11; C is built with -D_GNU_SOURCE,
# as DPDK itself is, because its headers use POSIX), TSAN_CC and TSAN_CXX (default: the first
# clang / clang++ found, else CC / CXX).
#
# What runs, inside a temporary directory that is removed afterwards (nothing else is written):
#   1. every ```c and ```cpp block of references/*.md and references/versions/*.md, compiled on its
#      own with -Wall -Wextra -Werror; an ```sh block that has a name is parsed, and a test runs it;
#   2. tests/common/*.c and *.cpp, built against DPDK and run: EAL on virtual devices, no hugepages,
#      no PCI, no root; tests/common/*.tsan.c and *.tsan.cpp, built twice under ThreadSanitizer:
#      with -DTSAN_EXPECT_RACE every report must be a data race naming the functions of the file's
#      "tsan-race:" line, and the exit status ThreadSanitizer's; without it the run must be clean;
#   3. tests/dpdk-<branch>/*.c, built and run; a *.fail.c must NOT compile on that branch, and
#      as a control every *.fail.c of the other branch must build on this one. A *.fail.c or
#      *.fail.cpp in tests/common fails on both branches. A failing file can name its reason on a
#      "fail-reason:" line: the build output must then contain that text, or it failed for another;
#   4. tests/common/*.sh (they need python3), each in a directory of its own: the install's dpdk-testpmd
#      on net_pcap ports, and what the reference's script makes of damaged captures; BLOCKS is the
#      directory of the reference blocks.
# A test can #include a reference block by its name ("```c tx_prepare" becomes tx_prepare.c), so
# the code the references show is the code that is tested. A file can add compiler flags on its
# first line: /* test-flags: -Wno-error */ and name what it needs of the install, drivers or testpmd:
# "test-needs: testpmd net_pcap".
# DPDK 25.11.x built with enable_stdatomic=true has no C++ branch in rte_stdatomic.h. On such an
# install a check confirms that CXX cannot compile it, and C++ code that fails on that header is
# reported as N/A, not as passed; everything else runs as usual.
# Exit 0 when every check passes (N/A included), 1 when one fails, 2 on a setup error.

set -u

here=$(cd "$(dirname "$0")" && pwd)
skill=$(dirname "$here")
prefix=""
only=""
while [ $# -gt 0 ]; do
	case "$1" in
		--prefix) [ $# -ge 2 ] || { echo "--prefix needs a directory" >&2; exit 2; }; prefix=$2; shift 2 ;;
		--only) [ $# -ge 2 ] || { echo "--only needs a text" >&2; exit 2; }; only=$2; shift 2 ;;
		*) echo "usage: sh tests/run.sh [--prefix DIR] [--only TEXT]" >&2; exit 2 ;;
	esac
done

if [ -n "$prefix" ]; then
	[ -f "$prefix/lib/pkgconfig/libdpdk.pc" ] || { echo "no lib/pkgconfig/libdpdk.pc under $prefix" >&2; exit 2; }
	PKG_CONFIG_PATH="$prefix/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
	LD_LIBRARY_PATH="$prefix/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
	export PKG_CONFIG_PATH LD_LIBRARY_PATH
fi
command -v pkg-config >/dev/null 2>&1 || { echo "pkg-config not found" >&2; exit 2; }
version=$(pkg-config --modversion libdpdk 2>/dev/null) || {
	echo "pkg-config knows no libdpdk: give --prefix, or set PKG_CONFIG_PATH" >&2; exit 2; }
branch=$(printf '%s' "$version" | cut -d. -f1-2)
case "$branch" in
	25.11|26.11) ;;
	*) echo "DPDK $version: the skill supports 25.11 and 26.11" >&2; exit 2 ;;
esac

CC=${CC:-cc}
CXX=${CXX:-c++}
CSTD=${CSTD:-c11}
if [ -z "${TSAN_CC:-}" ]; then
	TSAN_CC=$CC
	for c in clang clang-20 clang-19 clang-18; do
		if command -v "$c" >/dev/null 2>&1; then TSAN_CC=$c; break; fi
	done
fi
if [ -z "${TSAN_CXX:-}" ]; then
	TSAN_CXX=$CXX
	for c in clang++ clang++-20 clang++-19 clang++-18; do
		if command -v "$c" >/dev/null 2>&1; then TSAN_CXX=$c; break; fi
	done
fi
stdatomic=no
grep -q '^#define RTE_ENABLE_STDATOMIC' "$(pkg-config --variable=includedir libdpdk)/rte_build_config.h" 2>/dev/null \
	&& stdatomic=yes
# DPDK's headers are system headers here: their warnings are not the skill's.
dpdk_cflags=$(pkg-config --cflags libdpdk | sed 's/-I\([^ ]*\)/-isystem \1/g')
dpdk_libs=$(pkg-config --libs libdpdk)
# -O2 as DPDK applications are built; GCC 14 with 26.11 headers reports a false -Wstringop-overread
# at -O0 (versions/dpdk-26.11-lts.md, "Build notes").
warn="-O2 -Wall -Wextra -Werror -Wno-unused-function"
run_timeout=""
command -v timeout >/dev/null 2>&1 && run_timeout="timeout 120"
no_aslr=""
command -v setarch >/dev/null 2>&1 && no_aslr="setarch $(uname -m) -R"  # ThreadSanitizer needs it on some kernels

work=$(mktemp -d "${TMPDIR:-/tmp}/dpdk-skill-tests.XXXXXX") || exit 2
trap 'rm -rf "$work"' EXIT
trap 'exit 2' INT TERM
mkdir "$work/blocks"

pass=0
fail=0
na=0
ok() { pass=$((pass + 1)); printf 'PASS %s\n' "$1"; }
ko() {
	fail=$((fail + 1))
	printf 'FAIL %s\n' "$1"
	if [ -n "${2:-}" ] && [ -s "$2" ]; then sed 's/^/    /' "$2" | head -40; fi
}
wanted() { [ -z "$only" ] && return 0; case "$1" in *"$only"*) return 0 ;; esac; return 1; }
extra_flags() { sed -n '1s/.*test-flags: *\(.*[^ ]\) *\*\/.*/\1/p' "$1"; }
# The text a failing build must print: "fail-reason: <text>" in a comment.
fail_reason() { sed -n 's/.*fail-reason: *\(.*[^ ]\) *$/\1/p' "$1" | sed 's/ *\*\/$//' | head -1; }
# The functions a ThreadSanitizer test's expected race lies between: "tsan-race: f g" in a comment.
race_functions() { sed -n 's/.*tsan-race: *\([A-Za-z_][A-Za-z0-9_ ]*[A-Za-z0-9_]\).*/\1/p' "$1" | head -1; }
# "ok" when the output holds at least one ThreadSanitizer report, every report is a data race and
# names each of the functions as a stack frame; otherwise what was wrong.
race_verdict() {
	awk -v want="$2" '
		function finish(   i) {
			if (kind != "data race") { bad = bad " a report of another kind (" kind ")"; return }
			for (i = 1; i <= nw; i++)
				if (text !~ ("#[0-9]+ " w[i] "[ (]")) { bad = bad " a data race without " w[i]; return }
			good++
		}
		BEGIN { nw = split(want, w, " ") }
		/WARNING: ThreadSanitizer: / {
			if (inrep) finish()
			inrep = 1; text = ""; kind = $0
			sub(/.*WARNING: ThreadSanitizer: /, "", kind); sub(/ \(pid=.*/, "", kind)
			next
		}
		inrep && /^SUMMARY: ThreadSanitizer: / { inrep = 0; finish(); next }
		inrep { text = text "\n" $0 }
		END {
			if (inrep) finish()
			if (bad != "") print "unexpected:" bad
			else if (good == 0) print "no data race reported"
			else print "ok"
		}' "$1"
}
# C++ that cannot compile here only because of rte_stdatomic.h (see the probe below) is N/A: the
# errors then name it, or the compiler's own stdatomic.h that it pulls in.
cxx_ok=yes
cxx_na_reason=""
cxx_unsupported() { [ "$cxx_ok" = no ] && grep -q 'stdatomic\.h' "$1"; }
not_applicable() { na=$((na + 1)); printf 'N/A  %s: %s\n' "$1" "${2:-$cxx_na_reason}"; }
# The first thing on the file's "test-needs:" line that this install does not have, or nothing.
libdir=$(pkg-config --variable=libdir libdpdk)
testpmd=$(pkg-config --variable=prefix libdpdk)/bin/dpdk-testpmd
missing() {
	for need in $(sed -n 's/.*test-needs: *\([a-z_ ]*[a-z_]\).*/\1/p' "$1" | head -1); do
		case "$need" in
			testpmd) [ -x "$testpmd" ] || { echo "$testpmd"; return; } ;;
			*) [ -e "$libdir/librte_$need.so" ] || [ -e "$libdir/librte_$need.a" ] || { echo "$need driver"; return; } ;;
		esac
	done
}

echo "DPDK $version (branch $branch, enable_stdatomic=$stdatomic), CC=$CC CXX=$CXX CSTD=$CSTD TSAN_CC=$TSAN_CC TSAN_CXX=$TSAN_CXX"

# 0. C++ and rte_stdatomic.h. Without enable_stdatomic both branches compile it as C++. With it,
# 26.11 has a C++ branch and must compile it too; 25.11.x has none: g++ rejects the header, and
# clang++ in C++20 takes _Atomic(T) as a C11 extension but then rejects an <atomic> included after
# it (its own <stdatomic.h> macros replace names that libstdc++ declares).
if [ "$stdatomic" = yes ]; then
	printf '#include <rte_stdatomic.h>\n#include <atomic>\n' > "$work/probe.cpp"
	if $CXX -std=c++20 $dpdk_cflags -fsyntax-only "$work/probe.cpp" > "$work/err" 2>&1; then
		echo "NOTE $CXX compiles rte_stdatomic.h of DPDK $version with enable_stdatomic=true, then <atomic>, as C++20"
	elif [ "$branch" = 25.11 ]; then
		cxx_ok=no
		cxx_na_reason="DPDK $version with enable_stdatomic=true: rte_stdatomic.h has no C++ branch, and $CXX does not compile it followed by <atomic>"
		ok "fact: $CXX cannot compile rte_stdatomic.h of DPDK $version with enable_stdatomic=true, followed by <atomic>, as C++20"
		grep -m2 'error' "$work/err" | sed 's/^/    /'
	else
		ko "C++20 compiles rte_stdatomic.h of DPDK $version with enable_stdatomic=true, followed by <atomic>" "$work/err"
	fi
fi

# 1. Reference blocks.
for md in "$skill"/references/*.md "$skill"/references/versions/*.md; do
	[ -f "$md" ] || continue
	base=$(basename "$md" .md | tr -- '-.' '__')
	awk -v out="$work/blocks" -v pfx="$base" '
		!inblk && (/^```(c|cpp)([ \t]|$)/ || /^```sh[ \t]+[a-z]/) {
			lang = substr($1, 4); n++
			name = (NF >= 2) ? $2 : pfx "_" n
			file = out "/" name "." lang
			inblk = 1; next
		}
		inblk && /^```/ { inblk = 0; close(file); print file; next }
		inblk { print > file }
	' "$md"
done > "$work/blocks.list"
dups=$(sed 's|.*/||' "$work/blocks.list" | sort | uniq -d)
[ -z "$dups" ] || { echo "duplicate block names: $dups" >&2; exit 2; }

while IFS= read -r f; do
	name=$(basename "$f")
	wanted "$name" || continue
	case "$f" in
		*.c) $CC -std="$CSTD" -D_GNU_SOURCE $warn $dpdk_cflags -c "$f" -o "$work/block.o" 2> "$work/err" ;;
		*.cpp) $CXX -std=c++20 $warn $dpdk_cflags -c "$f" -o "$work/block.o" 2> "$work/err" ;;
		*.sh) sh -n "$f" 2> "$work/err" ;;
	esac
	if [ $? -eq 0 ]; then
		ok "block $name compiles"
	elif case "$f" in *.cpp) cxx_unsupported "$work/err" ;; *) false ;; esac; then
		not_applicable "block $name"
	else
		ko "block $name compiles" "$work/err"
	fi
done < "$work/blocks.list"

# 2 and 3. Tests.
build() { # $1 source, $2 output; DPDK and the block directory on the include path
	src=$1
	flags=$(extra_flags "$src")
	case "$src" in
		*.cpp) $CXX -std=c++20 $warn $flags $dpdk_cflags -I"$work/blocks" -I"$here/common" "$src" -o "$2" $dpdk_libs -lpthread ;;
		*) $CC -std="$CSTD" -D_GNU_SOURCE $warn $flags $dpdk_cflags -I"$work/blocks" -I"$here/common" "$src" -o "$2" $dpdk_libs -lpthread ;;
	esac
}

run_tsan() { # the racy variant must report exactly the expected race, the atomic one nothing
	src=$1
	name=$(basename "$src")
	want=$(race_functions "$src")
	if [ -z "$want" ]; then
		ko "$name names its expected race on a 'tsan-race:' line"
		return
	fi
	case "$src" in
		*.cpp) tsan=$TSAN_CXX; tflags="-std=c++20 $dpdk_cflags" ;;  # DPDK headers only, no library
		*) tsan=$TSAN_CC; tflags="-std=$CSTD -D_GNU_SOURCE" ;;
	esac
	if ! $tsan $tflags -I"$work/blocks" -O1 -g -fsanitize=thread -pthread -DTSAN_EXPECT_RACE "$src" -o "$work/racy" 2> "$work/err" \
		|| ! $tsan $tflags -I"$work/blocks" -O1 -g -fsanitize=thread -pthread "$src" -o "$work/atomic" 2>> "$work/err"; then
		if case "$src" in *.cpp) cxx_unsupported "$work/err" ;; *) false ;; esac; then
			not_applicable "$name"
		else
			ko "$name builds under ThreadSanitizer" "$work/err"
		fi
		return
	fi
	# 66 is the status ThreadSanitizer gives a run in which it reported something.
	TSAN_OPTIONS="halt_on_error=0 exitcode=66" $run_timeout $no_aslr "$work/racy" > "$work/out" 2>&1
	rc=$?
	verdict=$(race_verdict "$work/out" "$want")
	if [ "$rc" -eq 66 ] && [ "$verdict" = ok ]; then
		ok "$name: ThreadSanitizer reports the expected data race ($want), and only it"
	else
		ko "$name: ThreadSanitizer reports the expected data race ($want): exit $rc, $verdict" "$work/out"
	fi
	if TSAN_OPTIONS="halt_on_error=0 exitcode=66" $run_timeout $no_aslr "$work/atomic" > "$work/out" 2>&1 \
		&& ! grep -q 'WARNING: ThreadSanitizer' "$work/out"; then
		ok "$name: the atomic form is race-free and its result right"
	else
		ko "$name: the atomic form is race-free and its result right" "$work/out"
	fi
}

run_one() {
	src=$1
	name=$(basename "$src")
	wanted "$name" || return 0
	lacks=$(missing "$src")
	if [ -n "$lacks" ]; then
		not_applicable "$name" "this DPDK install has no $lacks"
		return 0
	fi
	case "$name" in
		*.tsan.c|*.tsan.cpp) run_tsan "$src" ;;
		*.fail.c|*.fail.cpp)
			reason=$(fail_reason "$src")
			if build "$src" "$work/t" > "$work/err" 2>&1; then
				ko "$name must not build on DPDK $branch"
			elif case "$name" in *.cpp) cxx_unsupported "$work/err" ;; *) false ;; esac; then
				not_applicable "$name"
			elif [ -n "$reason" ] && ! grep -qF -- "$reason" "$work/err"; then
				ko "$name fails on DPDK $branch, but not with: $reason" "$work/err"
			else
				ok "$name does not build on DPDK $branch${reason:+ ($reason)}"
			fi ;;
		*)
			if ! build "$src" "$work/t" > "$work/err" 2>&1; then
				if case "$name" in *.cpp) cxx_unsupported "$work/err" ;; *) false ;; esac; then
					not_applicable "$name"
				else
					ko "$name builds" "$work/err"
				fi
			elif $run_timeout "$work/t" > "$work/out" 2>&1; then
				ok "$name"
			else
				ko "$name" "$work/out"
			fi ;;
	esac
}

for src in "$here"/common/*.c "$here"/common/*.cpp "$here/dpdk-$branch"/*.c; do
	[ -f "$src" ] && run_one "$src"
done

# 4. testpmd on virtual devices, and the captures it leaves.
for src in "$here"/common/*.sh; do
	[ -f "$src" ] || continue
	name=$(basename "$src")
	wanted "$name" || continue
	lacks=$(missing "$src")
	if [ -n "$lacks" ]; then
		not_applicable "$name" "this DPDK install has no $lacks"
	else
		mkdir "$work/$name.d" || exit 2
		if TESTPMD=$testpmd DPDK_BRANCH=$branch TEST_WORK=$work/$name.d BLOCKS=$work/blocks sh "$src" > "$work/out" 2>&1; then
			ok "$name"
		else
			ko "$name" "$work/out"
		fi
	fi
done

# Controls: a *.fail.c of the other branch must build here, or it fails for the wrong reason.
for src in "$here"/dpdk-*/*.fail.c; do
	[ -f "$src" ] || continue
	case "$src" in "$here/dpdk-$branch/"*) continue ;; esac
	name=$(basename "$src")
	wanted "$name" || continue
	# deprecated on this branch is fine here: only "does not exist" would be a wrong reason
	if $CC -std="$CSTD" -D_GNU_SOURCE -Wall -Wno-deprecated-declarations $dpdk_cflags "$src" -o "$work/t" \
		$dpdk_libs > "$work/err" 2>&1; then
		ok "control: $name builds on DPDK $branch"
	else
		ko "control: $name builds on DPDK $branch" "$work/err"
	fi
done

if [ "$na" -gt 0 ]; then
	echo "DPDK $version: $pass passed, $fail failed, $na not applicable (reasons above)"
else
	echo "DPDK $version: $pass passed, $fail failed"
fi
[ "$fail" -eq 0 ]
