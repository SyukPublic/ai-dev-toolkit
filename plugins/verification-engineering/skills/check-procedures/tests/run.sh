#!/usr/bin/env bash
# Run the examples of the check-procedures skill and the facts its references state.
#
#   bash tests/run.sh [--keep]
#
# Runs only when invoked. Works on made-up data in a new temporary directory, starts and stops only its
# own helpers, needs no network and no root. Every BAD example must give the wrong verdict it warns of,
# and its GOOD one the right verdict on the same input. Exit 0: every planned check ran once and passed.
# Exit 1: a check failed. Exit 2: something did not run, the examples and the plan do not agree, or the
# results could not be summed up; 2 wins over 1, and a 2 is never a pass. It first checks itself: how it
# sums up made-up results, also when one of the tools it uses for that fails.
# shellcheck disable=SC2317,SC2016,SC2034  # setup_* and state_* are called by name; tools are written as text
# shellcheck disable=SC2030,SC2031  # the self-check runs example() with another work directory, in a subshell
set -uo pipefail
here=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd) || exit 2
keep=0
case ${1-} in
    "") ;;
    --keep) keep=1 ;;
    *) sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
cannot() { echo "RESULT: not complete, this is not a pass: $*"; exit 2; }
for tool in awk sort uniq cut cmp comm mktemp timeout dash; do
    command -v "$tool" > /dev/null || cannot "$tool is missing"
done
work=$(mktemp -d "${TMPDIR:-/tmp}/check-procedures-tests.XXXXXX") || exit 2
trap 'wait; if ((keep)); then echo "kept: $work"; else rm -rf -- "$work"; fi' EXIT # wait: jobs still write there
blocks=$work/blocks
mkdir "$blocks" || exit 2
: > "$work/planned" && : > "$work/results" || exit 2

# --- The examples: every sh or bash block starts with "# BAD: <name>", "# GOOD: <name>" or "# fragment".
awk -v out="$blocks" '
    FNR == 1 && on      { print "ERROR " file ": a block is not closed"; bad = 1; on = 0 }
    { sub(/\r$/, ""); file = FILENAME }
    !on && /^```/       { on = 1; first = 1; target = ""; lang = substr($0, 4); next }
    on && /^```/        { if (first && lang ~ /^(sh|bash)$/) { print "ERROR " file ": empty block"; bad = 1 }
                          on = 0; if (target) close(target); next }
    on && first         { first = 0
                          if (lang !~ /^(sh|bash)$/ || /^# fragment/) next
                          if ($0 !~ /^# (BAD|GOOD): [a-z-]+$/) {
                              print "ERROR " file ":" FNR ": block without a mark"; bad = 1; next }
                          target = out "/" $3 "." ($2 == "BAD:" ? "bad" : "good") "." lang
                          if (seen[target]++) { print "ERROR " file ": twice: " target; bad = 1 } }
    on && target        { print > target }
    END                 { if (on) { print "ERROR " file ": a block is not closed"; bad = 1 }; exit bad }
' "$here"/../references/*.md || cannot "the examples were not extracted"

# --- The input of each example: setup_<name> <input>, run in an empty directory under set -e. A set-up that
# fails means NOT RUN; 3 says that a tool is missing.
unknown() { echo "no such input: $1"; return 1; }
tool() { # tool <file>: an executable /bin/sh script from standard input
    { echo '#!/bin/sh'; cat; } > "$1" && chmod +x "$1"
}
exits() { echo "exit $2" | tool "$1"; }
helper() { # helper <file>: ends on TERM, and by itself after 15 seconds
    tool "$1" <<'X'
trap 'exit 0' TERM
if [ -e becomes-ready ]; then echo "answer 42" > helper.out; : > helper.ready; fi
i=0; while [ "$i" -lt 150 ]; do sleep 0.1; i=$((i + 1)); done
X
}
setup_left-over() {
    echo "a,1" > expected.csv && echo "a,1" > out.csv
    case $1 in
        fails) exits export 3 ;;
        works) echo 'echo "a,1" > "$1"' | tool export ;;
        differs) echo 'echo "a,2" > "$1"' | tool export ;;
        *) unknown "$1" ;;
    esac
}
setup_ready-flag() {
    if [[ $1 == second-fails ]]; then
        echo '[ ! -e used ] && : > used' | tool prepare
    else exits prepare 0; fi
}
setup_planned-names() {
    printf '%s\n' a b c > planned.list
    case $1 in
        b-twice) printf '%s\n' a b b > done.list ;;
        all) printf '%s\n' c a b > done.list ;;
        none-planned) : > planned.list; : > done.list ;;
        planned-twice) printf '%s\n' a b b > planned.list; cp planned.list done.list ;;
        *) unknown "$1" ;;
    esac
}
setup_no-cases() {
    mkdir cases
    echo 'grep -q good "$1"' | tool validate
    case $1 in
        none) ;;
        good-case) echo good > cases/a.txt ;;
        bad-case) echo wrong > cases/a.txt ;;
        *) unknown "$1" ;;
    esac
}
setup_empty-results() {
    case $1 in
        both-missing) ;;
        both-empty) : > rejected.txt; : > expected.txt ;;
        unexpected) echo "row 3" > rejected.txt; : > expected.txt ;;
        *) unknown "$1" ;;
    esac
}
validator() { if [[ $1 == fails ]]; then exits validator 7; else exits validator 0; fi; }
setup_pipe-status() { validator "$1"; }
setup_options-leak() { exits validator 0 && echo old > notes.txt; }
setup_negated-grep() {
    case $1 in
        no-log) ;;
        clean-log) echo "all good" > app.log ;;
        error-log) echo "ERROR 1" > app.log ;;
        *) unknown "$1" ;;
    esac
}
setup_grep-several() {
    echo READY > node1.log
    case $1 in
        second-missing) ;;
        both) echo READY > node2.log ;;
        one-ready) echo starting > node2.log ;;
        *) unknown "$1" ;;
    esac
}
setup_grouping() { if [[ $1 == fails ]]; then exits app 9; else exits app 0; fi; }
setup_set-e-function() { if [[ $1 == fails ]]; then exits compare-schema 4; else exits compare-schema 0; fi; }
setup_wait-status() {
    exits check-b 0
    if [[ $1 == a-fails ]]; then exits check-a 5; else exits check-a 0; fi
}
setup_last-line() {
    echo '[ "$1" != broken ]' | tool validate
    case $1 in
        no-newline) printf 'one\nbroken' > cases.list ;;
        all-good) printf 'one\ntwo\n' > cases.list ;;
        no-list) ;;
        empty-list) : > cases.list ;;
        directory) mkdir cases.list ;;
        *) unknown "$1" ;;
    esac
}
setup_clean-own() {
    mkdir -p work/run-first work/run-12 work/run-1 # run-1 belongs to another run
    case $1 in
        other-run) printf 'work/run-first\nwork/run-12\n' > created.list ;;
        cut-short) printf 'work/run-first\nwork/run-1' > created.list ;; # was to be run-12
        no-newline) printf 'work/run-first\nwork/run-12' > created.list ;;
        only-entry-cut) printf 'work/run-1' > created.list ;;
        nothing-created) : > created.list ;;
        no-list) ;;
        directory) mkdir created.list ;;
        *) unknown "$1" ;;
    esac
}
left() { # left <path>...: the last line the example printed, and which of the paths are still there
    local last path
    last=$(tail -n 1 "$PWD.out") || return 1
    printf '%s; left:' "$last"
    for path in "$@"; do if [[ -e $path ]]; then printf ' %s' "${path#work/}"; fi; done
    echo
}
state_clean-own() { left work/run-first work/run-12 work/run-1; }
setup_clean-search() {
    mkdir a b
    if [[ $1 == b-error ]]; then echo '[ "$1" = b ] && exit 2; exit 1' | tool in-use; else exits in-use 1; fi
}
state_clean-search() { left a b; }
setup_clean-goes-on() {
    mkdir first second third
    if [[ $1 == first-not-empty ]]; then : > first/file; fi
}
state_clean-goes-on() { left first second third; }
setup_pgrep-name() {
    command -v pgrep > /dev/null || return 3
    helper synthetic-traffic-helper
    : > becomes-ready
    ./synthetic-traffic-helper > /dev/null 2>&1 & echo $! > helper.pid
    local i
    for ((i = 0; i < 50; i++)); do [[ -e helper.ready ]] && break; sleep 0.1; done
    [[ -e helper.ready ]]
    if [[ $1 == ended ]]; then kill "$!"; wait "$!"; fi
}
setup_wait-ready() { helper helper; if [[ $1 == ready ]]; then : > becomes-ready; fi; }
setup_teeth() {
    echo "total=3" > good.txt
    case $1 in
        no-teeth) exits check 0 ;;
        has-teeth) echo 'grep -q total=3 "$1"' | tool check ;;
        nothing-broken) echo "sum=3" > good.txt; exits check 0 ;;
        *) unknown "$1" ;;
    esac
}
setup_refusal() {
    printf 'id,date\n1,2026-01-05\n2,\n' > broken.csv
    printf 'id,date\n1,2026-01-05\n2,2026-01-06\n' > good.csv
    case $1 in
        not-installed) ;;
        refuses) printf 'grep -q ",$" "$1" || exit 0\necho "line 3: no date" >&2\nexit 65\n' | tool import ;;
        refuses-everything) printf 'echo "line 3: no date" >&2\nexit 65\n' | tool import ;;
        other-reason) printf 'echo "line 3: too long" >&2\nexit 65\n' | tool import ;;
        crashes-on-good) printf 'grep -q ",$" "$1" || exit 139\necho "line 3: no date" >&2\nexit 65\n' | tool import ;;
        accepts) exits import 0 ;;
        *) unknown "$1" ;;
    esac
}
setup_runbook-blocks() {
    echo "test 1 = 1" > copy-of-step.sh
    case $1 in
        changed) printf 'Step\n```sh\ntest 1 = 2\n```\n' > runbook.md ;;
        same) printf 'Step\n```sh\ntest 1 = 1\n```\n' > runbook.md ;;
        no-block) printf 'Step\n' > runbook.md ;;
        empty-block) printf 'Step\n```sh\n```\n' > runbook.md ;;
        only-comment) printf 'Step\n```sh\n\n  # run the probe\n```\n' > runbook.md ;;
        not-closed) printf 'Step\n```sh\ntest 1 = 1\n' > runbook.md ;;
        first-fails) printf 'Step\n```sh\ntest 1 = 2\ntest 1 = 1\n```\n' > runbook.md ;;
        first-fails-one-line) printf 'Step\n```sh\ntest 1 = 2; test 1 = 1\n```\n' > runbook.md ;;
        failure-hidden) printf 'Step\n```sh\ntest 1 = 2 || true\n```\n' > runbook.md ;;
        other-block) printf 'Step\n```sh\ntest 1 = 1\n```\nand\n```bash\ntest 1 = 2\n```\n' > runbook.md ;;
        not-sh) printf 'Step\n```text\ntest 1 = 1\n```\n' > runbook.md ;;
        command-elsewhere) printf 'Step\n```text\ntest 1 = 1\n```\nand\n```sh\n```\n' > runbook.md ;;
        closed-by-tildes) printf 'Step\n```sh\ntest 1 = 1\n~~~\ntest 1 = 2\n' > runbook.md ;;
        closed-by-other-mark) printf 'Step\n```sh\ntest 1 = 1\n```bash\ntest 1 = 2\n' > runbook.md ;;
        only-assignment) printf 'Step\n```sh\nINPUT=cases.txt\n```\n' > runbook.md ;;
        with-comment) printf 'Step\n```sh\n# the probe; see "ports"\ntest 1 = 1\n```\n' > runbook.md ;;
        *) unknown "$1" ;;
    esac
}

# --- The plan: example | part | input | exit code | how the last line of its output (or state) starts.
# The BAD row and the first GOOD row of an example have the same input.
cat > "$work/examples" <<'X' || cannot "the plan was not written"
left-over|bad|fails|0|met
left-over|good|fails|2|no verdict: export ended with 3
left-over|good|works|0|met
left-over|good|differs|1|violated
ready-flag|bad|second-fails|0|met in ./run.
ready-flag|good|second-fails|2|no verdict: the run did not start
ready-flag|good|works|0|met in ./run.
planned-names|bad|b-twice|0|met
planned-names|good|b-twice|2|no verdict: not every planned
planned-names|good|all|0|met
planned-names|good|none-planned|2|no verdict: nothing was planned
planned-names|good|planned-twice|2|no verdict: a name is planned twice
no-cases|bad|none|0|met
no-cases|good|none|2|no verdict: no cases
no-cases|good|good-case|0|met
no-cases|good|bad-case|1|violated
empty-results|bad|both-missing|0|met
empty-results|good|both-missing|2|no verdict: rejected.txt
empty-results|good|both-empty|0|met
empty-results|good|unexpected|1|violated
pipe-status|bad|fails|0|met
pipe-status|good|fails|1|violated
pipe-status|good|works|0|met
negated-grep|bad|no-log|0|met
negated-grep|good|no-log|2|no verdict: app.log
negated-grep|good|clean-log|0|met
negated-grep|good|error-log|1|violated
grep-several|bad|second-missing|0|met
grep-several|good|second-missing|2|no verdict: node2.log
grep-several|good|both|0|met
grep-several|good|one-ready|1|violated
grouping|bad|fails|0|met
grouping|good|fails|1|violated: app ended with 9
grouping|good|works|0|met
set-e-function|bad|fails|0|met
set-e-function|good|fails|1|violated
set-e-function|good|works|0|met
wait-status|bad|a-fails|0|met
wait-status|good|a-fails|1|violated
wait-status|good|works|0|met
last-line|bad|no-newline|0|met
last-line|good|no-newline|1|violated
last-line|good|all-good|0|met
last-line|good|no-list|2|no verdict: cases.list was not read
last-line|good|empty-list|2|no verdict: cases.list is empty
last-line|good|directory|2|no verdict: cases.list was not read
options-leak|bad|works|1|the shell has changed
options-leak|good|works|0|the shell is as before
clean-own|bad|other-run|0|clean; left:
clean-own|good|other-run|0|clean; left: run-1
clean-own|good|cut-short|2|nothing removed: the last entry of the list is not complete; left: run-first run-12 run-1
clean-own|good|no-newline|2|nothing removed: the last entry of the list is not complete; left: run-first run-12 run-1
clean-own|good|only-entry-cut|2|nothing removed: the last entry of the list is not complete; left: run-first run-12 run-1
clean-own|good|nothing-created|0|clean; left: run-first run-12 run-1
clean-own|good|no-list|2|nothing removed: no list of this run; left: run-first run-12 run-1
clean-own|good|directory|2|nothing removed: no list of this run; left: run-first run-12 run-1
clean-search|bad|b-error|0|clean; left:
clean-search|good|b-error|2|nothing removed, no answer for: b; left: a b
clean-search|good|free|0|clean; left:
clean-goes-on|bad|first-not-empty|0|clean; left: first second third
clean-goes-on|good|first-not-empty|2|not clean, left: first; left: first
clean-goes-on|good|all-empty|0|clean; left:
pgrep-name|bad|runs|0|not running
pgrep-name|good|runs|0|running
pgrep-name|good|ended|0|not running
wait-ready|bad|never-ready|1|violated: wrong answer
wait-ready|good|never-ready|2|no verdict
wait-ready|good|ready|0|met
teeth|bad|no-teeth|0|met: the check works
teeth|good|no-teeth|1|violated: a wrong total gives 0
teeth|good|has-teeth|0|met: the check works
teeth|good|nothing-broken|2|no verdict
refusal|bad|not-installed|0|met
refusal|good|not-installed|2|no verdict: import ended with 127
refusal|good|refuses|0|met
refusal|good|refuses-everything|1|violated: the good file was refused
refusal|good|crashes-on-good|2|no verdict: import ended with 139 on the good file
refusal|good|other-reason|1|violated: refused for another
refusal|good|accepts|1|violated: the broken file was accepted
runbook-blocks|bad|changed|0|met
runbook-blocks|good|changed|1|violated
runbook-blocks|good|same|0|met
runbook-blocks|good|no-block|2|no verdict
runbook-blocks|good|empty-block|2|no verdict
runbook-blocks|good|only-comment|2|no verdict
runbook-blocks|good|not-closed|2|no verdict
runbook-blocks|good|first-fails|2|no verdict
runbook-blocks|good|first-fails-one-line|2|no verdict
runbook-blocks|good|failure-hidden|2|no verdict
runbook-blocks|good|other-block|2|no verdict
runbook-blocks|good|not-sh|2|no verdict
runbook-blocks|good|command-elsewhere|2|no verdict
runbook-blocks|good|closed-by-tildes|2|no verdict
runbook-blocks|good|closed-by-other-mark|2|no verdict
runbook-blocks|good|only-assignment|2|no verdict
runbook-blocks|good|with-comment|0|met
X
# --- Facts without an example: name | shells | exit code | command. "linux" needs Linux and no root,
# "foreign" a process 1 that this user may not signal.
cat > "$work/facts" <<'X' || cannot "the plan was not written"
pipestatus|bash|7|sh -c 'exit 7' | true; exit "${PIPESTATUS[0]}"
pipefail|bash|1|set -o pipefail; false | true
pipefail-sigpipe|bash|141|set -o pipefail; yes | grep -q y
export-hides|bash dash|0|export v="$(false)"
local-hides|bash dash|0|f() { local v="$(false)"; }; f
readonly-hides|bash dash|0|readonly v="$(false)"
declare-hides|bash|0|declare v="$(false)"
assignment-keeps|bash dash|1|v=$(false)
trap-exit-0|bash dash|0|trap 'true; exit 0' EXIT; exit 3
trap-keeps|bash dash|3|trap true EXIT; exit 3
trap-fails|bash dash|3|trap false EXIT; exit 3
trap-fails-set-e|bash dash|1|set -e; trap 'false; true' EXIT; exit 3
wait-last-only|bash dash|0|false & a=$!; true & b=$!; wait "$a" "$b"
wait-pid|bash dash|1|false & a=$!; true & wait "$a"
subshell-loop|bash dash|0|n=0; printf 'a\nb\n' | while read -r x; do n=$((n + 1)); done; [ "$n" -eq 0 ]
missing-list|bash dash|0|bad=0; while read -r x; do bad=1; done < no-file 2> err; [ "$bad" -eq 0 ]
read-eats-list|bash dash|0|n=0; while read -r x; do cat > cat.out; n=$((n + 1)); done < two; [ "$n" -eq 1 ]
read-directory|bash dash|0|bad=0; while read -r x; do bad=1; done < dir 2> err; [ "$bad" -eq 0 ]
last-command-decides|bash dash|0|test 1 = 2; test 1 = 1
set-e-off-in-subshell|bash dash|0|(set -e; false; true) || exit 9
set-C-refuses|bash dash|7|(set -C; echo new > one) 2> err; [ "$(cat one)" = old ] && exit 7
set-C-paren-body|bash dash|0|f() ( set -C ); f; echo new > one
set-C-brace-body|bash dash|7|f() { set -C; }; f; (echo new > one) 2> err || exit 7
process-substitution|bash|0|diff <(cat no1 2> err) <(cat no2 2> err)
grep-missing|bash dash|2|grep x no-file 2> err
grep-no|bash dash|1|grep x one
grep-q-match-and-missing|bash dash|0|grep -q old one no-file 2> err
grep-q-missing-and-match|bash dash|0|grep -q old no-file one 2> err
grep-q-no-match-and-missing|bash dash|2|grep -q x one no-file 2> err
cmp-missing|bash dash|2|cmp one no-file 2> err
diff-missing|bash dash|2|diff one no-file 2> err
timeout-124|bash dash|124|timeout 0.2 sleep 5
timeout-125|bash dash|125|timeout nonsense true 2> err
timeout-k-137|bash dash|137|timeout -k 0.2 2 sh -c 'trap "" TERM; i=0; while [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done' 2> err
timeout-passes-term|bash dash|143|timeout -k 5 60 sleep 5 & p=$!; sleep 0.3; kill "$p"; wait "$p"
code-126|linux|126|./not-executable 2> err
code-127|bash dash|127|./not-there 2> err
code-143|bash dash|143|sh -c 'kill -TERM $$'
empty-variable|bash dash|0|D=; [ "$D/build" = /build ]
empty-variable-guard|bash dash|7|D=; (: "${D:?}") 2> err || exit 7
mkdir-exists|bash dash|1|mkdir dir 2> err
mkdir-p-exists|bash dash|0|mkdir -p dir
kill-0-ended-child|bash dash|1|true & p=$!; wait "$p"; kill -0 "$p" 2> err
kill-0-not-allowed|foreign|1|kill -0 1 2> err
link-slash|linux|0|ln -s full link; rm -rf link/; [ -L link ] && [ -d full ] && [ ! -e full/file ]
link-only|linux|0|ln -s full link; rm -rf link; [ ! -L link ] && [ -e full/file ]
unsearchable-parent|linux|1|chmod 0 full; [ -e full/file ]; c=$?; chmod 700 full; exit $c
script-hides|script|0|script -q -c 'exit 7' log > err
script-e|script|7|script -q -e -c 'exit 7' log > err
script-log|script|0|script -q -c 'exit 7' log > err; tail -n 1 log | grep -q 'COMMAND_EXIT_CODE="7"'
pgrep-none|pgrep|1|pgrep -x no-such-name
pgrep-wrong-use|pgrep|2|pgrep -x '[' 2> err
pgrep-f-own-shell|pgrep|0|sh -c 'pgrep -f no-such-text-anywhere > found; grep -qx "$$" found'
X

# --- Run. Each check writes one line: PASS, FAIL or NOT RUN, its name, and why.
limit=100 # seconds for one example, far more than any needs: a slow machine must not look like a failed check
result() { echo "$1|$2|${3-}" >> "$work/results"; }
example() { # example <name> <part> <input> <code> <text> <file> <shell> <id>
    local dir=$work/$8 got last helper="" why
    mkdir "$dir" || { result "NOT RUN" "$8" "no directory"; return; }
    (set -e; cd "$dir"; "setup_$1" "$3") > "$dir.setup" 2>&1
    got=$?
    if [[ -r $dir/helper.pid ]]; then read -r helper < "$dir/helper.pid"; fi
    if ((got != 0)); then
        why="the set-up ended with $got: $(tail -n 1 "$dir.setup")"
        if ((got == 3)); then why="a tool is missing"; fi
        if [[ -n $helper ]]; then kill "$helper" 2> /dev/null; fi
        result "NOT RUN" "$8" "$why"; return
    fi
    (cd "$dir" && helper=$helper timeout "$limit" "$7" "$6") > "$dir.out" 2> "$dir.err" < /dev/null
    got=$?
    if [[ -n $helper ]]; then kill "$helper" 2> /dev/null; fi
    if ((got == 124)); then result "NOT RUN" "$8" "not ready within $limit seconds"; return; fi
    if declare -F "state_$1" > /dev/null; then
        (cd "$dir" && "state_$1") >> "$dir.out" || { result "NOT RUN" "$8" "the state was not read"; return; }
    fi
    last=$(tail -n 1 "$dir.out") || { result "NOT RUN" "$8" "the output was not read"; return; }
    # "met" and what is left must be the whole line, or "met" would also match "met in ..."
    if ((got == $4)) && { [[ $last == "$5" ]] || [[ $5 != met && $5 != *left:* && $last == "$5"* ]]; }; then
        result PASS "$8"
    else result FAIL "$8" "exit $got, last line: $last"; fi
}
# Never call it in a condition or before "||" or "&&": set -e would be off in the set-ups, down to their
# own subshells. The self-check calls it in the same way as the run does.
run_examples() { # every row of $work/examples, with the blocks of $work/blocks
    local name part input code text file shell shells id
    while IFS='|' read -r name part input code text <&3; do
        [[ -n $text ]] || cannot "a row of the examples has no text: $name"
        for file in "$work/blocks/$name.$part".sh "$work/blocks/$name.$part".bash; do
            [[ -e $file ]] || continue
            shells=(bash); if [[ $file == *.sh ]]; then shells=(bash dash); fi
            for shell in "${shells[@]}"; do
                id=$name.$part.$input.$shell
                echo "$id" >> "$work/planned" || cannot "the plan was not written"
                example "$name" "$part" "$input" "$code" "$text" "$file" "$shell" "$id" &
            done
        done
    done 3< "$work/examples"
    local read=$?
    wait
    return "$read"
}
foreign() { # may this user not signal process 1? Only a clear yes counts: another user's, and no CAP_KILL
    local ids caps
    ids=$(awk '/^Uid:/ { print "", $2, $4, "" }' /proc/1/status 2> /dev/null) || return 1 # real and saved user
    caps=$(awk '/^CapEff:/ { print $2 }' /proc/self/status 2> /dev/null) || return 1
    [[ $ids =~ ^\ [0-9]+\ [0-9]+\ $ && $caps =~ ^[0-9a-fA-F]+$ ]] || return 1
    [[ $ids != *" $UID "* && $ids != *" $EUID "* ]] && (((16#$caps & 16#20) == 0))
}
fact() { # fact <name> <shell> <code> <command> <id>
    local dir=$work/$5 got
    if ! mkdir "$dir" "$dir/dir" "$dir/full" || ! echo old > "$dir/one" || ! printf 'a\nb\n' > "$dir/two" ||
        ! : > "$dir/not-executable" || ! : > "$dir/full/file"; then
        result "NOT RUN" "$5" "no input"; return
    fi
    (cd "$dir" && env --default-signal=PIPE "$2" -c "$4"; exit "$?") > "$dir.out" 2>&1 < /dev/null
    got=$?
    if ((got == $3)); then result PASS "$5"; else result FAIL "$5" "exit $got, not $3"; fi
}

# --- The verdict: names against names, never a number alone. Every step is checked, because a list that was
# not made looks like an empty one. summary <directory> reads there: the tables examples and facts, the
# extracted blocks, planned (a name for each check and shell) and results.
count() { # count <pattern> <file>: grep says 1 for "none", which is an answer, and 2 for an error
    local n
    n=$(grep -c "$1" "$2")
    case $? in 0 | 1) echo "$n" ;; *) return 2 ;; esac
}
same() { # same <file> <file> <what differs>: 0 equal, 1 different, and then it says how
    cmp -s "$1" "$2"
    case $? in
        0) return 0 ;;
        1) echo "$3:"; comm -3 "$1" "$2"; return 1 ;;
        *) cannot "two lists were not compared" ;;
    esac
}
summary() (
    cd "$1" || cannot "no directory of results"
    complete=yes
    sort -t '|' -k 2 results > results.sorted || cannot "the results were not sorted"
    planned=$(count . planned) || cannot "the plan was not read"
    passed=$(count '^PASS|' results.sorted) || cannot "the results were not read"
    failed=$(count '^FAIL|' results.sorted) || cannot "the results were not read"
    all=$(count '' results.sorted) || cannot "the results were not read"
    if ((passed != all)); then grep -v '^PASS|' results.sorted || cannot "the results were not read"; fi
    if ((passed + failed != all)); then complete=no; fi # NOT RUN, or a line nobody expects
    if ((planned == 0)); then echo "nothing was planned"; complete=no; fi

    # Every row of the tables was planned.
    cut -d '|' -f 1-3 examples > rows.examples || cannot "the examples were not listed"
    sed 's/|.*//; s/^/fact|/' facts > rows.facts || cannot "the facts were not listed"
    cat rows.examples rows.facts > rows || cannot "the rows were not listed"
    tr '|' . < rows > rows.names || cannot "the rows were not listed"
    sort rows.names > rows.sorted || cannot "the rows were not sorted"
    sed 's/\.[a-z]*$//' planned > planned.names || cannot "the plan was not read"
    sort -u planned.names > planned.rows || cannot "the plan was not sorted"
    same rows.sorted planned.rows "rows of the tables (left) and planned checks (right) differ" || complete=no

    # The blocks of the references are those of the table.
    ls blocks > blocks.files || cannot "the blocks were not listed"
    sed 's/\.[a-z]*$//' blocks.files > blocks.names || cannot "the blocks were not listed"
    sort blocks.names > blocks.sorted || cannot "the blocks were not sorted"
    cut -d '|' -f 1,2 examples > parts || cannot "the examples were not listed"
    tr '|' . < parts > parts.names || cannot "the examples were not listed"
    sort -u parts.names > parts.sorted || cannot "the examples were not sorted"
    same blocks.sorted parts.sorted "blocks of the references (left) and of the table (right) differ" || complete=no

    # Each planned check gave a result, once.
    sort planned > planned.sorted || cannot "the plan was not sorted"
    uniq -d planned.sorted > planned.twice || cannot "the plan was not checked"
    twice=$(count . planned.twice) || cannot "the plan was not checked"
    if ((twice != 0)); then echo "planned twice:"; cat planned.twice; complete=no; fi
    cut -d '|' -f 2 results > ran || cannot "the results were not listed"
    sort ran > ran.sorted || cannot "the results were not sorted"
    same planned.sorted ran.sorted "planned checks (left) and results (right) differ" || complete=no

    echo "checks passed $passed of $planned planned"
    if [[ $complete != yes ]]; then echo "RESULT: not complete, this is not a pass"; exit 2; fi
    if ((failed != 0)); then echo "RESULT: failed"; exit 1; fi
    if ((passed != planned)); then cannot "the numbers do not agree"; fi
    echo "RESULT: passed"
)

# --- The runner checks itself first: if it cannot tell a pass from a failure, nothing below can be believed.
self=$work/self
mkdir "$self" || cannot "no directory for the self-check"
declare -A wanted=()
intercept() { # intercept <tool> <arguments>: counts the calls, and the one numbered $fail_at fails
    local tool=$1 calls; shift
    echo call >> "calls.$tool"
    calls=$(command grep -c call "calls.$tool")
    if ((calls == fail_at)); then return 2; fi
    command "$tool" "$@"
}
sums_up() { # sums_up <name> <expected code> <edit> [<n> <tool>...]: made-up results; call n of the tools fails
    local dir=$self/$1 edit=$3 fail_at=${4-0} tool
    wanted[$1]=$2
    (
        mkdir -p "$dir/blocks" && cd "$dir" || exit 3
        : > blocks/x.bad.sh && : > blocks/x.good.sh && echo 'y|bash|0|true' > facts || exit 3
        printf 'x|bad|in|0|met\nx|good|in|2|no verdict\n' > examples || exit 3
        printf '%s\n' x.bad.in.bash x.good.in.bash fact.y.bash > planned || exit 3
        printf 'PASS|%s|\n' x.bad.in.bash x.good.in.bash fact.y.bash > results || exit 3
        eval "$edit" || exit 3
        for tool in "${@:5}"; do eval "$tool() { intercept $tool \"\$@\"; }"; done
        summary "$dir" > out 2>&1
        echo "$?" > code
    ) &
}
one_failed="sed -i 's/^PASS|x.good/FAIL|x.good/' results"
sums_up all-passed 0 true
sums_up one-failed 1 "$one_failed"
sums_up one-not-run 2 "sed -i 's/^PASS|x.good/NOT RUN|x.good/' results"
sums_up failed-and-not-run 2 "sed -i 's/^PASS|x.good/NOT RUN|x.good/; s/^PASS|x.bad/FAIL|x.bad/' results"
sums_up result-lost 2 "sed -i /x.good/d results"
sums_up result-twice 2 "sed -i s/x.good/x.bad/ results"
sums_up planned-twice 2 "sed -i s/x.good/x.bad/ results planned"
sums_up row-skipped 2 "sed -i /fact/d results planned"
sums_up block-unknown 2 ": > blocks/z.bad.sh"
sums_up nothing-planned 2 ": > results; : > planned; : > examples; : > facts; rm blocks/*"
# One check has failed, and one call of one tool fails while that is summed up: never 0, and not 1 either.
tools=(sort grep cmp cut sed tr uniq ls cat)
sums_up no-call-fails 1 "$one_failed" 0 "${tools[@]}"
wait
for tool in "${tools[@]}"; do
    calls=$(grep -c call "$self/no-call-fails/calls.$tool") || cannot "the calls of $tool were not counted"
    for ((n = 1; n <= calls; n++)); do sums_up "$tool-fails-$n" 2 "$one_failed" "$n" "$tool"; done
done
wait
for name in "${!wanted[@]}"; do
    read -r code < "$self/$name/code" || cannot "the self-check $name gave no result"
    if ((code != wanted[$name])); then cat "$self/$name/out"; cannot "self-check $name: $code, not ${wanted[$name]}"; fi
done
# A set-up that fails half-way: NOT RUN, and the example does not start. An example over the time limit: NOT
# RUN. "works" is the control.
setup_slow() { :; }
setup_self() { case $1 in fails) cat no-such-file; echo "goes on" ;; no-tool) return 3 ;; works) ;; esac; }
mkdir "$self/blocks" || cannot "no directory for the self-check"
echo ': > started; echo met' > "$self/blocks/self.good.bash" || cannot "no input for the self-check"
echo 'sleep 30; echo met' > "$self/blocks/slow.good.bash" || cannot "no input for the self-check"
printf '%s|0|met\n' self\|good\|{fails,no-tool,works} slow\|good\|works > "$self/examples" ||
    cannot "no input for the self-check"
(work=$self; limit=5; run_examples; exit "$?")
ran=$?
((ran == 0)) || cannot "the set-ups of the self-check did not run"
for line in 'NOT RUN|self.good.fails.bash|the set-up ended with' 'NOT RUN|self.good.no-tool.bash|a tool is missing' \
    'NOT RUN|slow.good.works.bash|not ready within' 'PASS|self.good.works.bash|'; do
    grep -qF "$line" "$self/results" || cannot "the self-check of the set-ups has no line: $line"
done
if [[ -e $self/self.good.fails.bash/started || ! -e $self/self.good.works.bash/started ]]; then
    cannot "an example starts although its set-up failed, or none starts"
fi
echo "self-check of the runner: ${#wanted[@]} made-up results and 4 made-up examples, as expected"

run_examples
ran=$?
((ran == 0)) || cannot "the examples were not read"
while IFS='|' read -r name shells code command <&3; do
    why=""
    case $shells in
        linux) shells="bash dash"; if [[ $(uname -s) != Linux || $EUID -eq 0 ]]; then why="needs Linux and no root"; fi ;;
        foreign) shells="bash dash"; foreign || why="process 1 may be signalled by this user, or that is not known" ;;
        script | pgrep) command -v "$shells" > /dev/null || why="$shells is missing"; shells="bash dash" ;;
    esac
    for shell in $shells; do
        id=fact.$name.$shell
        echo "$id" >> "$work/planned" || cannot "the plan was not written"
        if [[ -n $why ]]; then result "NOT RUN" "$id" "$why"; else fact "$name" "$shell" "$code" "$command" "$id" & fi
    done
done 3< "$work/facts" || cannot "the plan was not read"
wait
printf 'bash %s; dash %s\n' "$(bash -c 'echo "$BASH_VERSION"')" \
    "$(dpkg-query -W -f '${Version}' dash 2> /dev/null || echo "version unknown")"
summary "$work"
exit "$?"
