#!/bin/bash
# Build the real-app harness exe at a commit, with a private Tauri identifier, a fixed debug port and the native-dialog test
# hook (cargo feature test-dialogs). Never the owner's app: the identifier differs, so the single-instance mutex does too.
#   bash tools/qa/harness-build.sh <commit> [workdir=D:/BetterSPICE-temp/agents/wp3] [identifier=app.betterspice.ui3lane00] [port=9360]
# Output: <workdir>/harness/cg-app.exe (+ cg-app.exe.commit, examples/). Then:  python tools/qa/make-parallel-exe.py --exe <that exe> --lanes 2
# HARNESS_VERSION=0.9.1 builds the same app under that version number instead (the update test needs an older and a newer
# build of one commit: tools/qa/update-local-exe.py), into <workdir>/harness/cg-app-<version>.exe. Same workdir, same target:
# only the app crate is built again.
# The workdir must be on D: (a worktree, the cargo target and logs go there). Run it in the background: it takes 15 to 40 minutes.
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
COMMIT=${1:?commit}
A=${2:-D:/BetterSPICE-temp/agents/wp3}
ID=${3:-app.betterspice.ui3lane00}
PORT=${4:-9360}
H=$A/harness
WT=$A/wt
step() { echo "=== $(date +%H:%M:%S) $1"; }
cd $REPO || exit 1
mkdir -p $A/tmp $H; export TMP=$A/tmp TEMP=$A/tmp TMPDIR=$A/tmp BSPICE_PORT=1 PYTHONIOENCODING=utf-8
VER_JSON=""; OUT_NAME=cg-app.exe
if [ -n "$HARNESS_VERSION" ]; then VER_JSON="\"version\": \"$HARNESS_VERSION\", "; OUT_NAME=cg-app-$HARNESS_VERSION.exe; fi
# HARNESS_NAME=<file name> writes the exe under another name (a build of a branch beside the main one)
[ -n "$HARNESS_NAME" ] && OUT_NAME=$HARNESS_NAME
cat > $A/tauri_config.json <<JSON
{$VER_JSON"identifier": "$ID", "app": {"windows": [{"label": "main", "create": false, "title": "BetterSPICE", "width": 1600, "height": 1000, "minWidth": 1024, "minHeight": 640, "center": true, "resizable": true, "backgroundColor": "#0D0D0D", "theme": "Dark", "dragDropEnabled": false, "additionalBrowserArgs": "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --force_high_performance_gpu --remote-debugging-port=$PORT", "devtools": true}]}}
JSON
T0=$(date +%s)
step "worktree at $COMMIT"
[ -e $WT/ui/node_modules ] && cmd //c rmdir "$(cygpath -w $WT/ui/node_modules)" > /dev/null 2>&1
git worktree remove --force $WT 2>/dev/null
git worktree add --detach $WT $COMMIT > /dev/null 2>&1 || { echo "worktree failed"; exit 1; }
git -C $WT log --oneline -1 | cut -c1-120
python -I D:/BetterSPICE-temp/orch/index_filter.py $WT/examples $WT/ui/public/examples
step "catalog and node_modules"
rm -rf $WT/ui/public/catalog
robocopy "ui/public/catalog" "$WT/ui/public/catalog" //MIR //NFL //NDL //NJH //NJS //R:3 //W:2 > /dev/null; echo "catalog exit $?"
cmd //c mklink //J "$(cygpath -w $WT/ui/node_modules)" "$(cygpath -w $REPO/ui/node_modules)" > /dev/null
cd $WT || exit 1
export CARGO_TARGET_DIR=$A/target
step "wasm"
timeout 2400 bash scripts/build-wasm.sh > $A/wasm.log 2>&1; R=$?; grep -E "^error|Built |failed" $A/wasm.log | cut -c1-160; [ $R -eq 0 ] || { echo "wasm build FAILED ($R), see $A/wasm.log"; exit 1; }
step "ui"
(cd ui && timeout 900 npm run build > $A/ui.log 2>&1); R=$?; tail -2 $A/ui.log | cut -c1-160; [ $R -eq 0 ] || { echo "ui build FAILED ($R), see $A/ui.log"; exit 1; }
step "app (with the test-dialogs hook)"
TAURI_CONFIG="$(cat $A/tauri_config.json)" CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-3} timeout 3300 cargo build -p betterspice --release --features betterspice/custom-protocol,tauri/devtools,betterspice/test-dialogs > $A/app.log 2>&1; R=$?; grep -E "^error|Finished" $A/app.log | cut -c1-160; [ $R -eq 0 ] || { echo "app build FAILED ($R), see $A/app.log"; exit 1; }
N=$A/target/release/betterspice.exe
ls -la $N | cut -c20-
SZ=$(stat -c %s $N); [ "$SZ" -gt 40000000 ] || { echo "exe too small: no UI"; exit 1; }
[ "$(stat -c %Y $N)" -ge "$T0" ] || { echo "exe is OLD (not rebuilt by this run): refusing to copy it"; exit 1; }
cp $N $H/$OUT_NAME
git -C $WT rev-parse HEAD > $H/$OUT_NAME.commit
rm -rf $H/examples; cp -r $WT/examples $H/examples
# HARNESS_KEEP_WT=1 leaves the worktree (with its WASM package and node_modules link) for tests of that commit
if [ -z "$HARNESS_KEEP_WT" ]; then
  cmd //c rmdir "$(cygpath -w $WT/ui/node_modules)" > /dev/null 2>&1
  git -C $REPO worktree remove --force $WT
fi
step "done"
