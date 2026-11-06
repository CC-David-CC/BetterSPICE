#!/usr/bin/env bash
# Build whatever changed and install it into target/release (called by scripts/build-latest.bat; Git Bash).
#
#   live engine (WASM)  rebuilt only when crates/bs-engine, bs-wasm, bs-parts, bs-import, parts/templates or the
#                       lock file changed since the last successful WASM build        (about 4 min when it runs)
#   UI (npm run build)  rebuilt only when ui/ sources, public files or the WASM package changed   (about 10 s)
#   app + bspice        always handed to cargo, which rebuilds only what changed       (seconds when nothing did;
#                       about 3 min after an app or UI change, about 9 min after an engine change)
#   install             betterspice.exe / bspice.exe copied into target/release when they differ; a running exe is
#                       renamed aside first (Windows lets you rename a running exe), examples/ synced
#
# It builds the working tree in place (uncommitted edits included) into target-fix, whose cargo cache is warm: a
# fresh git worktree per build gives every crate a new path and rebuilds all of them (that was the 9 minutes).
# Options: --force-wasm  --force-ui  (rebuild that step anyway)
#          --release  (cargo profile "release": thin LTO, slower to build. The default is profile "quick", on the owner's
#                    say of 7 November 2026: no thin LTO, 16 codegen units; the app step takes about a third of the time, and
#                    no slowdown was measured. The caches of the two profiles are separate.)
# Env: BSPICE_BUILD_TARGET (default target-fix), BSPICE_INSTALL_DIR (default target/release)
set -u
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO" || exit 1
T0=$SECONDS
FORCE_WASM=0; FORCE_UI=0; PROFILE=quick
for a in "$@"; do case "$a" in --force-wasm) FORCE_WASM=1 ;; --force-ui) FORCE_UI=1 ;; --quick) PROFILE=quick ;; --release) PROFILE=release ;; *) echo "unknown option $a"; exit 2 ;; esac; done

TARGET="${BSPICE_BUILD_TARGET:-$REPO/target-fix}"
export CARGO_TARGET_DIR="$TARGET"
STAMPS="$TARGET/build-latest"; mkdir -p "$STAMPS"
REL="${BSPICE_INSTALL_DIR:-target/release}"
DID=()
step() { echo; echo "=== $(date +%H:%M:%S) $1"; }
fail() { echo; echo "FAILED: $1"; echo "Nothing was installed. Total $((SECONDS - T0)) s."; exit 1; }

# signature of a set of paths: name, size and modification time of every file (fast, sees uncommitted edits)
sig() { find "$@" -type f -not -path '*/node_modules/*' -not -path '*/target*/*' -not -path '*/dist/*' -printf '%p %s %T@\n' 2>/dev/null | LC_ALL=C sort | sha1sum | cut -c1-40; }

# ---- live engine -------------------------------------------------------------------------------------------------
WASM_SIG="$(sig crates/bs-engine crates/bs-wasm crates/bs-parts crates/bs-import parts/templates Cargo.toml Cargo.lock scripts/build-wasm.sh)"
if [ "$FORCE_WASM" = 1 ] || [ ! -f ui/src/engine/wasm/pkg/bs_wasm_bg.wasm ] || [ "$(cat "$STAMPS/wasm.sig" 2>/dev/null)" != "$WASM_SIG" ]; then
  step "live engine (WASM): sources changed, building"
  s=$SECONDS
  timeout 1800 bash scripts/build-wasm.sh 2>&1 | grep -E "^error|^warning: unused|Finished|Built|failed" | cut -c1-160
  [ "${PIPESTATUS[0]}" = 0 ] || fail "live engine build"
  echo "$WASM_SIG" > "$STAMPS/wasm.sig"
  DID+=("live engine rebuilt ($((SECONDS - s)) s)")
else
  step "live engine (WASM): unchanged since the last build, skipped"
  DID+=("live engine skipped (crates/bs-engine, bs-wasm, bs-parts, bs-import unchanged)")
fi

# ---- UI ----------------------------------------------------------------------------------------------------------
UI_SIG="$(sig ui/src ui/public ui/index.html ui/package.json ui/package-lock.json ui/vite.config.ts ui/tsconfig.json)"
if [ "$FORCE_UI" = 1 ] || [ ! -f ui/dist/index.html ] || [ "$(cat "$STAMPS/ui.sig" 2>/dev/null)" != "$UI_SIG" ]; then
  step "UI: sources changed, building"
  s=$SECONDS
  (cd ui && timeout 900 npm run build 2>&1 | tail -3 | cut -c1-160; exit "${PIPESTATUS[0]}") || fail "UI build"
  echo "$UI_SIG" > "$STAMPS/ui.sig"
  DID+=("UI rebuilt ($((SECONDS - s)) s)")
else
  step "UI: unchanged since the last build, skipped"
  DID+=("UI skipped (ui/ unchanged, so ui/dist is not touched and the app is not re-embedded)")
fi

# ---- app and bspice (one cargo call: separate calls flip the feature set and rebuild bs-cli twice) --------------------
step "app and bspice, profile $PROFILE (cargo rebuilds only what changed)"
s=$SECONDS
LOG="$STAMPS/cargo.log"
timeout 3000 cargo build -p betterspice -p bs-cli --profile "$PROFILE" --features betterspice/custom-protocol -j 6 > "$LOG" 2>&1
RC=$?
grep -E "^error|^warning: unused" "$LOG" | head -20 | cut -c1-160
[ $RC = 0 ] || { tail -15 "$LOG" | cut -c1-160; fail "cargo build (log: $LOG)"; }
N=$(grep -c "Compiling" "$LOG")
echo "cargo: $N crates compiled in $((SECONDS - s)) s"
DID+=("cargo compiled $N crates ($((SECONDS - s)) s)")

APP="$TARGET/$PROFILE/betterspice.exe"; CLI="$TARGET/$PROFILE/bspice.exe"
[ -f "$APP" ] && [ "$(stat -c %s "$APP")" -gt 40000000 ] || fail "betterspice.exe missing or under 40 MB (no UI inside)"
[ -f "$CLI" ] || fail "bspice.exe missing"

# ---- install -----------------------------------------------------------------------------------------------------
step "install into $REL"
mkdir -p "$REL"
STAMP=$(date +%m%d-%H%M)
install_exe() {
  local src="$1" name="$2" dst="$REL/$2"
  if [ -f "$dst" ] && cmp -s "$src" "$dst"; then echo "$name: already the newest build"; DID+=("$name already current"); return 0; fi
  if [ -f "$dst" ]; then
    local aside="$REL/${name%.exe}-$STAMP.exe"
    mv "$dst" "$aside" || fail "cannot rename $name aside (is it locked?)"
    echo "$name: old copy renamed to $(basename "$aside")"
  fi
  cp "$src" "$dst" || fail "cannot copy $name"
  echo "$name: installed ($(( $(stat -c %s "$dst") / 1048576 )) MB)"; DID+=("$name installed")
}
install_exe "$APP" betterspice.exe
install_exe "$CLI" bspice.exe
# keep the five newest dated copies of each exe (target/release held 13 of 45 MB)
for base in betterspice bspice; do
  ls -1t "$REL"/$base-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9].exe 2>/dev/null | tail -n +6 | while read -r f; do rm -f "$f" && echo "removed old copy $(basename "$f")"; done
done
robocopy examples "$REL/examples" //MIR //NFL //NDL //NJH //NJS //R:2 //W:1 > /dev/null
RC=$?; [ $RC -lt 8 ] && { echo "examples synced"; DID+=("examples synced to $REL/examples"); } || echo "examples sync reported code $RC"

step "done in $((SECONDS - T0)) s"
for d in "${DID[@]}"; do echo "  - $d"; done
echo "  built from: $(git log --oneline -1 | cut -c1-80)$(git status --porcelain -- crates ui/src src-tauri | grep -q . && echo ' + uncommitted edits')"
