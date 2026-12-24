# Testing a Check

How to find out whether a procedure can be believed, before somebody relies on it. The examples were run
in Bash 5.2 and dash 0.5.12 on Ubuntu 24.04.

## Contents

- Show that it can fail
- Expected refusals
- Commands from the document itself
- Expected observations
- Stand-ins
- Kinds of evidence
- Faults, safely
- Questions for a review

## Show that it can fail

A check that passes on a good subject may pass on everything. Give it a subject with one fault and see
the verdict change:

```sh
# BAD: teeth
if ./check good.txt; then
    echo "met: the check works"
fi
```

```sh
# GOOD: teeth
./check good.txt
code=$?
if [ "$code" -ne 0 ]; then echo "violated: a good file gives $code, not 0"; exit 1; fi
sed 's/total=3/total=4/' good.txt > broken.txt || exit 2
if cmp -s good.txt broken.txt; then echo "no verdict: nothing was broken"; exit 2; fi
./check broken.txt
code=$?
if [ "$code" -ne 1 ]; then echo "violated: a wrong total gives $code, not 1"; exit 1; fi
echo "met: the check works"
```

- Make sure that the fault was made: a `sed` that matched nothing leaves the good file, and the check is
  right to pass it.
- One fault at a time, one for each thing the check guards. Two at once hide each other.
- The other way round as well: change the check so that it is wrong, and see your test of it fail.
- Look for the reason and not only for a non-zero code: the check may have stopped for another cause.

## Expected refusals

"It must refuse a broken file" is met by a program that does not start, if any code but 0 will do. Here
`./import` is not installed:

```sh
# BAD: refusal
if ! ./import broken.csv 2> import.err; then
    echo "met"
else
    echo "violated: it was accepted"; exit 1
fi
```

```sh
# GOOD: refusal
timeout 10 ./import broken.csv 2> import.err
code=$?
case $code in
    0) echo "violated: the broken file was accepted"; exit 1 ;;
    65) ;;
    *) echo "no verdict: import ended with $code"; exit 2 ;;
esac
grep -qxF "line 3: no date" import.err
case $? in
    0) ;;
    1) echo "violated: refused for another reason"; exit 1 ;;
    *) echo "no verdict: the message was not read"; exit 2 ;;
esac
timeout 10 ./import good.csv
code=$?
case $code in
    0) echo "met" ;;
    65) echo "violated: the good file was refused"; exit 1 ;;
    *) echo "no verdict: import ended with $code on the good file"; exit 2 ;;
esac
```

- The code (65 here) and the message come from the program's documentation. If it documents only "not 0",
  exclude at least 124 to 127 and 128 and more, and check the reason.
- Look for the whole reason. `line 3: ` alone would also accept "line 3: too long".
- `good.csv` is `broken.csv` with only the date put right. Without it, a program that refuses everything
  with this very message passes.
- Check also what a refusal must leave as it was: no output file, no changed record.

## Commands from the document itself

A run-book is tested by running its own blocks. A copy in a test script stays right when the document
goes wrong. Here somebody changed the block in `runbook.md` after the copy was made:

```sh
# BAD: runbook-blocks
if sh copy-of-step.sh; then echo "met"; else echo "violated"; exit 1; fi
```

```sh
# GOOD: runbook-blocks
# Accepts only one block, from ```sh to ```, with one command of the form: test 1 = 2
awk '!n && $0 == "```sh"   { n = on = 1; next }
     on && $0 == "```"     { on = 0; next }
     /^[ \t]*(```|~~~)/    { other = 1 }
     on && !/^[ \t]*(#|$)/ { print; commands++; if (!/^test [0-9]+ = [0-9]+$/) other = 1 }
     END                   { exit !(commands == 1 && !on && !other) }' runbook.md > step.sh ||
    { echo "no verdict: runbook.md is not in the form this check can run"; exit 2; }
if sh step.sh; then echo "met"; else echo "violated"; exit 1; fi
```

- A block with several commands ends with the code of the last one: `test 1 = 2`, then `test 1 = 1`, gives 0.
  So the example takes a single command of one form and refuses the rest instead of guessing; a real check
  states its own form. For more steps write a block for each, run them one by one and stop at the first
  failure. `set -e` alone does not do it ([shell.md](shell.md)), and the operator's terminal does not have it.
- Check how many blocks were found, or better their names, that there is a command in them (an empty script
  ends with 0), and that no block was passed over because of another mark, such as `bash`.
- Run a block in the shell and with the variables the operator will have, and nothing more: a variable
  left by the test hides a step the document forgot.
- What a person has to put in (`<release>`) is replaced openly, and the report says with what.
- A block changed after its run has not run. Run it again, or say which version ran.

## Expected observations

For every "you should see ..." ask which command of the document prints it. If none does, the operator
confirms it from memory. Add the command, or the log and the line to look for. The same for "check that
the service is healthy" without saying where, and for an exit code the step never prints.

## Stand-ins

A stand-in replaces a part so that a fault can be provoked: a tool that fails on demand, a server with a
canned answer.

- It shows how the procedure reacts. It does not show that the real part works, or that it accepts these
  options: a stand-in usually accepts anything.
- Let it record how it was called, and check the record: the right step, the right arguments, once.
- Let it refuse what it does not know, with a code of its own, so that a wrong call is not taken for a
  success.
- After a stand-in, at least one run from start to end uses the real tools and passes. Until then the
  result is "the procedure stops when the upload fails, shown with a stand-in", not "upload verified".

## Kinds of evidence

Name the kind beside each result; none replaces the one above it.

| Kind | Shows | Does not show |
| --- | --- | --- |
| a run of the real thing | what happened, on this version and machine | other versions, faults that did not occur |
| a fault provoked in such a run | that this fault is noticed | other faults |
| a stand-in for a part | how the rest reacts | that the real part behaves like that |
| reading the code | that it seems right | that it runs |

What did not run is listed too, with the reason. "Not possible here" is a reason and not a pass.

## Faults, safely

- Use made-up data in a new temporary directory, and processes the test itself started.
- For a full disk, a dead network or a missing permission take a small imitation (a small file system, a
  closed local port, a directory of the test's own), not the machine's own.
- A fault that depends on timing needs a condition that forces it. A test that sometimes passes by chance
  says nothing on either day.
- Do not try "what if this variable is empty" with a real `rm`; print the command instead.

## Questions for a review

1. What does it say when there is nothing to check, when an input is missing, when a tool is not
   installed? Try these three first: they are quick, and most false passes are here.
2. Whose exit code decides, and what else could have given the same code?
3. Could the file it judges be from an earlier run? Could the state be?
4. After the first failure, which steps still run, and which cause is reported?
5. Which names were planned, and where does it compare them with those that ran?
6. Is an empty result right here? What does the contract say?
7. For a negative test: is the reason checked, and is a good input accepted?
8. What does the clean-up delete that this run did not create? What does it do when a search fails?
9. Which command shows each expected observation?
10. Was it seen to fail? With which fault?
11. Which results come from stand-ins or from reading, and does the report say so?

A finding needs a question answered wrongly for an input that can occur. If the project's rules cover
the case in another way, it is not a finding.
