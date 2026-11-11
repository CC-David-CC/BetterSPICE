# The UI (ui/, Preact + Vite) with the WASM engine inside: what `npm run build` does, without the ensure-wasm step
# (the engine comes from betterspice-wasm). npm packages from ui/package-lock.json via importNpmLock (no hash).
{
  lib,
  stdenv,
  nodejs,
  importNpmLock,
  src,
  version,
  betterspice-wasm,
}:

stdenv.mkDerivation {
  pname = "betterspice-ui";
  inherit version src;

  npmRoot = "ui";
  npmDeps = importNpmLock {
    package = lib.importJSON ../ui/package.json;
    packageLock = lib.importJSON ../ui/package-lock.json;
  };

  nativeBuildInputs = [
    nodejs
    importNpmLock.npmConfigHook
  ];

  buildPhase = ''
    runHook preBuild
    cd ui
    mkdir -p src/engine/wasm/pkg
    cp ${betterspice-wasm}/* src/engine/wasm/pkg/
    chmod -R u+w src/engine/wasm/pkg
    node_modules/.bin/tsc --noEmit
    # the single-file viewer first: the main build carries it as File > Export interactive HTML's template
    node_modules/.bin/vite build --mode viewer
    node_modules/.bin/vite build --mode single
    node_modules/.bin/vite build
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    cp -r dist $out
    runHook postInstall
  '';
}
