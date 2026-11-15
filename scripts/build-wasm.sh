#!/usr/bin/env bash
# Build the engine as WebAssembly for the UI: crates/bs-wasm -> ui/src/engine/wasm/pkg (gitignored).
# Usage: scripts/build-wasm.sh [--debug] [--no-engine] [--out DIR]
# --out DIR writes the package to DIR instead (test harnesses build the commit under test without touching the UI's pkg)
set -euo pipefail
cd "$(dirname "$0")/.."

profile=release; prof_args=(--release); feat_args=(--features engine); out=ui/src/engine/wasm/pkg
while [ $# -gt 0 ]; do
  case "$1" in
    --debug) profile=debug; prof_args=() ;;
    --no-engine) feat_args=() ;;
    --out) [ $# -ge 2 ] || { echo "--out needs a folder"; exit 2; }; out="$2"; shift ;;
    *) echo "unknown option $1 (use --debug, --no-engine, --out DIR)"; exit 2 ;;
  esac
  shift
done

want=$(sed -n 's/^wasm-bindgen = "=\([0-9.]*\)"/\1/p' crates/bs-wasm/Cargo.toml)
have=$(wasm-bindgen --version 2>/dev/null | awk '{print $2}' || true)
if [ "$have" != "$want" ]; then
  echo "wasm-bindgen-cli $want needed (found: ${have:-none}); installing with cargo..."
  cargo install wasm-bindgen-cli --version "$want" --locked
fi
rustup target list --installed | grep -q wasm32-unknown-unknown || rustup target add wasm32-unknown-unknown

# ${arr[@]+...}: an empty array is an unbound variable under `set -u` in bash < 4.4 (macOS ships 3.2)
cargo build -p bs-wasm --target wasm32-unknown-unknown ${prof_args[@]+"${prof_args[@]}"} ${feat_args[@]+"${feat_args[@]}"}
mkdir -p "$out"
# honour CARGO_TARGET_DIR (parallel checkouts build into their own target dirs)
tdir="${CARGO_TARGET_DIR:-target}"
wasm-bindgen "$tdir/wasm32-unknown-unknown/$profile/bs_wasm.wasm" --out-dir "$out" --target web --typescript
# wasm-opt: prefer the npm `binaryen` package in ui/ (a devDependency, as in build-wasm.ps1), else one on PATH
opt_flags="-O3 --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals --enable-reference-types --enable-multivalue"
if [ -f ui/node_modules/binaryen/bin/wasm-opt ] && [ "$profile" = release ]; then
  node ui/node_modules/binaryen/bin/wasm-opt $opt_flags "$out/bs_wasm_bg.wasm" -o "$out/bs_wasm_bg.wasm" || echo "wasm-opt failed; keeping the unoptimised .wasm"
elif command -v wasm-opt >/dev/null && [ "$profile" = release ]; then
  wasm-opt $opt_flags "$out/bs_wasm_bg.wasm" -o "$out/bs_wasm_bg.wasm" || echo "wasm-opt failed; keeping the unoptimised .wasm"
fi
size=$(wc -c < "$out/bs_wasm_bg.wasm")
echo "Built $out/bs_wasm_bg.wasm: $size bytes"
