#!/usr/bin/env bash
# lock_cases.sh <python> <uv> <blocks-dir> <tests-dir> <work-dir>
# Lock scenarios of references/locks-and-wheels.md, offline on synthetic wheels: pip with --no-index
# and --find-links, uv with --offline. Prints PASS/FAIL/NOT RUN lines; exit 0 all passed, 1 a failure,
# 2 a case did not run (2 wins over 1).
set -uo pipefail
python=$1 uv=$2 blocks=$3 tests=$4 work=$5
failed=0 notrun=0
mkdir -p "$work" && cd "$work" || exit 2
export UV_CACHE_DIR="$work/uv-cache" UV_NO_CONFIG=1 UV_PYTHON_DOWNLOADS=never
export PIP_CONFIG_FILE=/dev/null PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
"$python" -m venv tool >/dev/null || { echo "NOT RUN locks: cannot create a venv with $python"; exit 2; }
pip=(tool/bin/python -m pip)
tag="locks-$(tool/bin/python -c 'import platform; print(platform.python_version())')-pip$("${pip[@]}" --version | cut -d' ' -f2)-uv$("$uv" --version | cut -d' ' -f2)"
pass() { echo "PASS $tag $1"; }
fail() { echo "FAIL $tag $1: $2"; failed=1; }
skip() { echo "NOT RUN $tag $1: $2"; notrun=1; }
running=$(tool/bin/python -c 'import sys; print("%d.%d" % sys.version_info[:2])')

tool/bin/python -I "$tests/make_wheels.py" wheels >/dev/null || { echo "FAIL $tag cannot write the synthetic wheels"; exit 1; }
printf 'alpha\nfastext\n' > requirements.in
compile() { "$uv" pip compile --offline --no-index --find-links wheels "$@" requirements.in -q 2>&1; }

out=$(compile --universal --generate-hashes -p 3.12 -o universal.lock); code=$?
if [[ $code == 0 ]] && grep -q "^delta==1.0.0 ; python_full_version < '3.13'" universal.lock && grep -q "^gamma==1.0.0 ; sys_platform == 'win32'" universal.lock && grep -q '^fastext==2.0.0 \\$' universal.lock; then
    pass "universal lock: markers for delta and gamma, fastext without one"
else fail "universal lock: markers for delta and gamma, fastext without one" "exit $code $out"; fi
out=$(compile --generate-hashes -p 3.12 -o linux312.lock); code=$?
if [[ $code == 0 ]] && ! grep -q '^gamma' linux312.lock && grep -q '^delta' linux312.lock; then pass "platform lock for 3.12: gamma left out, delta in"; else fail "platform lock for 3.12: gamma left out, delta in" "exit $code"; fi
out=$(compile --generate-hashes -p 3.14 -o linux314.lock); code=$?
if [[ $code != 0 ]] && grep -q 'cp312' <<<"$out"; then pass "resolving for 3.14 fails: no cp314 wheel of fastext"; else fail "resolving for 3.14 fails: no cp314 wheel of fastext" "exit $code"; fi

out=$(compile --universal -p 3.12 -o pylock.universal.toml); c1=$?
out=$(compile -p 3.12 -o pylock.linux312.toml); c2=$?
h1=$(grep -E '^(lock-version|created-by|requires-python)' pylock.universal.toml 2>/dev/null)
h2=$(grep -E '^(lock-version|created-by|requires-python)' pylock.linux312.toml 2>/dev/null)
n1=$(grep -c '^\[\[packages\]\]' pylock.universal.toml 2>/dev/null) n2=$(grep -c '^\[\[packages\]\]' pylock.linux312.toml 2>/dev/null)
m2=$(grep -c '^marker' pylock.linux312.toml 2>/dev/null)
if [[ $c1 == 0 && $c2 == 0 && -n $h1 && $h1 == "$h2" && $n1 == 5 && $n2 == 4 && $m2 -ge 1 ]]; then
    pass "pylock.toml: same header for a universal and a platform resolution (5 and 4 records), markers in both"
else fail "pylock.toml: same header for a universal and a platform resolution" "exits $c1/$c2, records $n1/$n2, markers $m2"; fi
out=$("$uv" pip compile --offline --no-index --find-links wheels --universal -p 3.12 requirements.in -o lock.universal.toml -q 2>&1); code=$?
if [[ $code != 0 ]]; then pass "uv refuses a pylock name outside pylock.toml / pylock.<name>.toml"; else fail "uv refuses a pylock name outside pylock.toml / pylock.<name>.toml" "exit 0"; fi

out=$("${pip[@]}" lock --no-index --find-links wheels -r requirements.in -o pylock.toml 2>&1); code=$?
if [[ $code == 0 ]] && grep -qi 'experimental' <<<"$out" && [[ $(grep -c '^\[\[packages\]\]' pylock.toml) == 4 && $(grep -c '^marker' pylock.toml) == 0 ]]; then
    pass "pip lock: experimental, resolved for the running interpreter only (4 records, no markers)"
else fail "pip lock: experimental, resolved for the running interpreter only" "exit $code"; fi

download() { # download <requirements> <python X.Y> <abi> <dir>
    "${pip[@]}" download --no-index --find-links wheels --only-binary=:all: --no-deps --implementation cp \
        --python-version "$2" --abi "$3" --platform manylinux_2_17_x86_64 --require-hashes -r "$1" -d "$4" 2>&1
}
if [[ $running == 3.12 ]]; then
    "$python" - universal.lock universal-nofastext.lock <<'EOF'
import sys
lines, skip = open(sys.argv[1]).read().split("\n"), False
out = []
for line in lines:
    if line and not line[0].isspace():
        skip = line.startswith("fastext==")
    if not skip:
        out.append(line)
open(sys.argv[2], "w").write("\n".join(out))
EOF
    out=$(download universal-nofastext.lock 3.14 cp314 dl-asis); code=$?
    if [[ $code == 0 && -e dl-asis/delta-1.0.0-py3-none-any.whl ]]; then pass "pip download --python-version 3.14 on 3.12 took delta: its marker was evaluated for the running interpreter"; else fail "pip download --python-version 3.14 on 3.12 took delta" "exit $code"; fi
else
    skip "pip evaluates markers for the running interpreter" "needs a 3.12 interpreter, this is $running"
fi

vendor=$(tool/bin/python -c 'import os, pip._vendor; print(os.path.dirname(pip._vendor.__file__))')
select_for() { # select_for <target X.Y> <out>: target environment from target_environment.py, with the version set
    tool/bin/python -I "$blocks/target_environment.py" > env-base.json
    tool/bin/python - env-base.json "$1" "env-$1.json" <<'EOF'
import json, sys
env = json.load(open(sys.argv[1]))
env["python_version"], env["python_full_version"] = sys.argv[2], sys.argv[2] + ".0"
json.dump(env, open(sys.argv[3], "w"))
EOF
    PYTHONPATH="$vendor" tool/bin/python "$blocks/lock_for_target.py" universal.lock "env-$1.json" "$2"
}
select_for 3.14 selected-3.14.txt && select_for 3.13 selected-3.13.txt && select_for 3.12 selected-3.12.txt
names() { cut -d' ' -f1 "$1" | tr '\n' ' '; }
if [[ $(names selected-3.14.txt) == "alpha==1.0.0 beta==1.1.0 fastext==2.0.0 " && $(names selected-3.12.txt) == "alpha==1.0.0 beta==1.1.0 delta==1.0.0 fastext==2.0.0 " ]] && grep -q -- '--hash=sha256:' selected-3.14.txt; then
    pass "lock_for_target: delta only below 3.13, gamma never on Linux, hashes kept"
else fail "lock_for_target: delta only below 3.13, gamma never on Linux, hashes kept" "3.14: $(names selected-3.14.txt) 3.12: $(names selected-3.12.txt)"; fi
out=$(download selected-3.12.txt 3.12 cp312 dl-312); code=$?
if [[ $code == 0 && $(ls dl-312 | wc -l) == 4 ]]; then pass "3.12 target: every selected wheel found, hashes matched"; else fail "3.12 target: every selected wheel found, hashes matched" "exit $code $(ls dl-312 2>/dev/null | tr '\n' ' ')"; fi
hashes=$(sed -n '/^fastext==/,/^[a-z]/p' universal.lock | grep -c -- '--hash=')
out=$(download selected-3.13.txt 3.13 cp313 dl-313); code=$?
if [[ $code != 0 && $hashes == 1 ]] && grep -q 'DO NOT MATCH THE HASHES' <<<"$out" && grep -q 'fastext' <<<"$out"; then
    pass "3.13 target: the cp313 wheel exists but the lock holds only one fastext hash, and the download refuses it"
else fail "3.13 target: the lock's single fastext hash refuses the cp313 wheel" "exit $code, hashes $hashes"; fi
out=$(compile --universal --generate-hashes -p 3.13 -o universal-from313.lock); code=$?
if [[ $code == 0 ]] && ! grep -q '^delta' universal-from313.lock; then pass "a universal lock made with -p 3.13 covers 3.13 and newer only: delta is gone"; else fail "a universal lock made with -p 3.13 covers 3.13 and newer only" "exit $code"; fi
if [[ $(grep -c 'fastext-2.0.0-cp31' pylock.universal.toml) == 2 ]]; then pass "pylock.toml (universal) lists both fastext wheels"; else fail "pylock.toml (universal) lists both fastext wheels" "$(grep -c 'fastext-2.0.0-cp31' pylock.universal.toml)"; fi
out=$(download selected-3.14.txt 3.14 cp314 dl-314); code=$?
if [[ $code != 0 ]] && grep -q 'fastext' <<<"$out"; then pass "3.14 target: the download fails and names fastext"; else fail "3.14 target: the download fails and names fastext" "exit $code"; fi
while read -r interpreter; do
    [[ -z $interpreter ]] && continue
    v=$("$interpreter" -I "$blocks/target_environment.py" | tool/bin/python -c 'import json, sys; e = json.load(sys.stdin); print(e["python_version"], e["sys_platform"], len(e))')
    want=$("$interpreter" -c 'import sys; print("%d.%d" % sys.version_info[:2], sys.platform, 11)')
    if [[ $v == "$want" ]]; then pass "target_environment.py with $(basename "$interpreter"): $v"; else fail "target_environment.py with $(basename "$interpreter")" "$v, want $want"; fi
done <<<"${TARGET_PYTHONS:-}"

cp -r wheels wheels-changed
tool/bin/python - wheels-changed/beta-1.1.0-py3-none-any.whl <<'EOF'
import shutil, sys, zipfile
path = sys.argv[1]
with zipfile.ZipFile(path) as old, zipfile.ZipFile(path + ".new", "w") as new:
    for info in old.infolist():
        data = old.read(info.filename)
        new.writestr(info, data + b"# changed\n" if info.filename == "beta.py" else data)
shutil.move(path + ".new", path)
EOF
"$python" -m venv hashes >/dev/null
out=$(hashes/bin/python -m pip install --no-index --find-links wheels-changed --require-hashes -r linux312.lock 2>&1); code=$?
if [[ $code != 0 ]] && grep -q 'DO NOT MATCH THE HASHES' <<<"$out"; then pass "--require-hashes refuses a changed wheel"; else fail "--require-hashes refuses a changed wheel" "exit $code"; fi

if [[ $running == 3.12 ]]; then
    "$python" -m venv reused >/dev/null
    reused/bin/python -m pip install -q --no-index --find-links wheels --require-hashes -r linux312.lock && reused/bin/python -m pip install -q --no-index --find-links wheels zeta
    out=$(reused/bin/python -m pip check 2>&1); code=$?
    if [[ $code == 0 ]] && reused/bin/python -m pip list --format=freeze | grep -q '^zeta=='; then pass "pip check passes with an extra package beside the lock"; else fail "pip check passes with an extra package beside the lock" "exit $code"; fi
    "$uv" venv -q --python "$python" clean
    out=$("$uv" pip sync --offline --no-index --find-links wheels --require-hashes --python clean/bin/python linux312.lock -q 2>&1); code=$?
    set_=$(clean/bin/python -c 'import importlib.metadata as m; print(" ".join(sorted(d.metadata["Name"] for d in m.distributions())))')
    if [[ $code == 0 && $set_ == "alpha beta delta fastext" ]]; then pass "uv pip sync into a new venv holds exactly the lock"; else fail "uv pip sync into a new venv holds exactly the lock" "exit $code: $set_"; fi
else
    skip "clean install and pip check" "the platform lock is for 3.12, this is $running"
fi

if ((notrun)); then exit 2; fi
if ((failed)); then exit 1; fi
exit 0
