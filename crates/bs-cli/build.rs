// bspice.exe ships in the installer next to betterspice.exe: link the VC runtime statically (the UCRT stays dynamic,
// it is part of Windows 10/11), as tauri-build does for the app, so a fresh Windows needs no VC++ redistributable.
// No-op on other targets and toolchains.
fn main() {
    static_vcruntime::metabuild();
}
