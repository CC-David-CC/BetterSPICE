//! Where the Faust tests find the official Faust compiler and `faustprobe` (the offline renderer, `tools/faust/faustprobe.rs`).
//!
//! `BSPICE_FAUST` names the compiler: the `faust` program or the folder that holds it. `BSPICE_FAUSTPROBE` names
//! `faustprobe` the same way. Without them the names `faust` and `faustprobe` are looked up on the PATH. A tool that cannot be
//! run is a loud skip: SKIPPED line, and a failure under `BS_REQUIRE_ALL=1` (the tier runner sets it).
use std::path::PathBuf;
use std::process::Command;

fn resolve(var: &str, exe: &str) -> PathBuf {
    match std::env::var(var) {
        Ok(v) if !v.trim().is_empty() => {
            let p = PathBuf::from(v.trim());
            if p.is_dir() {
                let with_ext = p.join(format!("{exe}.exe"));
                if with_ext.is_file() {
                    return with_ext;
                }
                return p.join(exe);
            }
            p
        }
        _ => PathBuf::from(exe),
    }
}

fn runs(p: &PathBuf) -> bool {
    Command::new(p).arg("--version").output().is_ok_and(|o| o.status.success())
}

/// The Faust compiler, or None when it cannot be run.
pub fn faust() -> Option<PathBuf> {
    Some(resolve("BSPICE_FAUST", "faust")).filter(runs)
}

/// `faustprobe`, or None when it cannot be run (it needs the compiler too).
pub fn faustprobe() -> Option<PathBuf> {
    Some(resolve("BSPICE_FAUSTPROBE", "faustprobe")).filter(runs)
}

/// The path of the Faust compiler, or a loud skip of the test that calls it.
#[macro_export]
macro_rules! require_faust {
    () => {
        match $crate::faust_tools::faust() {
            Some(p) => p,
            None => bs_ngspice::skip_test!("the Faust compiler is not found (BSPICE_FAUST, or faust on the PATH; tools/faust/README.md)"),
        }
    };
}

/// The path of `faustprobe`, or a loud skip of the test that calls it.
#[macro_export]
macro_rules! require_faustprobe {
    () => {
        match $crate::faust_tools::faustprobe() {
            Some(p) => p,
            None => bs_ngspice::skip_test!("faustprobe is not found or cannot run (BSPICE_FAUSTPROBE and BSPICE_FAUST, or both on the PATH; tools/faust/README.md)"),
        }
    };
}
