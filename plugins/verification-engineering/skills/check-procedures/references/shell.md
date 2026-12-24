# Exit Codes in Bash and sh

Where a failure gets lost between the program and the verdict. Measured with Bash 5.2.21, dash
0.5.12-6ubuntu5, grep 3.11, coreutils 9.4, diffutils 3.10 and util-linux 2.39.3 on Ubuntu 24.04, and
where it says so with Git for Windows (Bash 5.3.15). macOS was not measured: its Bash is 3.2 and its
tools are BSD ones. The examples run in Bash and dash, a BAD and its GOOD one on the same input.

## Contents

- Whose code is it
- "No" and "could not tell"
- Several files
- `||` and `&&` in one line
- `set -e` and traps
- Background jobs
- Reading a list
- At an operator's terminal
- Codes to know

## Whose code is it

After a pipe `$?` is the code of the last command. The job is green although the validator failed:

```sh
# BAD: pipe-status
./validator data | tee validator.log
code=$?
if [ "$code" -eq 0 ]; then echo "met"; else echo "violated"; exit 1; fi
```

```sh
# GOOD: pipe-status
./validator data > validator.log 2>&1
code=$?
cat validator.log
if [ "$code" -eq 0 ]; then echo "met"; else echo "violated"; exit 1; fi
```

- To see the output while it runs, use `| tee` in Bash and read `"${PIPESTATUS[0]}"` on the next line.
- `set -o pipefail` makes the pipe fail when any part fails. It also reports a producer stopped by a
  reader that had enough: `yes | grep -q y` ends with 141 (SIGPIPE), a false alarm.
- `pipefail` is in POSIX since 2024, but a given `sh` may not have it: dash 0.5.12-6ubuntu5 refuses it
  ("Illegal option"), the dash of Git for Windows accepts it. Try it in the shell that runs the script.
- CI systems start a shell with different options: look at the job's log, or set them in the script.

`export`, `local`, `readonly` and `declare` have a code of their own, 0: `export VERSION="$(./get-version)"`
hides the failure. Assign first, `VERSION=$(./get-version) || exit 2`, and export on the next line.

## "No" and "could not tell"

`grep`, `cmp`, `diff` and `pgrep` answer 0 for yes, 1 for no and 2 or more for an error. `!` makes one
"true" of the last two, so a log that is not there has no errors in it:

```sh
# BAD: negated-grep
if ! grep -q ERROR app.log; then
    echo "met"
else
    echo "violated: errors in the log"; exit 1
fi
```

```sh
# GOOD: negated-grep
grep -q ERROR app.log
case $? in
    0) echo "violated: errors in the log"; exit 1 ;;
    1) echo "met" ;;
    *) echo "no verdict: app.log was not read"; exit 2 ;;
esac
```

An empty log passes this too. If the program always writes a last line, look for that line as well: it
shows that the log is the whole one.

## Several files

`grep -q` ends with 0 as soon as one file matches, even if it could not read another. Here `node2.log`
is missing:

```sh
# BAD: grep-several
if grep -qs READY node1.log node2.log; then echo "met"; else echo "violated"; exit 1; fi
```

```sh
# GOOD: grep-several
for log in node1.log node2.log; do
    grep -q READY "$log"
    case $? in
        0) ;;
        1) echo "violated: $log has no READY"; exit 1 ;;
        *) echo "no verdict: $log was not read"; exit 2 ;;
    esac
done
echo "met"
```

## `||` and `&&` in one line

They have equal precedence and group from the left: `a || b && c` is `(a || b) && c`. Meant here: fail
if the program failed, or, only in CI, if a case was skipped. The program ended with 9:

```sh
# BAD: grouping
./app
code=$?
skipped=1; ci=no
[ "$code" -ne 0 ] || [ "$skipped" -gt 0 ] && [ "$ci" = yes ] && { echo "violated"; exit 1; }
echo "met"
```

```sh
# GOOD: grouping
./app
code=$?
skipped=1; ci=no
if [ "$code" -ne 0 ]; then echo "violated: app ended with $code"; exit 1; fi
if [ "$ci" = yes ] && [ "$skipped" -gt 0 ]; then echo "violated: skipped cases"; exit 1; fi
echo "met"
```

## `set -e` and traps

It does not act in a condition, before `||` and `&&`, or after `!`. That includes everything in a function
called there, and a subshell with a `set -e` of its own:

```sh
# BAD: set-e-function
set -e
check_schema() {
    ./compare-schema
    echo "schema compared"
}
if check_schema; then echo "met"; else echo "violated"; exit 1; fi
```

```sh
# GOOD: set-e-function
check_schema() {
    ./compare-schema || return
    echo "schema compared"
}
if check_schema; then echo "met"; else echo "violated"; exit 1; fi
```

`return` without a number passes on the code before it. `set -e` stops a script; it gives no verdict.

`trap 'rm -f "$tmp"; exit 0' EXIT` turns every verdict into 0. Without an `exit` in the trap the script
keeps its code, also when a command in the trap fails, but not under `set -e`: there it becomes 1.

## Background jobs

`wait` without arguments ends with 0. `wait "$a" "$b"` gives the code of the last one only.

```sh
# BAD: wait-status
./check-a & ./check-b &
wait || { echo "violated"; exit 1; }
echo "met"
```

```sh
# GOOD: wait-status
./check-a & a=$!
./check-b & b=$!
wait "$a"; code_a=$?
wait "$b"; code_b=$?
echo "check-a ended with $code_a, check-b with $code_b"
if [ "$code_a" -ne 0 ] || [ "$code_b" -ne 0 ]; then echo "violated"; exit 1; fi
echo "met"
```

## Reading a list

`read` returns non-zero alike at the end, for a last line without a newline and for a read error. Here the
last line is the case that fails:

```sh
# BAD: last-line
bad=0
while read -r name; do
    ./validate "$name" || bad=1
done < cases.list
if [ "$bad" -eq 0 ]; then echo "met"; else echo "violated"; exit 1; fi
```

```sh
# GOOD: last-line
list=$(cat cases.list) || { echo "no verdict: cases.list was not read"; exit 2; }
[ -n "$list" ] || { echo "no verdict: cases.list is empty"; exit 2; }
bad=0
while IFS= read -r name; do
    ./validate "$name" < /dev/null || bad=1
done <<EOF || { echo "no verdict: the loop did not run"; exit 2; }
$list
EOF
if [ "$bad" -eq 0 ]; then echo "met"; else echo "violated"; exit 1; fi
```

- `cat` says whether the list was read (`[ -s ]` is true for a directory too), `<<EOF` adds the last newline.
- `< /dev/null` keeps a program in the loop from reading the rest of the list.
- In `... | while read`, the loop is a subshell in Bash and dash: a counter set in it is 0 afterwards.

## At an operator's terminal

Pasted into a terminal, `set -e` closes it at the next failure, `exit` at once, and `set -C` stays on. Put
the block in `( )`:

```sh
# BAD: options-leak
set -C                              # do not overwrite an existing record
./validator data > record.txt
echo "validator ended with $?"
# the operator goes on in the same shell
echo "note" > notes.txt || { echo "the shell has changed"; exit 1; }
echo "the shell is as before"
```

```sh
# GOOD: options-leak
(
    set -C                          # do not overwrite an existing record
    ./validator data > record.txt
    echo "validator ended with $?"
)
# the operator goes on in the same shell
echo "note" > notes.txt || { echo "the shell has changed"; exit 1; }
echo "the shell is as before"
```

- When `set -C` refuses a redirection, the program does not start: the code is not the program's.
- A function with its body in `( )` instead of `{ }` keeps its options to itself too.
- The step has to print the code it wants recorded; the operator cannot see it otherwise.

`script` of util-linux ends with 0 whatever the command did: `script -q -c './validator data' run.log`.
With `-e` it ends with the command's code: `script -q -e -c './validator data' run.log`. The last
line of the log also has it: `COMMAND_EXIT_CODE="7"`. Other implementations take other options.

## Codes to know

| Code | Meaning |
| --- | --- |
| 124 | GNU `timeout` stopped the command; 125: `timeout` itself failed |
| 126 | found, but cannot be executed (Bash of Git for Windows ran an empty file without the execute permission and gave 0) |
| 127 | not found |
| 128 + n | ended by signal n: 137 is KILL, 139 SEGV, 143 TERM; `timeout -k` gives 137 when it had to use KILL |
| 1, 2 | often "no" and "error"; an uncaught Python exception is 1, a wrong option often 2 |

A program may use any of them for itself: its own documentation decides.
