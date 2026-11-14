//! Hunt HD (0.7.0): command line behaviours checked against the docs.
use serde_json::Value;
use std::path::PathBuf;
use std::process::{Command, Stdio};

/// A port nothing listens on right now. "1" was used for this, but the real-app scripts start the app on BSPICE_PORT=1 (D40).
fn free_port() -> String {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port().to_string()
}

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

fn quick(args: &[&str]) -> (Option<Value>, i32) {
    let o = Command::new(bin()).arg("parts").arg("quick").args(args).env("BSPICE_PORT", free_port()).stdin(Stdio::null()).output().unwrap();
    (serde_json::from_slice(&o.stdout).ok(), o.status.code().unwrap_or(-1))
}

/// HD-5: `bspice parts quick` takes SI suffixes like every command ("Numbers take SI suffixes", docs/AGENT_API.md). A
/// value such as `trr=4n` or `cj=4p` was dropped without a word and `r=1k` was "missing".
#[test]
fn parts_quick_takes_si_suffixes() {
    let (r, code) = quick(&["resistor", "r=1k"]);
    assert_eq!(code, 0);
    assert_eq!(r.unwrap()["p"]["r"].as_f64(), Some(1000.0));
    let (plain, _) = quick(&["diode", "vf=0.7", "if=0.01", "vbr=100", "ir=1e-6", "trr=4e-9", "cj=4e-12"]);
    let (si, _) = quick(&["diode", "vf=0.7", "if=10m", "vbr=100", "ir=1u", "trr=4n", "cj=4p"]);
    assert_eq!(plain.as_ref().unwrap()["p"]["cj0"].as_f64(), Some(4e-12));
    assert_eq!(si.unwrap()["p"], plain.unwrap()["p"]);
}
