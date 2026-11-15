#!/bin/bash
# Real-app harness exe for the tier runner: builds the app at a commit with a PRIVATE Tauri identifier and debug port, so the
# single-instance mutex differs from the owner's app and from other agents' harnesses. Never touches the owner's app.
#   tools/test/harness.sh [commit]     default HEAD. Output: $BS_HARNESS_DIR/cg-app.exe, cg-app.exe.commit, examples/
# Env: BS_HARNESS_DIR (default D:/BetterSPICE-temp/agents/wp5/harness), BS_HARNESS_ID (identifier), BS_HARNESS_PORT (debug port).
# real-exe.py must be given the same values: --identifier $BS_HARNESS_ID --port $BS_HARNESS_PORT (run_tier.py does that).
REPO=$(cd "$(dirname "$0")/../.." && pwd)
H=${BS_HARNESS_DIR:-D:/BetterSPICE-temp/agents/wp5/harness}
A=$H-build
WT=$H-wt
ID=${BS_HARNESS_ID:-app.betterspice.wp5harness}
PORT=${BS_HARNESS_PORT:-9345}
COMMIT=${1:-HEAD}
step() { echo "=== $(date +%H:%M:%S) $1"; }
mkdir -p "$H" "$A" "$A/tmp" || exit 1
export TMP=$A/tmp TEMP=$A/tmp TMPDIR=$A/tmp BSPICE_PORT=1 PYTHONIOENCODING=utf-8
cd "$REPO" || exit 1
SHA=$(git rev-parse "$COMMIT") || exit 1
T0=$(date +%s)
step "worktree at $SHA"
[ -e "$WT/ui/node_modules" ] && cmd //c rmdir "$(cygpath -w "$WT/ui/node_modules")" > /dev/null 2>&1
git worktree remove --force "$WT" 2>/dev/null
git worktree add --detach "$WT" "$SHA" > /dev/null 2>&1 || { echo "worktree failed"; exit 1; }
python -I D:/BetterSPICE-temp/orch/index_filter.py "$WT/examples" "$WT/ui/public/examples"
step "catalog and node_modules (junction, removed again before the worktree is deleted)"
rm -rf "$WT/ui/public/catalog"
robocopy "ui/public/catalog" "$WT/ui/public/catalog" //MIR //NFL //NDL //NJH //NJS //R:3 //W:2 > /dev/null; echo "catalog exit $?"
cmd //c mklink //J "$(cygpath -w "$WT/ui/node_modules")" "$(cygpath -w "$REPO/ui/node_modules")" > /dev/null
cd "$WT" || exit 1
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$A/target}
step "wasm"
timeout 2400 bash scripts/build-wasm.sh > "$A/wasm.log" 2>&1; R=$?; grep -E "^error|Built |failed" "$A/wasm.log" | cut -c1-160; [ $R -eq 0 ] || { echo "wasm build FAILED ($R), see $A/wasm.log"; exit 1; }
step "ui"
(cd ui && timeout 900 npm run build > "$A/ui.log" 2>&1); R=$?; tail -2 "$A/ui.log" | cut -c1-160; [ $R -eq 0 ] || { echo "ui build FAILED ($R), see $A/ui.log"; exit 1; }
step "app (identifier $ID, debug port $PORT)"
CFG="{\"identifier\": \"$ID\", \"app\": {\"windows\": [{\"label\": \"main\", \"create\": false, \"title\": \"BetterSPICE\", \"width\": 1600, \"height\": 1000, \"minWidth\": 1024, \"minHeight\": 800, \"center\": true, \"resizable\": true, \"backgroundColor\": \"#0D0D0D\", \"theme\": \"Dark\", \"dragDropEnabled\": false, \"additionalBrowserArgs\": \"--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --force_high_performance_gpu --remote-debugging-port=$PORT\", \"devtools\": true}]}}"
TAURI_CONFIG="$CFG" timeout 3300 cargo build -p betterspice --release --features betterspice/custom-protocol,betterspice/test-dialogs,tauri/devtools -j 3 > "$A/app.log" 2>&1; R=$?; grep -E "^error|Finished" "$A/app.log" | cut -c1-160; [ $R -eq 0 ] || { echo "app build FAILED ($R), see $A/app.log"; exit 1; }
N=$CARGO_TARGET_DIR/release/betterspice.exe
SZ=$(stat -c %s "$N"); [ "$SZ" -gt 40000000 ] || { echo "exe too small: no UI"; exit 1; }
[ "$(stat -c %Y "$N")" -ge "$T0" ] || { echo "exe is OLD (not rebuilt by this run): refusing to copy it"; exit 1; }
cp "$N" "$H/cg-app.exe" && echo "$SHA" > "$H/cg-app.exe.commit"
rm -rf "$H/examples"; cp -r "$WT/examples" "$H/examples"
cmd //c rmdir "$(cygpath -w "$WT/ui/node_modules")" > /dev/null 2>&1
cd "$REPO" && git worktree remove --force "$WT"
step "done: $H/cg-app.exe at $SHA"
