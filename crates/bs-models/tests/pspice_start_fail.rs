//! PSpice that cannot start leaves no work folder behind in the temp folder.
#![cfg(windows)]
use bs_models::pspice::{run_batch, Circ};
use std::time::Duration;

fn work_folders() -> usize {
    std::fs::read_dir(std::env::temp_dir().join("bspice-pspice"))
        .map(|d| d.flatten().filter(|e| e.file_name().to_string_lossy().starts_with(&format!("{}-", std::process::id()))).count())
        .unwrap_or(0)
}

#[test]
fn a_pspice_that_cannot_start_leaves_no_work_folder() {
    let scratch = std::env::temp_dir().join(format!("bs-pspice-nostart-{}", std::process::id()));
    std::fs::create_dir_all(&scratch).unwrap();
    // a file that is no program: the process cannot be created
    let fake = scratch.join("pspice.exe");
    std::fs::write(&fake, "not a program").unwrap();
    std::env::set_var("BSPICE_PSPICE", &fake);
    std::env::remove_var("BSPICE_PSPICE_KEEP");
    let before = work_folders();
    let circ = Circ { lines: vec!["V1 a 0 1".into(), "R1 a 0 1k".into(), ".OP".into()], group: None };
    let e = run_batch(&[circ], Duration::from_secs(5), false).expect_err("it cannot start");
    assert!(e.contains("cannot start PSpice"), "{e}");
    assert_eq!(work_folders(), before, "the work folder stayed behind");
    let _ = std::fs::remove_dir_all(&scratch);
}
