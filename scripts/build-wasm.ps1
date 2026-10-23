# Build the engine as WebAssembly for the UI: crates/bs-wasm -> ui/src/engine/wasm/pkg (gitignored).
# Usage: powershell -ExecutionPolicy Bypass -File scripts/build-wasm.ps1 [-Debug] [-NoEngine]
param([switch]$Debug, [switch]$NoEngine)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# wasm-bindgen-cli must match the wasm-bindgen crate version exactly.
$want = (Select-String -Path 'crates/bs-wasm/Cargo.toml' -Pattern 'wasm-bindgen = "=([0-9.]+)"').Matches[0].Groups[1].Value
$have = $null
if (Get-Command wasm-bindgen -ErrorAction SilentlyContinue) { $have = ((wasm-bindgen --version) -split ' ')[1] }
if ($have -ne $want) {
  Write-Host "wasm-bindgen-cli $want needed (found: $(if ($have) { $have } else { 'none' })); installing with cargo..."
  cargo install wasm-bindgen-cli --version $want --locked
  if ($LASTEXITCODE -ne 0) { throw "cargo install wasm-bindgen-cli $want failed. Check your internet connection, then rerun this script." }
}

$installed = rustup target list --installed
if (-not ($installed -match 'wasm32-unknown-unknown')) {
  rustup target add wasm32-unknown-unknown
  if ($LASTEXITCODE -ne 0) { throw "rustup could not add target wasm32-unknown-unknown. Run 'rustup target add wasm32-unknown-unknown' manually." }
}

$profileArgs = @('--release'); $profileDir = 'release'
if ($Debug) { $profileArgs = @(); $profileDir = 'debug' }
$featureArgs = @('--features', 'engine')
if ($NoEngine) { $featureArgs = @() }

cargo build -p bs-wasm --target wasm32-unknown-unknown @profileArgs @featureArgs
if ($LASTEXITCODE -ne 0) { throw "cargo build of crates/bs-wasm for wasm32 failed (see the compiler errors above)." }

# honour CARGO_TARGET_DIR (parallel checkouts build into their own target dirs)
$tdir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { "target" }
$wasm = "$tdir/wasm32-unknown-unknown/$profileDir/bs_wasm.wasm"
$out = 'ui/src/engine/wasm/pkg'
New-Item -ItemType Directory -Force $out | Out-Null
wasm-bindgen $wasm --out-dir $out --target web --typescript
if ($LASTEXITCODE -ne 0) { throw "wasm-bindgen failed on $wasm." }

# wasm-opt: prefer the npm `binaryen` package in ui/ (installed as a devDependency), else one on PATH.
$opt = $null
$npmOpt = 'ui/node_modules/binaryen/bin/wasm-opt'
if (Test-Path $npmOpt) { $opt = 'npm' } elseif (Get-Command wasm-opt -ErrorAction SilentlyContinue) { $opt = 'path' }
$optFlags = @('-O3', '--enable-bulk-memory', '--enable-nontrapping-float-to-int', '--enable-sign-ext', '--enable-mutable-globals', '--enable-reference-types', '--enable-multivalue')
if ($opt -and -not $Debug) {
  if ($opt -eq 'npm') { node $npmOpt @optFlags "$out/bs_wasm_bg.wasm" -o "$out/bs_wasm_bg.wasm" }
  else { wasm-opt @optFlags "$out/bs_wasm_bg.wasm" -o "$out/bs_wasm_bg.wasm" }
  if ($LASTEXITCODE -ne 0) { Write-Warning "wasm-opt failed; keeping the unoptimised .wasm." }
}

$size = (Get-Item "$out/bs_wasm_bg.wasm").Length
Write-Host ("Built {0}/bs_wasm_bg.wasm: {1:N0} bytes ({2:N1} KiB){3}" -f $out, $size, ($size / 1KB), $(if ($opt) { ', wasm-opt -O3' } else { ', no wasm-opt on PATH' }))
