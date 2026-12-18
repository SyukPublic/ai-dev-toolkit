#!/bin/sh
# Checks of the dpdk-dataplane-engineering skill against one installed DPDK (25.11 or 26.11).
# For maintainers after changing a reference or a test, and for anyone who wants to confirm the
# skill's version facts on their own DPDK install. Nothing runs it automatically.
#
#   sh tests/run.sh [--prefix DIR] [--only TEXT]
#
# --prefix  a DPDK install prefix (it holds lib/pkgconfig/libdpdk.pc); without it, pkg-config's
#           libdpdk is used. The install needs the bus/vdev, mempool/ring, net/null and net/ring
#           drivers (a default build has them).
# --only    run only the checks whose file name contains TEXT.
# Environment: CC (default cc), CXX (default c++), CSTD (default c11; C is built with -D_GNU_SOURCE,
# as DPDK itself is, because its headers use POSIX), TSAN_CC (default: the first
# clang found, else CC).
#
# What runs, inside a temporary directory that is removed afterwards (nothing else is written):
#   1. every ```c and ```cpp block of references/*.md and references/versions/*.md, compiled on its
#      own with -Wall -Wextra -Werror;
#   2. tests/common/*.c and *.cpp, built against DPDK and run: EAL on virtual devices, no hugepages,
#      no PCI, no root; tests/common/*.tsan.c, plain C11 built twice under ThreadSanitizer;
#   3. tests/dpdk-<branch>/*.c, built and run; a *.fail.c must NOT compile on that branch, and
#      as a control every *.fail.c of the other branch must build on this one.
# A test can #include a reference block by its name ("```c tx_prepare" becomes tx_prepare.c), so
# the code the references show is the code that is tested. A file can add compiler flags on its
# first line: /* test-flags: -Wno-error */
# Exit 0 when every check passes, 1 when one fails, 2 on a setup error.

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
ok() { pass=$((pass + 1)); printf 'PASS %s\n' "$1"; }
ko() {
	fail=$((fail + 1))
	printf 'FAIL %s\n' "$1"
	if [ -n "${2:-}" ] && [ -s "$2" ]; then sed 's/^/    /' "$2" | head -40; fi
}
wanted() { [ -z "$only" ] && return 0; case "$1" in *"$only"*) return 0 ;; esac; return 1; }
extra_flags() { sed -n '1s/.*test-flags: *\(.*[^ ]\) *\*\/.*/\1/p' "$1"; }

echo "DPDK $version (branch $branch), CC=$CC CXX=$CXX CSTD=$CSTD TSAN_CC=$TSAN_CC"

# 1. Reference blocks.
for md in "$skill"/references/*.md "$skill"/references/versions/*.md; do
	[ -f "$md" ] || continue
	base=$(basename "$md" .md | tr -- '-.' '__')
	awk -v out="$work/blocks" -v pfx="$base" '
		!inblk && /^```(c|cpp)([ \t]|$)/ {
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
	esac
	if [ $? -eq 0 ]; then ok "block $name compiles"; else ko "block $name compiles" "$work/err"; fi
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

run_tsan() { # plain C11: the racy variant must be reported, the atomic one must stay silent
	src=$1
	name=$(basename "$src")
	if ! $TSAN_CC -std="$CSTD" -D_GNU_SOURCE -O1 -g -fsanitize=thread -pthread -DPLAIN_COUNTER "$src" -o "$work/racy" 2> "$work/err" \
		|| ! $TSAN_CC -std="$CSTD" -D_GNU_SOURCE -O1 -g -fsanitize=thread -pthread "$src" -o "$work/atomic" 2>> "$work/err"; then
		ko "$name builds under ThreadSanitizer" "$work/err"
		return
	fi
	if $run_timeout $no_aslr "$work/racy" > "$work/out" 2>&1; then
		ko "$name: ThreadSanitizer reports the plain counter" "$work/out"
	elif grep -q "data race" "$work/out"; then
		ok "$name: ThreadSanitizer reports the plain counter"
	else
		ko "$name: ThreadSanitizer reports the plain counter" "$work/out"
	fi
	if $run_timeout $no_aslr "$work/atomic" > "$work/out" 2>&1; then
		ok "$name: the single-writer relaxed atomic is race-free"
	else
		ko "$name: the single-writer relaxed atomic is race-free" "$work/out"
	fi
}

run_one() {
	src=$1
	name=$(basename "$src")
	wanted "$name" || return 0
	case "$name" in
		*.tsan.c) run_tsan "$src" ;;
		*.fail.c)
			if build "$src" "$work/t" > "$work/err" 2>&1; then
				ko "$name must not compile on DPDK $branch"
			else
				ok "$name does not compile on DPDK $branch"
			fi ;;
		*)
			if ! build "$src" "$work/t" > "$work/err" 2>&1; then
				ko "$name builds" "$work/err"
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

echo "DPDK $version: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
