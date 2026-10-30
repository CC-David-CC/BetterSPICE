# The BetterSPICE desktop app (Tauri 2 on the system's WebKitGTK 4.1) and the bspice CLI / MCP server.
#
# cargo-tauri.hook runs `cargo tauri build --bundles deb` and installs the .deb's usr/ tree into $out, so the layout is
# the .deb's: bin/betterspice, lib/BetterSPICE/{examples,parts,docs/manual,icons} (found next to the exe by the app
# and bspice), share/applications/BetterSPICE.desktop, share/icons, share/mime/packages/betterspice.xml (.bsc,
# .bspart, .bssym). ngspice is nixpkgs' libngspice, named by BSPICE_NGSPICE in the wrappers.
#
# WEBKIT_DISABLE_DMABUF_RENDERER: the app sets it to 1 itself unless it is already set (src-tauri/src/lib.rs); with
# the native WebKitGTK the DMA-BUF renderer may work, so `WEBKIT_DISABLE_DMABUF_RENDERER=0 betterspice` tries it.
{
  lib,
  stdenv,
  rustPlatform,
  cargo-tauri,
  pkg-config,
  wrapGAppsHook3,
  webkitgtk_4_1,
  gtk3,
  glib,
  libsoup_3,
  openssl,
  glib-networking,
  libngspice,
  src,
  version,
  betterspice-ui,
}:

let
  # merged over src-tauri/tauri.conf.json (+ tauri.linux.conf.json): the UI is prebuilt (betterspice-ui), so no
  # beforeBuildCommand (npm run build) and frontendDist is the store path
  tauriNixConfig = {
    build = {
      frontendDist = "${betterspice-ui}";
      beforeBuildCommand = null;
    };
  };
  rustTarget = stdenv.hostPlatform.rust.rustcTarget;
in
rustPlatform.buildRustPackage {
  pname = "betterspice";
  inherit version src;

  cargoLock.lockFile = ../Cargo.lock;

  nativeBuildInputs = [
    cargo-tauri.hook
    pkg-config
    wrapGAppsHook3
  ];

  buildInputs = [
    webkitgtk_4_1
    gtk3
    glib
    libsoup_3
    openssl
    glib-networking
  ];

  buildAndTestSubdir = "src-tauri";
  tauriBuildFlags = [
    "--config"
    (builtins.toJSON tauriNixConfig)
  ];

  # the bspice CLI (crates/bs-cli) from the same workspace and target dir
  postBuild = ''
    cargo build -j "$NIX_BUILD_CORES" --target ${rustTarget} --offline --profile release -p bs-cli
  '';

  postInstall = ''
    install -Dm755 target/${rustTarget}/release/bspice $out/bin/bspice
    test -d $out/lib/BetterSPICE/examples
    test -f $out/share/mime/packages/betterspice.xml
  '';

  # wrapGAppsHook3 wraps every program in $out/bin (betterspice and bspice)
  preFixup = ''
    gappsWrapperArgs+=(--set-default BSPICE_NGSPICE "${libngspice}/lib/libngspice.so")
  '';

  # the tests need the repository (catalog, vendor models, ngspice next to the sources); run them from a checkout
  doCheck = false;

  passthru = {
    ui = betterspice-ui;
    ngspice = libngspice;
  };

  meta = {
    description = "Live circuit simulator: native MNA engine, ngspice accurate runs, datasheet parts, AI control API";
    mainProgram = "betterspice";
    platforms = lib.platforms.linux;
    # proprietary (workspace license UNLICENSED): no meta.license so the package builds without allowUnfree
  };
}
