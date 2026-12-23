#!/usr/bin/env bash
# reader_cases.sh <python> <blocks-dir> <work-dir>
# Feed read_list.sh and read_list.py the same files; they must agree, and a refused list must never
# reach the stand-in for sudo. Prints PASS/FAIL lines; exit 0 all passed, 1 a failure.
set -uo pipefail
python=$1 blocks=$2 work=$3
failed=0
tag="readers-bash${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}-$("$python" -c 'import platform; print(platform.python_version())')"
mkdir -p "$work" && cd "$work" || exit 2
stub="$work/sudo-stub"
printf '#!/bin/sh\necho "$@" >> "%s/sudo.log"\n' "$work" > "$stub"
chmod +x "$stub"

apply() { # apply <reader-output-file> : the privileged step, reached only after a full validation
    local names
    mapfile -t names < "$1"
    "$stub" apt-get install -y -- "${names[@]}"
}

case_() { # case_ <label> <printf-format> <want: accept|refuse> [<expected entries, space separated>]
    local label=$1 want=$3 expected=${4:-}
    printf "$2" > input.txt
    rm -f sudo.log
    bash "$blocks/read_list.sh" input.txt > bash.out 2> bash.err; local bcode=$?
    "$python" -I "$blocks/read_list.py" input.txt > py.out 2> py.err; local pcode=$?
    if ((bcode == 0)); then apply bash.out; fi
    local got_b got_p
    got_b=$(tr '\n' ' ' < bash.out | sed 's/ $//')
    got_p=$(tr '\n' ' ' < py.out | sed 's/ $//')
    local ok=1
    if [[ $want == accept ]]; then
        [[ $bcode == 0 && $pcode == 0 && $got_b == "$expected" && $got_p == "$expected" ]] || ok=0
    else
        [[ $bcode == 2 && $pcode == 2 && ! -e sudo.log ]] || ok=0
    fi
    if ((ok)); then
        echo "PASS $tag $label"
    else
        echo "FAIL $tag $label: bash exit $bcode [$got_b] $(head -c 120 bash.err); python exit $pcode [$got_p] $(head -c 120 py.err)"
        failed=1
    fi
}

case_ "LF lines are read alike" 'cmake\ngdb\n' accept "cmake gdb"
case_ "a last line without LF is read alike" 'cmake\ngdb' accept "cmake gdb"
case_ "an empty line is skipped alike" 'cmake\n\ngdb\n' accept "cmake gdb"
case_ "g++ is a valid name in both" 'g++\nlibfoo-dev\n' accept "g++ libfoo-dev"
case_ "CRLF is refused by both" 'cmake\r\ngdb\r\n' refuse
case_ "a carriage return inside a line is refused by both" 'cmake\rgdb\n' refuse
case_ "a NUL byte is refused by both" 'cmake\000\ngdb\n' refuse
case_ "a name against the grammar is refused by both" 'cmake\nGDB\n' refuse
case_ "a one-character name is refused by both" 'x\n' refuse
case_ "bytes that are not UTF-8 are refused by both" 'cmake\n\377gdb\n' refuse
case_ "an empty file gives an empty list in both" '' accept ""
rm -f input.txt
bash "$blocks/read_list.sh" missing.txt >/dev/null 2>&1; bcode=$?
"$python" -I "$blocks/read_list.py" missing.txt >/dev/null 2>&1; pcode=$?
if [[ $bcode == 2 && $pcode == 2 ]]; then echo "PASS $tag a missing file is refused by both"; else echo "FAIL $tag a missing file is refused by both: bash $bcode, python $pcode"; failed=1; fi
printf 'cmake\nGDB\n' > input.txt
rm -f sudo.log
if bash "$blocks/read_list.sh" input.txt > accepted.txt 2>/dev/null; then apply accepted.txt; fi
if [[ ! -e sudo.log ]]; then echo "PASS $tag a list refused at its second line never reaches sudo, not even its first entry"; else echo "FAIL $tag a list refused at its second line never reaches sudo"; failed=1; fi
exit $failed
