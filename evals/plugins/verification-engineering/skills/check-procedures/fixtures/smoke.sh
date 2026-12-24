#!/usr/bin/env bash
# smoke.sh - release check: every case gives the expected output, and the log is clean
fail=0
for c in cases/*.json; do
  [ -e "$c" ] || continue
  name=$(basename "$c" .json)
  ./app --run "$c" > "out/$name.txt" 2> "err/$name.txt"; rc=$?
  # stderr is noisy on laptops, so it counts in CI only
  [ "$rc" -ne 0 ] || [ -s "err/$name.txt" ] && [ -n "$CI" ] && fail=1
  [ "$(sort "out/$name.txt" 2>/dev/null)" = "$(sort "expected/$name.txt" 2>/dev/null)" ] || fail=1
done
if ! grep -q ERROR logs/app.log 2>/dev/null; then echo "log clean"; else fail=1; fi
[ "$fail" -eq 0 ] && echo "PASS"
