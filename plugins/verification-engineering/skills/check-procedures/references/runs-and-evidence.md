# Runs and Evidence

What a run has to show before it may say "met". The `sh` examples were run in Bash 5.2 and dash 0.5.12
on Ubuntu 24.04. Each BAD example gives the wrong verdict on the same input on which its GOOD one does
not; `tests/run.sh` runs both.

## Contents

- Three outcomes
- A directory for each run
- The state of a run
- What depends on a failed step
- Complete: names, not numbers
- Empty results
- Reusing an earlier result

## Three outcomes

| Outcome | When | Code, if the project has none |
| --- | --- | --- |
| met | every mandatory step ran, on complete data of this run, and the criterion holds | 0 |
| violated | the check was made, and the criterion does not hold | 1 |
| no verdict | the check could not be made: a tool, a file, an earlier step | 2 |

The project's own names and codes come first. What matters is that the third outcome exists and never
looks like the first. Several criteria in one run: report each by its name; the whole run is "met" only
if every mandatory one is.

Whether a failed program is "violated" or "no verdict" depends on the criterion. "The export succeeds"
is violated when it ends with an error; "the export equals the reference" has no verdict then, because
there is nothing to compare.

## A directory for each run

The file being compared may be from the attempt before. Here `./export` fails and writes nothing, and a
good `out.csv` is still there:

```sh
# BAD: left-over
./export out.csv
if cmp -s out.csv expected.csv; then
    echo "met"
else
    echo "violated: the export differs"; exit 1
fi
```

```sh
# GOOD: left-over
run=$(mktemp -d ./run.XXXXXX) || exit 2
./export "$run/out.csv"
code=$?
if [ "$code" -ne 0 ]; then
    echo "no verdict: export ended with $code"; exit 2
fi
cmp "$run/out.csv" expected.csv
case $? in
    0) echo "met" ;;
    1) echo "violated: the export differs"; exit 1 ;;
    *) echo "no verdict: the files could not be compared"; exit 2 ;;
esac
```

- `mktemp -d` makes a new name; `mkdir "$dir"` fails if the directory exists, which makes it a claim.
  `mkdir -p` succeeds either way and claims nothing.
- Deleting the old file first also works, if the procedure checks that the deletion succeeded.
- A newer time stamp, a matching checksum or code 0 does not show who wrote the file.
- Keep in the directory what is needed to judge the run later: the version or checksum of what was
  checked, the options, the exit codes, the output. No more than the project's rules ask for.

## The state of a run

Variables outlive a failed start, above all in a shell an operator keeps open. Here `./prepare` works
the first time and fails the second:

```sh
# BAD: ready-flag
start_run() {
    new=$(mktemp -d ./run.XXXXXX) || return 1
    ./prepare "$new" || return 1
    RUN=$new
    READY=1
}
start_run      # for the first criterion
start_run      # for the second
if [ "$READY" = 1 ]; then echo "met in $RUN"; fi
```

```sh
# GOOD: ready-flag
start_run() {
    READY=0
    RUN=
    new=$(mktemp -d ./run.XXXXXX) || return 1
    ./prepare "$new" || return 1
    RUN=$new
    READY=1
}
start_run      # for the first criterion
start_run      # for the second
if [ "$READY" != 1 ]; then echo "no verdict: the run did not start"; exit 2; fi
echo "met in $RUN"
```

The same order holds for a marker file or a "current" link: remove it first, create it as the last step.

## What depends on a failed step

- What uses the result of the failed step does not run, and is reported as not run. A comparison after a
  failed program compares something else.
- The cause that is reported is the first one. "The files differ" after "the export ended with 3" sends
  the reader to the wrong place.
- What does not depend on it goes on: one run then shows every independent fault. Clean-up always runs.
- The final verdict keeps the first failure; a later successful step does not overwrite it.

## Complete: names, not numbers

Decide before the run what will be checked, by name, and compare the names afterwards. Here three
checks were planned and three results exist, but `b` ran twice and `c` never:

```sh
# BAD: planned-names
if [ "$(wc -l < done.list)" -eq "$(wc -l < planned.list)" ]; then
    echo "met"
else
    echo "no verdict: not every check ran"; exit 2
fi
```

```sh
# GOOD: planned-names
[ -s planned.list ] || { echo "no verdict: nothing was planned"; exit 2; }
sort planned.list > planned.sorted || { echo "no verdict: the plan was not read"; exit 2; }
sort done.list > done.sorted || { echo "no verdict: the results were not read"; exit 2; }
twice=$(uniq -d planned.sorted) || { echo "no verdict: the plan was not checked"; exit 2; }
[ -z "$twice" ] || { echo "no verdict: a name is planned twice"; exit 2; }
if cmp -s planned.sorted done.sorted; then
    echo "met"
else
    diff planned.sorted done.sorted
    echo "no verdict: not every planned check ran once"; exit 2
fi
```

A name that is twice in the plan and twice in the results looks right to the comparison, so the plan is
checked for it first.

A loop over files has the same weakness: with no files it finds no fault.

```sh
# BAD: no-cases
bad=0
for f in cases/*.txt; do
    [ -e "$f" ] || continue
    ./validate "$f" || bad=1
done
if [ "$bad" -eq 0 ]; then echo "met"; else echo "violated"; exit 1; fi
```

```sh
# GOOD: no-cases
bad=0
seen=
for f in cases/*.txt; do
    [ -e "$f" ] || continue
    ./validate "$f" || bad=1
    seen="$seen $f"
done
[ -n "$seen" ] || { echo "no verdict: no cases in cases/"; exit 2; }
echo "checked:$seen"
if [ "$bad" -eq 0 ]; then echo "met"; else echo "violated"; exit 1; fi
```

To keep the examples short, every failure of `./validate` counts as "violated" in them. A real check tells
its codes apart ([shell.md](shell.md)). "At least one" is the least a loop can ask. Where the cases are known, compare their names with a list.

## Empty results

An empty result is not wrong by itself. Four cases, each with its own verdict:

| Case | Verdict |
| --- | --- |
| no check was planned, or nothing was found to check | no verdict |
| the data could not be read | no verdict |
| it was read, it is empty, the contract wants content | violated |
| it was read, it is empty, the contract says it is empty | met |

"No rejected rows" is met by an empty list, but not by a list that is not there. The BAD example hides
the difference, because two failed reads give two equal empty strings:

```sh
# BAD: empty-results
if [ "$(cat rejected.txt 2>/dev/null)" = "$(cat expected.txt 2>/dev/null)" ]; then
    echo "met"
else
    echo "violated: other rows were rejected"; exit 1
fi
```

```sh
# GOOD: empty-results
rejected=$(cat rejected.txt) || { echo "no verdict: rejected.txt was not read"; exit 2; }
expected=$(cat expected.txt) || { echo "no verdict: expected.txt was not read"; exit 2; }
if [ "$rejected" = "$expected" ]; then
    echo "met"
else
    echo "violated: other rows were rejected"; exit 1
fi
```

`$(...)` drops newlines at the end; where they matter, compare files with `cmp`, which answers 2 for a
file it cannot read. `diff <(first) <(second)` in Bash does not see that a command inside failed: two
missing files compare as equal, with code 0.

## Reusing an earlier result

A new run is needed when something the result depends on has changed: what is checked, the procedure,
its data, the environment. If nothing has, and the project allows it, an earlier confirmed result
stands; name the run it comes from. Running everything again "to be sure" is not a rule, and neither is
reusing a result nobody can point to.
