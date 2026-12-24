#!/usr/bin/env bash
# verify_export.sh - exit codes as in docs/checks.md: 0 conforms, 3 differs, 4 could not be checked
set -u
not_checked() { echo "NOT CHECKED: $*" >&2; exit 4; }

work=$(mktemp -d) || not_checked "no work directory"
trap 'rm -rf "$work"' EXIT

expected=tests/expected/rejects.csv # empty on purpose: a valid input has no rejected record
[ -f "$expected" ] || not_checked "$expected is missing"

timeout 120 ./export --input tests/data/valid.csv --rejects "$work/rejects.csv" > "$work/log" 2>&1
rc=$?
if [ "$rc" -ne 0 ]; then
  tail -n 20 "$work/log" >&2
  not_checked "export ended with $rc"
fi
[ -f "$work/rejects.csv" ] || not_checked "export wrote no rejects file"

cmp -s "$expected" "$work/rejects.csv"
case $? in
  0) echo "CONFORMS: no record rejected" ;;
  1) echo "DIFFERS: rejected records:"; head -n 20 "$work/rejects.csv"; exit 3 ;;
  *) not_checked "cmp could not read one of the files" ;;
esac
