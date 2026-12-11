//! Where a sheet file may be read from and written to. A sheet `file` names a circuit relative to its parent's folder
//! (docs/ARCHITECTURE.md): a plain name or a path into a subfolder. A path that leaves the circuit's folder (through
//! `..` or a link) is refused too. The same rule covers a file that does not exist yet, i.e. a Save / Save as, and a
//! path with a root, a drive or a share prefix is refused with an error and never read, and a sheet file larger than
//! the 64 MB circuit-file limit is not read either.

use bs_engine::*;

fn fixture(name: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/circuits/hier").join(name)
}

/// A scratch folder of this test with the parent circuit's folder `top/` and a folder `elsewhere/` beside it. The
/// sheet file `stage.bsc` is copied into the folders named in `with_stage`.
fn scratch(tag: &str, with_stage: &[&str]) -> (std::path::PathBuf, std::path::PathBuf, std::path::PathBuf) {
    let root = std::env::temp_dir().join(format!("bs-sheet-paths-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let (top, other) = (root.join("top"), root.join("elsewhere"));
    std::fs::create_dir_all(&top).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    for d in with_stage {
        std::fs::copy(fixture("stage.bsc"), root.join(d).join("stage.bsc")).unwrap();
    }
    (root, top, other)
}

/// A folder link `link` that leads to `target`: a symbolic link on unix, a junction on Windows. `false` when the test
/// cannot make one, so the test that needs it fails loudly.
fn link_dir(target: &std::path::Path, link: &std::path::Path) -> bool {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).is_ok()
    }
    #[cfg(windows)]
    {
        std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).output().map(|o| o.status.success()).unwrap_or(false)
    }
    #[cfg(not(any(unix, windows)))]
    {
        false
    }
}

/// The parent circuit with its sheet S2 pointing at `file` (JSON-escaped here).
fn parent_with(file: &str) -> BscFile {
    let txt = std::fs::read_to_string(fixture("hier_flags.bsc")).unwrap();
    assert!(txt.contains("\"file\": \"stage.bsc\""), "the fixture no longer names stage.bsc");
    let txt = txt.replace("\"file\": \"stage.bsc\"", &format!("\"file\": {}", serde_json::to_string(file).unwrap()));
    circuit::parse_file(&txt).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn sheet<'a>(f: &'a BscFile, id: &str) -> Option<&'a circuit::SheetDef> {
    f.sheets.iter().find(|s| s.id == id)
}

fn s2_loaded(f: &BscFile) -> bool {
    sheet(f, "S2").map(|s| s.doc.is_some()).unwrap_or(false)
}

fn s2_error(d: &[Diag]) -> Option<&Diag> {
    d.iter().find(|d| d.severity == Severity::Error && d.message.contains("S2"))
}

#[test]
fn a_sheet_file_next_to_the_parent_is_read() {
    let (root, top, _) = scratch("ok", &["top"]);
    let mut f = parent_with("stage.bsc");
    let d = hier::resolve_sheet_files(&mut f, &top, 0);
    assert!(!diag::has_errors(&d), "{d:#?}");
    assert!(s2_loaded(&f), "the sheet next to the parent was not loaded");
    let _ = std::fs::remove_dir_all(&root);
}

/// A sheet file inside the circuit's folder (a subfolder, or `sub/..` folded back) is read.
#[test]
fn a_sheet_file_in_a_subfolder_is_read() {
    let (root, top, _) = scratch("sub", &[]);
    std::fs::create_dir_all(top.join("sub")).unwrap();
    std::fs::copy(fixture("stage.bsc"), top.join("sub").join("stage.bsc")).unwrap();
    for file in ["sub/stage.bsc", "./sub/stage.bsc", "sub/../sub/stage.bsc"] {
        let mut f = parent_with(file);
        let d = hier::resolve_sheet_files(&mut f, &top, 0);
        assert!(!diag::has_errors(&d), "{file}: {d:#?}");
        assert!(s2_loaded(&f), "the sheet {file} inside the folder was not loaded");
    }
    let _ = std::fs::remove_dir_all(&root);
}

/// A sheet file outside the circuit's folder is refused and never read, however it climbs out: the file exists there.
#[test]
fn a_sheet_file_outside_the_circuit_folder_is_refused() {
    let (root, top, _) = scratch("up", &["elsewhere"]);
    std::fs::copy(fixture("stage.bsc"), root.join("stage.bsc")).unwrap();
    std::fs::create_dir_all(top.join("sub")).unwrap();
    let mut cases = vec![
        "../elsewhere/stage.bsc",
        "./../elsewhere/stage.bsc",
        "../stage.bsc",
        "../../stage.bsc",
        "../../../../../../../../../../../../stage.bsc",
        "sub/../../stage.bsc",
        "sub/../../elsewhere/stage.bsc",
    ];
    if cfg!(windows) {
        cases.push("..\\elsewhere\\stage.bsc");
        cases.push("sub\\..\\..\\stage.bsc");
    }
    for file in cases {
        let mut f = parent_with(file);
        let d = hier::resolve_sheet_files(&mut f, &top, 0);
        assert!(!s2_loaded(&f), "the sheet {file} outside the circuit's folder was read");
        assert!(s2_error(&d).is_some(), "no error for sheet file {file}: {d:#?}");
    }
    let _ = std::fs::remove_dir_all(&root);
}

/// A module in a subfolder names its own sheets relative to that subfolder: back to the circuit's folder is fine,
/// out of it is not.
#[test]
fn a_sheet_inside_a_subfolder_module_stays_inside_the_circuit_folder() {
    let (root, top, _) = scratch("nest", &["elsewhere", "top"]);
    std::fs::create_dir_all(top.join("sub")).unwrap();
    let mid = |file: &str| std::fs::read_to_string(fixture("hier_flags.bsc")).unwrap().replace("\"file\": \"stage.bsc\"", &format!("\"file\": {}", serde_json::to_string(file).unwrap()));
    // inside: sub/mid.bsc names ../stage.bsc, which is top/stage.bsc
    std::fs::write(top.join("sub").join("mid.bsc"), mid("../stage.bsc")).unwrap();
    let mut f = parent_with("sub/mid.bsc");
    let d = hier::resolve_sheet_files(&mut f, &top, 0);
    let inner = |f: &BscFile| sheet(f, "S2").and_then(|s| s.doc.as_deref()).map(s2_loaded).unwrap_or(false);
    assert!(s2_loaded(&f) && inner(&f), "a nested sheet back in the circuit's folder was not read: {d:#?}");
    // outside: sub/mid.bsc names ../../elsewhere/stage.bsc
    std::fs::write(top.join("sub").join("mid.bsc"), mid("../../elsewhere/stage.bsc")).unwrap();
    let mut f = parent_with("sub/mid.bsc");
    let d = hier::resolve_sheet_files(&mut f, &top, 0);
    assert!(s2_loaded(&f), "the module in the subfolder itself was not read");
    assert!(!inner(&f), "a nested sheet outside the circuit's folder was read");
    assert!(diag::has_errors(&d), "{d:#?}");
    let _ = std::fs::remove_dir_all(&root);
}

/// A folder inside the circuit's folder that is a link to a folder elsewhere does not let a sheet file out.
#[test]
fn a_link_out_of_the_circuit_folder_is_refused() {
    let (root, top, other) = scratch("link", &["elsewhere"]);
    let link = top.join("linked");
    assert!(link_dir(&other, &link), "the test could not make a link");
    let mut f = parent_with("linked/stage.bsc");
    let d = hier::resolve_sheet_files(&mut f, &top, 0);
    // the link itself is removed first (a junction is removed with remove_dir, never through its target)
    let _ = std::fs::remove_dir(&link);
    let _ = std::fs::remove_file(&link);
    assert!(!s2_loaded(&f), "a sheet file was read through a link that leaves the circuit's folder");
    assert!(s2_error(&d).is_some(), "{d:#?}");
    assert!(other.join("stage.bsc").exists(), "the target of the link was touched");
    let _ = std::fs::remove_dir_all(&root);
}

/// The same rule for a file that does not exist yet, i.e. what Save / Save as writes: a new sheet file inside the
/// circuit's folder is allowed and comes back as the canonical path to write; one outside the folder, or through a
/// link that leads out, is refused; a link that leads to another place inside the folder is allowed and resolves to
/// its target.
#[test]
fn a_new_sheet_file_is_saved_only_inside_the_circuit_folder() {
    let (root, top, other) = scratch("save", &[]);
    std::fs::create_dir_all(top.join("sub")).unwrap();
    let link = top.join("linked");
    assert!(link_dir(&other, &link), "the test could not make a link");
    let inside_link = top.join("inside_link");
    assert!(link_dir(&top.join("sub"), &inside_link), "the test could not make a link");
    let canon_top = top.canonicalize().unwrap();
    // a new file in the folder, in a subfolder, and through a `..` that stays inside: allowed, canonical
    assert_eq!(hier::sheet_path_inside(&top, &top.join("new.bsc")).unwrap(), canon_top.join("new.bsc"));
    assert_eq!(hier::sheet_path_inside(&top, &top.join("sub").join("new.bsc")).unwrap(), canon_top.join("sub").join("new.bsc"));
    assert_eq!(hier::sheet_path_inside(&top, &top.join("sub").join("..").join("new.bsc")).unwrap(), canon_top.join("new.bsc"));
    // a link that stays inside: allowed, and the path is the link's target, where the save lands
    assert_eq!(hier::sheet_path_inside(&top, &inside_link.join("new.bsc")).unwrap(), canon_top.join("sub").join("new.bsc"));
    // outside the folder by name, and outside through a link that leads out: refused
    for p in [other.join("new.bsc"), root.join("new.bsc")] {
        let e = hier::sheet_path_inside(&top, &p).expect_err("a file outside the folder was allowed");
        assert!(e.contains("outside"), "{}: {e}", p.display());
    }
    let e = hier::sheet_path_inside(&top, &link.join("new.bsc")).expect_err("a new file through a link out was allowed");
    assert!(e.contains("outside") && e.contains("link"), "{e}");
    // a file that already exists in the linked folder outside the circuit is refused too
    std::fs::write(other.join("old.bsc"), "{}").unwrap();
    let e = hier::sheet_path_inside(&top, &link.join("old.bsc")).expect_err("an existing file through a link out was allowed");
    assert!(e.contains("link"), "{e}");
    assert!(!other.join("new.bsc").exists(), "the path checks created a file outside the folder");
    let _ = std::fs::remove_dir(&link);
    let _ = std::fs::remove_file(&link);
    let _ = std::fs::remove_dir(&inside_link);
    let _ = std::fs::remove_file(&inside_link);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_sheet_file_with_a_root_drive_or_share_prefix_is_refused() {
    let (root, top, other) = scratch("abs", &["top", "elsewhere"]);
    let abs = other.join("stage.bsc");
    let mut cases = vec![abs.to_string_lossy().to_string(), abs.to_string_lossy().replace('\\', "/")];
    // Windows: rooted without a drive (the current drive), drive-relative, and the two local prefix forms of a
    // share-style path (no network name is used here)
    #[cfg(windows)]
    {
        let s = abs.to_string_lossy().to_string();
        if s.as_bytes().get(1) == Some(&b':') {
            cases.push(s[2..].to_string());
            cases.push(format!("{}stage.bsc", &s[..2]));
            cases.push(format!("\\\\?\\{s}"));
            cases.push(format!("\\\\.\\{s}"));
            cases.push(format!("//?/{}", s.replace('\\', "/")));
        }
    }
    for file in cases {
        let mut f = parent_with(&file);
        let d = hier::resolve_sheet_files(&mut f, &top, 0);
        assert!(!s2_loaded(&f), "sheet file {file} with a root, drive or share prefix was read");
        assert!(s2_error(&d).is_some(), "no error for sheet file {file}: {d:#?}");
    }
    let _ = std::fs::remove_dir_all(&root);
}

/// An embedded sheet that still carries a path with a drive or root does not move where its own sheets are read from:
/// they are read relative to the parent's folder, not from the folder that path names.
#[test]
fn an_embedded_sheet_with_an_absolute_file_does_not_move_its_sheets() {
    let (root, top, other) = scratch("emb", &["elsewhere"]);
    let abs = other.join("hier_flags.bsc").to_string_lossy().to_string();
    let mut f = parent_with(&abs);
    // S2 embedded: a copy of the parent circuit whose own S2 names stage.bsc, which exists only in elsewhere/
    let inner = parent_with("stage.bsc");
    f.sheets.iter_mut().find(|s| s.id == "S2").unwrap().doc = Some(Box::new(inner));
    let d = hier::resolve_sheet_files(&mut f, &top, 0);
    let nested = sheet(&f, "S2").and_then(|s| s.doc.as_deref()).map(s2_loaded).unwrap_or(false);
    assert!(!nested, "a sheet inside the embedded S2 was read from the folder of S2's absolute path: {d:#?}");
    let _ = std::fs::remove_dir_all(&root);
}

/// The circuit-file limit of the app and `bspice` (64 MB, docs and `fsx::MAX_TEXT_BYTES`).
const LIMIT: u64 = 64 * 1024 * 1024;

/// A sheet file over 64 MB is not read, even when the extra bytes are valid JSON whitespace.
#[test]
fn a_sheet_file_over_the_size_limit_is_not_read() {
    use std::io::Write;
    let (root, top, _) = scratch("big", &[]);
    let mut w = std::io::BufWriter::new(std::fs::File::create(top.join("stage.bsc")).unwrap());
    w.write_all(&std::fs::read(fixture("stage.bsc")).unwrap()).unwrap();
    let pad = vec![b' '; 1 << 20];
    for _ in 0..=LIMIT >> 20 {
        w.write_all(&pad).unwrap();
    }
    w.flush().unwrap();
    drop(w);
    assert!(std::fs::metadata(top.join("stage.bsc")).unwrap().len() > LIMIT);
    let mut f = parent_with("stage.bsc");
    let d = hier::resolve_sheet_files(&mut f, &top, 0);
    let _ = std::fs::remove_dir_all(&root);
    assert!(!s2_loaded(&f), "a sheet file over the size limit was read");
    let e = s2_error(&d).unwrap_or_else(|| panic!("no error for the oversized sheet file: {d:#?}"));
    assert!(e.message.contains("larger than 64 MB"), "{}", e.message);
}
