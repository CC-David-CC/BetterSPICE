// The .pyd ships in the wheel: link the VC runtime statically, as bs-cli and the app do, so the wheel needs no
// VC++ redistributable (the UCRT stays dynamic, it is part of Windows 10/11). No-op on other targets.
fn main() {
    static_vcruntime::metabuild();
}
