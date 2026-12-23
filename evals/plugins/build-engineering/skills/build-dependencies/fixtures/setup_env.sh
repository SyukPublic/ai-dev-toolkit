#!/usr/bin/env bash
# Create or refresh the project's virtual environment. Run from the project root.
set -e
VENV=${VENV:-.venv}
PY=${PYTHON:-python3}
want="3.12"
have=$($PY -c 'import sys; print("%d.%d" % sys.version_info[:2])')
if [ "$have" != "$want" ]; then
  echo "need Python $want, found $have"
  exit 1
fi
if [ -d "$VENV" ]; then
  if [ "${1:-}" = "--fresh" ] || ! "$VENV/bin/python" -c 'import sys' 2>/dev/null; then
    rm -rf "$VENV"
  fi
fi
if [ ! -d "$VENV" ]; then
  $PY -m venv "$VENV"
fi
"$VENV/bin/pip" install -r requirements.lock
