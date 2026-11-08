//! Imported real boards (KiCad, via `bspice import`): DC operating point.
//! Ignored by default; needs target/release/bspice and the board files (paths in the git-ignored local-tests.txt).
//! Run: cargo test -p bs-engine --release --test boards -- --ignored --nocapture
use std::path::Path;
use std::process::Command;

/// A board file on this PC only, listed in the git-ignored local-tests.txt at the repo root (`key = path`).
fn local(key: &str) -> String {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let text = std::fs::read_to_string(root.join("local-tests.txt")).unwrap_or_default();
    text.lines().filter_map(|l| l.split_once('=')).find(|(k, _)| k.trim() == key).map(|(_, v)| v.trim().to_string()).unwrap_or_default()
}

fn board_op(sch: &str, name: &str) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let exe = root.join("target/release/bspice.exe");
    let exe = if exe.exists() { exe } else { root.join("target/release/bspice") };
    if !Path::new(sch).exists() || !exe.exists() {
        eprintln!("skip {name}: board or bspice missing");
        return;
    }
    let out = std::env::temp_dir().join(format!("bs-board-{name}.bsc"));
    let st = Command::new(&exe).args(["import", sch, "--out"]).arg(&out).status().unwrap();
    assert!(st.success(), "import {name}");
    let c = bs_engine::load_path(&out).unwrap_or_else(|d| panic!("{name}: {d:#?}"));
    match bs_engine::analysis::op(&c) {
        Ok(r) => {
            let worst = r.node_v.iter().cloned().fold(0.0f64, |m, v| m.max(v.abs()));
            assert!(worst < 1e3, "{name}: a net sits at {worst} V");
        }
        Err(d) => panic!("{name}: {}", d[0].message),
    }
}

#[test]
#[ignore]
fn hslink_pro_op() {
    board_op(&local("board_hslink"), "hslink");
}

#[test]
#[ignore]
fn hscant_op() {
    board_op(&local("board_hscant"), "hscant");
}
