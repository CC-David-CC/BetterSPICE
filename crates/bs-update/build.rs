// bs-unzip runs inside the setups, on PCs that may not have the VC++ redistributable yet: link the VC runtime statically,
// as bspice does (crates/bs-cli/build.rs). No-op on other targets and toolchains.
fn main() {
    static_vcruntime::metabuild();
}
