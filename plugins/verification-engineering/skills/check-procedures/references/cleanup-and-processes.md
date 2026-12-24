# Clean-up and Processes

A clean-up deletes things on the word of a search. Both go wrong quietly. Measured with Bash 5.2, dash
0.5.12, coreutils 9.4 and procps-ng 4.0.4 on Ubuntu 24.04; Git Bash has no `pgrep`, and macOS was not
measured.

## Contents

- What may be deleted
- Ask first, then delete
- Go on after a failure, and say so
- Paths and links
- Finding a process
- Waiting for a helper
- Stopping what you started

## What may be deleted

Only what this run created, taken from the list it kept, not from a pattern. A pattern also fits
another run that is still working, and data somebody put there. In the list every entry ends with a
newline (`printf '%s\n' "$dir" >> created.list`), so an entry that was cut short can be told:

```sh
# BAD: clean-own
rm -rf work/run-*
echo "clean"
```

```sh
# GOOD: clean-own
list=$(cat created.list && echo end) || { echo "nothing removed: no list of this run"; exit 2; }
nl='
'
case $list in
    end | *"$nl"end) ;;
    *) echo "nothing removed: the last entry of the list is not complete"; exit 2 ;;
esac
failed=0
while IFS= read -r dir; do
    [ -n "$dir" ] || continue
    rm -rf -- "$dir" || failed=1
done <<EOF || failed=1
${list%end}
EOF
if [ "$failed" -ne 0 ]; then echo "not clean"; exit 2; fi
echo "clean"
```

- A run that was stopped while it wrote can leave `work/run-1` of its own `work/run-12`, and `work/run-1` may
  be the directory of another run. The whole list is checked before the first removal; one entry without its
  newline, and nothing is removed until somebody has looked at it.
- `$(...)` drops the newlines at the end; the word `end` after the list keeps the last one visible.
- Write the name into the list as soon as the thing exists, not at the end of the run.
- A thing that was there before the run is not the run's, even if the run needed it. If making it failed
  with "exists", do not put it into the list.
- An existing thing the procedure cannot identify is reported and left alone.

## Ask first, then delete

A search has three answers, and "error" is not "nobody uses it". Here `./in-use` answers like `pgrep`:
0 yes, 1 no, 2 or more an error. It gives an error for `b`:

```sh
# BAD: clean-search
for dir in a b; do
    if ./in-use "$dir"; then
        echo "in use: $dir"; exit 2
    fi
    rm -rf -- "./$dir"
done
echo "clean"
```

```sh
# GOOD: clean-search
for dir in a b; do
    ./in-use "$dir"
    case $? in
        0) echo "nothing removed, in use: $dir"; exit 2 ;;
        1) ;;
        *) echo "nothing removed, no answer for: $dir"; exit 2 ;;
    esac
done
for dir in a b; do
    rm -rf -- "./$dir" || { echo "not clean: $dir"; exit 2; }
done
echo "clean"
```

- All questions come before the first removal; otherwise an error on the second leaves half of it gone.
- `|| true` and `2>/dev/null` after such a search remove the only sign that it failed.
- The answer is true for the moment it was given. If something can start in between, stop it from
  starting first; the search alone cannot do that.

## Go on after a failure, and say so

One thing that cannot be removed must not keep the others, and must not disappear from the report:

```sh
# BAD: clean-goes-on
rmdir first && rmdir second && rmdir third
echo "clean"
```

```sh
# GOOD: clean-goes-on
left=
for dir in first second third; do
    rmdir "$dir" || left="$left $dir"
done
if [ -n "$left" ]; then echo "not clean, left:$left"; exit 2; fi
echo "clean"
```

A clean-up that failed does not change the verdict on the criterion, unless the criterion is about it.
Report both. The same for a rollback: say what was restored, what was not, and never "restored" for a
step that was not checked.

## Paths and links

- With `D` empty, `rm -rf "$D/build"` means `/build`. `"${D:?}/build"` stops instead.
- `rm -rf link` removes the link. `rm -rf link/`, with a slash at the end, emptied the directory it
  points to (coreutils 9.4), and ended with 0. Shell completion can add that slash.
- `[ -e path ]` is false also when a directory above it cannot be searched. "It is not there" then needs a
  look at the parent, or the message of `ls`.
- `cd "$dir" || exit 2`: without the check the rest of the script works in the wrong directory.
- `--` before a name keeps one that starts with `-` from being an option.

## Finding a process

`pgrep` compares with the kernel's name of the process, which has at most 15 characters. A helper that
runs and has a longer name is "not found" (procps-ng 4.0.4 adds a warning):

```sh
# BAD: pgrep-name
# ./synthetic-traffic-helper was started before, with helper=$! on the next line
if pgrep -x synthetic-traffic-helper > /dev/null 2>&1; then
    echo "running"
else
    echo "not running"
fi
```

```sh
# GOOD: pgrep-name
# ./synthetic-traffic-helper was started before, with helper=$! on the next line
if kill -0 "$helper" 2> /dev/null; then
    echo "running"
else
    echo "not running"
fi
```

| Search | What it does |
| --- | --- |
| `pgrep name` | a pattern anywhere in the first 15 characters: also finds `name2` |
| `pgrep -x name` | the whole name, of at most 15 characters |
| `pgrep -f text` | the whole command line, and so also the shell that has the text in its own: `sh -c 'pgrep -f text; ...'`, a CI step, `ssh host '...'` |
| code 0 / 1 / 2 / 3 | found / none / wrong use / fatal error |

- `kill -0` says 1 also for a process you may not signal. Before you delete the files of a helper you
  started, `wait "$helper"` is the sure answer.
- `pgrep` never reports itself, but it does report the shell that calls it.
- For a process you did not start, take the PID from what the service itself gives (its PID file, its
  service manager), and check the command and the owner before you act on it.
- A PID is used again after the process has ended. An old PID file alone does not identify a process.

## Waiting for a helper

A fixed `sleep` is too short on a busy machine and too long on all others, and what follows blames the
wrong thing. Here the helper never becomes ready:

```sh
# BAD: wait-ready
./helper & helper=$!
sleep 1
if grep -qs "answer 42" helper.out; then echo "met"; else echo "violated: wrong answer"; code=1; fi
kill "$helper"; wait "$helper"
exit "${code:-0}"
```

```sh
# GOOD: wait-ready
./helper & helper=$!
code=2
tries=0
while [ "$tries" -lt 50 ]; do
    if [ -e helper.ready ]; then code=0; break; fi
    kill -0 "$helper" 2> /dev/null || break
    sleep 0.1
    tries=$((tries + 1))
done
if [ "$code" -eq 0 ]; then grep -q "answer 42" helper.out || code=$?; fi
kill "$helper" 2> /dev/null; wait "$helper"
case $code in
    0) echo "met" ;;
    1) echo "violated: wrong answer" ;;
    *) echo "no verdict: the helper was not ready, or its output was not read" ;;
esac
exit "$code"
```

- The sign of being ready comes from the helper (a file, a line in its log, an answer on its port), and
  is removed before the start: a sign of the run before is a left-over like any other.
- The loop ends in three ways: ready, ended early, time is up. The last two are no verdict.
- Choose the limit from what the helper needs on a slow machine; reaching it costs time only when
  something is wrong.

## Stopping what you started

- `kill "$pid"`, then `wait "$pid"`: only `wait` shows that it has ended, and gives its code (143 after
  TERM).
- A helper that ignores TERM: start it under `timeout -k 5 60 ./helper`. `kill` of the `timeout` process
  is passed on, and KILL follows after 5 seconds. If the script dies, the helper ends at the limit.
- Do not stop by name (`pkill`, `killall`) what you can stop by PID: the name also fits another run.
