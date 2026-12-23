#!/usr/bin/env bash
# Check the examples of the build-dependencies skill with the tools you name.
#
#   bash tests/run.sh --python PATH [--python PATH ...] [--cmake PATH ...] [--cxx PATH]
#                     [--uv PATH] [--pkg-config PATH] [--keep]
#
# Runs only when invoked. Works in a new temporary directory, offline, as the calling user; installs
# nothing, needs no sudo, and changes none of your environments. Exit 0: every case ran and passed.
# Exit 1: a case failed. Exit 2: a case or a group did not run (a tool not given, a permission case
# under root); 2 wins over 1, every result is still printed, and a 2 is never a pass.
set -uo pipefail
here=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
pythons=() cmakes=() cxx="" uv="" pkgconfig="" keep=0
usage() { sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }
while (($#)); do
    case $1 in
        --python|--cmake|--cxx|--uv|--pkg-config)
            if (($# < 2)); then echo "$1 needs a value" >&2; exit 2; fi
            case $1 in
                --python) pythons+=("$2") ;;
                --cmake) cmakes+=("$2") ;;
                --cxx) cxx=$2 ;;
                --uv) uv=$2 ;;
                --pkg-config) pkgconfig=$2 ;;
            esac
            shift 2 ;;
        --keep) keep=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
    esac
done

work=$(mktemp -d "${TMPDIR:-/tmp}/build-dependencies-tests.XXXXXX") || exit 2
cleanup() {
    chmod -R u+rwX "$work" 2>/dev/null
    if ((keep)); then echo "kept: $work"; else rm -rf "$work"; fi
}
trap cleanup EXIT
log="$work/results.log"
status=0
note() { # note <exit code of a group>: 2 wins over 1 wins over 0
    if (($1 == 2)) || ((status == 2)); then status=2; elif (($1 != 0)); then status=1; fi
}
notrun() { echo "NOT RUN $1" | tee -a "$log"; note 2; }
usable() { [[ -n $1 && -x $1 && ! -d $1 ]]; }

if ((${#pythons[@]} == 0)); then
    notrun "everything: no --python given (it extracts the examples)"
    exit 2
fi
for py in "${pythons[@]}"; do
    usable "$py" || { notrun "python group: $py is not an executable file"; }
done
first=${pythons[0]}
if ! usable "$first"; then exit 2; fi

blocks="$work/blocks"
if ! "$first" -I "$here/extract_blocks.py" "$here/../references" "$blocks" | tee -a "$log"; then
    echo "FAIL extraction: a code block in references/ is not marked, or none was found" | tee -a "$log"
    notrun "the groups below: nothing to test"
    exit 2
fi

if ((${#cmakes[@]} == 0)); then
    notrun "cmake group: no --cmake given"
fi
for cmake in "${cmakes[@]}"; do
    if ! usable "$cmake"; then notrun "cmake group: $cmake is not an executable file"; continue; fi
    if ! usable "$cxx"; then notrun "cmake group for $cmake: no usable --cxx given"; continue; fi
    pc=""
    if [[ -n $pkgconfig ]]; then
        if usable "$pkgconfig"; then pc=$pkgconfig; else notrun "pkg-config cases: $pkgconfig is not an executable file"; fi
    fi
    bash "$here/cmake_cases.sh" "$cmake" "$cxx" "$blocks" "$work/cmake-$RANDOM" "$pc" | tee -a "$log"
    note "${PIPESTATUS[0]}"
done

n=0
for py in "${pythons[@]}"; do
    usable "$py" || continue
    n=$((n + 1))
    "$py" -I -B "$here/python_cases.py" "$blocks" "$work/python-$n" | tee -a "$log"
    note "${PIPESTATUS[0]}"
done

bash "$here/reader_cases.sh" "$first" "$blocks" "$work/readers" | tee -a "$log"
note "${PIPESTATUS[0]}"

if usable "$uv"; then
    TARGET_PYTHONS=$(printf '%s\n' "${pythons[@]}") \
        bash "$here/lock_cases.sh" "$first" "$uv" "$blocks" "$here" "$work/locks" | tee -a "$log"
    note "${PIPESTATUS[0]}"
else
    notrun "lock group: no usable --uv given"
fi

passed=$(grep -c '^PASS ' "$log") failed=$(grep -c '^FAIL ' "$log") missing=$(grep -c '^NOT RUN ' "$log")
echo "summary: $passed passed, $failed failed, $missing not run"
case $status in
    0) echo "RESULT: PASS - every case ran and passed" ;;
    1) echo "RESULT: FAIL - see the FAIL lines" ;;
    *) echo "RESULT: NOT CHECKED - something did not run; this is not a pass" ;;
esac
exit "$status"
