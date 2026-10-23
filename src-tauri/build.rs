fn main() {
    // The Common-Controls v6 manifest is embedded by us for EVERY artifact, not by tauri-build for the app binary
    // only: test binaries without it die at load with STATUS_ENTRYPOINT_NOT_FOUND (0xc0000139, TaskDialogIndirect),
    // so `cargo test -p betterspice` never ran on Windows.
    #[cfg(windows)]
    {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
            println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
        }
    }
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("tauri-build failed");
}
