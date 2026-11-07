# Only the files each build needs, so a change elsewhere in the repository (projects, docs, the catalog's
# validation cache) does not rebuild the app.
{ lib }:
let
  fs = lib.fileset;
  root = ../.;
  without = base: dropped: fs.difference base (fs.unions (map fs.maybeMissing dropped));
  workspace = fs.unions [
    ../Cargo.toml
    ../Cargo.lock
    ../crates
    (without ../src-tauri [
      ../src-tauri/binaries
      ../src-tauri/gen
      ../src-tauri/target
    ])
    ../parts # parts/templates (bs-parts build.rs), parts/library (resource)
    ../verification/status.json # include_str! in bs-cli
    ../ui/public/catalog/pinouts.json # include_str! in bs-models
    ../ui/src/panels/library/placement.json # include_str! in bs-models
    ../docs/SYMBOLS.md # include_str! in bs-cli
  ];
in
{
  # Rust workspace + what the app bundles as resources (tauri.conf.json: examples, parts, manual, file-type icons)
  rust = fs.toSource {
    inherit root;
    fileset = fs.unions [
      workspace
      ../examples
      ../docs/manual/BetterSPICE-User-Manual.pdf
    ];
  };

  # the Rust workspace alone (the WASM engine: a new example or manual does not rebuild it)
  wasm = fs.toSource {
    inherit root;
    fileset = workspace;
  };

  # ui/ (without node_modules, dist, the WASM package and the 400 MB model-status cache the build drops anyway) and
  # parts/ (ui/src imports ../../../parts/templates and parts/library)
  ui = fs.toSource {
    inherit root;
    fileset = fs.unions [
      (without ../ui [
        ../ui/node_modules
        ../ui/dist
        ../ui/src/engine/wasm/pkg
        ../ui/public/catalog/model-status
      ])
      ../parts
    ];
  };
}
