//! PSpice that cannot start leaves no work folder behind in the temp folder.
//!
//! `work_folders` counts every `bspice-pspice-*` folder in the temp folder, not only this process's, so a PSpice run
//! in another process during the test can make it fail falsely (never pass falsely).
#![cfg(windows)]
use bs_models::pspice::{run_batch, Circ};
use std::time::Duration;

fn work_folders() -> usize {
    // Item 3.6: the working folder is a tempfile directory named `bspice-pspice-XXXXXX` in the temp folder (it used to
    // be `<temp>/bspice-pspice/<pid>-*`). Count the new shape only, so this test keeps checking the real thing.
    std::fs::read_dir(std::env::temp_dir())
        .map(|d| {
            d.flatten()
                .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && e.file_name().to_string_lossy().starts_with("bspice-pspice-"))
                .count()
        })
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
