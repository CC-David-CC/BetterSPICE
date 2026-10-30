# The engine as WebAssembly for the UI (what scripts/build-wasm.sh does): crates/bs-wasm for wasm32-unknown-unknown
# (nixpkgs' rustc ships that target), wasm-bindgen --target web, then wasm-opt.
{
  stdenv,
  rustPlatform,
  rustc,
  cargo,
  lld,
  wasm-bindgen-cli,
  binaryen,
  src,
  version,
}:

stdenv.mkDerivation {
  pname = "betterspice-wasm";
  inherit version src;

  cargoDeps = rustPlatform.importCargoLock { lockFile = ../Cargo.lock; };

  nativeBuildInputs = [
    rustPlatform.cargoSetupHook
    rustc
    cargo
    lld
    wasm-bindgen-cli
    binaryen
  ];

  # rust-lld is not part of nixpkgs' rustc: link with LLVM's wasm-ld
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_LINKER = "wasm-ld";

  buildPhase = ''
    runHook preBuild
    cargo build -p bs-wasm --target wasm32-unknown-unknown --release --features engine --offline -j "$NIX_BUILD_CORES"
    wasm-bindgen target/wasm32-unknown-unknown/release/bs_wasm.wasm --out-dir pkg --target web --typescript
    wasm-opt -O3 --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
      --enable-reference-types --enable-multivalue pkg/bs_wasm_bg.wasm -o pkg/bs_wasm_bg.wasm
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p $out
    cp pkg/* $out/
    runHook postInstall
  '';
}
