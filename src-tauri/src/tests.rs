//! Every Tauri command called from Rust with normal, edge and malformed input, on Tauri's mock runtime (no window,
//! no WebView2): no panics, no hangs, and errors that say what is wrong and what to do.
//!
//! The config folder (`%APPDATA%/BetterSPICE`: recent list, window state, agent token, user parts) is redirected to
//! a temporary folder for the whole test binary, so the tests never touch the owner's real settings.
use crate::{commands, desktop, import, models, report, watcher};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Once};
use std::time::{Duration, Instant};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{Listener, Manager};

static SETUP: Once = Once::new();

fn setup() {
    SETUP.call_once(|| {
        let cfg = std::env::temp_dir().join(format!("bs-tauri-cfg-{}", std::process::id()));
        std::fs::create_dir_all(&cfg).unwrap();
        // every test sets the same value before any config path is read, so the race between tests is harmless
        std::env::set_var("APPDATA", &cfg);
        // the agent token lives under the user profile on Windows: never the real one in a test
        std::env::set_var("USERPROFILE", &cfg);
        std::env::set_var("XDG_CONFIG_HOME", &cfg);
    });
}

fn app() -> tauri::App<MockRuntime> {
    setup();
    mock_builder()
        .manage(watcher::WatchState::default())
        .manage(desktop::DesktopState::default())
        .build(mock_context(noop_assets()))
        .expect("mock app")
}

fn block<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

/// A fresh scratch folder per test.
fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-tauri-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn s(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

const RC: &str = r#"{"bsc":1,"name":"rc","parts":[
  {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
  {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
  {"id":"R2","type":"res","pins":[[4,0],[0,4]],"p":{"r":1000}},
  {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"OUT","at":[4,0]}]}"#;

/* ------------------------------------------------------------ read_text / write_text / save_file */

#[test]
fn read_text_normal_bom_and_errors() {
    let d = tmp("read");
    let f = d.join("a.bsc");
    std::fs::write(&f, RC).unwrap();
    assert_eq!(block(commands::read_text(s(&f))).unwrap(), RC);

    // Notepad's UTF-8 byte-order mark is dropped so JSON.parse works
    std::fs::write(&f, [&[0xEF, 0xBB, 0xBF][..], RC.as_bytes()].concat()).unwrap();
    let t = block(commands::read_text(s(&f))).unwrap();
    assert!(t.starts_with('{'), "BOM kept: {:?}", &t[..4]);
    serde_json::from_str::<Value>(&t).unwrap();

    // non-UTF-8 text, UTF-16, binary: say which
    std::fs::write(&f, b"{\"name\":\"caf\xE9\"}").unwrap();
    let e = block(commands::read_text(s(&f))).unwrap_err();
    assert!(e.contains("not UTF-8") && e.contains("offset 12"), "{e}");
    std::fs::write(&f, [0xFF, 0xFE, b'{', 0, b'}', 0]).unwrap();
    assert!(block(commands::read_text(s(&f))).unwrap_err().contains("UTF-16"));
    std::fs::write(&f, [0x89, b'P', b'N', b'G', 0, 0, 0xFF, 0xD8]).unwrap();
    assert!(block(commands::read_text(s(&f))).unwrap_err().contains("binary"));

    // missing file, a folder, an empty path
    let e = block(commands::read_text(s(&d.join("missing.bsc")))).unwrap_err();
    assert!(e.contains("does not exist"), "{e}");
    let e = block(commands::read_text(s(&d))).unwrap_err();
    assert!(e.contains("is a folder"), "{e}");
    assert!(block(commands::read_text(String::new())).is_err());
    // characters Windows forbids in names
    assert!(block(commands::read_text(s(&d.join("a?*.bsc")))).is_err());

    // an empty file is valid text (the UI reports the JSON error)
    std::fs::write(&f, "").unwrap();
    assert_eq!(block(commands::read_text(s(&f))).unwrap(), "");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn read_and_write_text_touch_only_the_apps_own_kinds_of_file() {
    let a = app();
    let h = a.handle().clone();
    let d = tmp("kinds");
    for name in ["notes.txt", "secret", "id_rsa", "x.exe", "x.bsc.txt", "x.bat"] {
        let f = d.join(name);
        std::fs::write(&f, "text").unwrap();
        let e = block(commands::read_text(s(&f))).unwrap_err();
        assert!(e.contains("only reads its own files"), "{name}: {e}");
        let e = block(commands::write_text(h.clone(), s(&f), "x".into())).unwrap_err();
        assert!(e.contains("only writes its own files"), "{name}: {e}");
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "text", "{name} was written");
    }
    // a circuit may be a .json (the Open dialog offers both) and is read, not written, as one; case does not matter
    let j = d.join("c.JSON");
    std::fs::write(&j, RC).unwrap();
    assert_eq!(block(commands::read_text(s(&j))).unwrap(), RC);
    assert!(block(commands::write_text(h.clone(), s(&j), "{}".into())).is_err());
    for ext in ["bsc", "BSC", "bspart", "bssym"] {
        let f = d.join(format!("p.{ext}"));
        block(commands::write_text(h.clone(), s(&f), RC.into())).unwrap();
        assert_eq!(block(commands::read_text(s(&f))).unwrap(), RC);
    }
    let _ = std::fs::remove_dir_all(&d);
}

/// Module files (a sheet's `file`) are read and written only inside the folder of their circuit: a path with a root,
/// one that climbs out with `..`, and one through a link are refused before any read or write. A link that stays inside
/// the folder is followed, and the read and the write use the file it leads to.
#[test]
fn module_files_are_read_and_written_only_inside_the_circuit_folder() {
    let a = app();
    let h = a.handle().clone();
    let root = tmp("sheetfiles");
    let (top, other) = (root.join("top"), root.join("elsewhere"));
    std::fs::create_dir_all(top.join("sub")).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    let circuit = s(&top.join("top.bsc"));
    std::fs::write(top.join("sub").join("m.bsc"), RC).unwrap();
    std::fs::write(root.join("outside.bsc"), "outside").unwrap();
    std::fs::write(other.join("o.bsc"), "other").unwrap();
    // inside: read, write, and a new file in a subfolder
    assert_eq!(block(commands::read_sheet_text(circuit.clone(), "sub/m.bsc".into())).unwrap(), RC);
    block(commands::write_sheet_text(h.clone(), circuit.clone(), "sub/m.bsc".into(), "{}".into())).unwrap();
    block(commands::write_sheet_text(h.clone(), circuit.clone(), "sub/new.bsc".into(), RC.into())).unwrap();
    assert_eq!(std::fs::read_to_string(top.join("sub").join("new.bsc")).unwrap(), RC);
    // a link inside the folder is allowed and followed: a file reached through it is read and written at its real place
    let inside = top.join("inside");
    #[cfg(unix)]
    let inside_made = std::os::unix::fs::symlink(top.join("sub"), &inside).is_ok();
    #[cfg(windows)]
    let inside_made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&inside).arg(top.join("sub")).output().map(|o| o.status.success()).unwrap_or(false);
    #[cfg(not(any(unix, windows)))]
    let inside_made = false;
    assert!(inside_made, "the test could not make a link inside the folder");
    assert_eq!(block(commands::read_sheet_text(circuit.clone(), "inside/m.bsc".into())).unwrap(), "{}");
    block(commands::write_sheet_text(h.clone(), circuit.clone(), "inside/m.bsc".into(), RC.into())).unwrap();
    assert_eq!(std::fs::read_to_string(top.join("sub").join("m.bsc")).unwrap(), RC, "an inside link did not write to its target");
    block(commands::write_sheet_text(h.clone(), circuit.clone(), "inside/n.bsc".into(), RC.into())).unwrap();
    assert_eq!(std::fs::read_to_string(top.join("sub").join("n.bsc")).unwrap(), RC, "a new file through an inside link did not reach its target");
    let _ = std::fs::remove_dir(&inside);
    let _ = std::fs::remove_file(&inside);
    // out: climbing, an absolute path, and a link
    let abs = s(&root.join("outside.bsc"));
    let mut bad = vec!["../outside.bsc".to_string(), "../../outside.bsc".into(), "sub/../../outside.bsc".into(), "../elsewhere/o.bsc".into(), abs];
    let link = top.join("linked");
    #[cfg(unix)]
    let made = std::os::unix::fs::symlink(&other, &link).is_ok();
    #[cfg(windows)]
    let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&other).output().map(|o| o.status.success()).unwrap_or(false);
    #[cfg(not(any(unix, windows)))]
    let made = false;
    assert!(made, "the test could not make a link");
    bad.push("linked/o.bsc".into());
    bad.push("linked/new.bsc".into());
    for f in &bad {
        assert!(block(commands::read_sheet_text(circuit.clone(), f.clone())).is_err(), "{f} was read");
        assert!(block(commands::write_sheet_text(h.clone(), circuit.clone(), f.clone(), "x".into())).is_err(), "{f} was written");
    }
    // a file that exists through a link out is refused for writing too, and is left as it was
    assert!(block(commands::write_sheet_text(h.clone(), circuit.clone(), "linked/o.bsc".into(), "x".into())).is_err(), "an existing file through a link out was written");
    assert_eq!(std::fs::read_to_string(other.join("o.bsc")).unwrap(), "other", "the target of the link was written");
    let _ = std::fs::remove_dir(&link);
    let _ = std::fs::remove_file(&link);
    assert_eq!(std::fs::read_to_string(root.join("outside.bsc")).unwrap(), "outside");
    assert_eq!(std::fs::read_to_string(other.join("o.bsc")).unwrap(), "other");
    assert!(!other.join("new.bsc").exists(), "a file was written through the link");
    let _ = std::fs::remove_dir_all(&root);
}

/// A call on its own thread with a limit on the wait: how long it took and its result. A call that never returns fails
/// the test with a message instead of hanging it.
fn within<R: Send + 'static>(what: &str, limit: Duration, f: impl FnOnce() -> R + Send + 'static) -> (Duration, R) {
    let (tx, rx) = std::sync::mpsc::channel();
    let _joiner = std::thread::spawn(move || {
        let t0 = Instant::now();
        let r = f();
        let _ = tx.send((t0.elapsed(), r));
    });
    rx.recv_timeout(limit).unwrap_or_else(|_| panic!("{what} did not answer within {limit:?}"))
}

/// `read_text` under [`within`].
fn read_text_within(path: &Path, limit: Duration) -> (Duration, Result<String, String>) {
    let p = path.to_path_buf();
    within(&format!("read_text({})", path.display()), limit, move || block(commands::read_text(s(&p))))
}

/// A file over the 64 MB text limit is refused from its folder entry, before anything is read.
/// The old check was a refusal under 1 s for a 64 MB file, which a 64 MB read also passes on this disk: it could not
/// tell a read from no read. Here the same 72 MB file is read once for the comparison (`t_read`), the refusal must be
/// at least four times faster, and with the file held open without read sharing the refusal must still name its size: a
/// read-then-check path takes as long as the read and cannot answer at all while the file is held. The size in the
/// message is the file's real size, so a wrong length (a unit slip, another file's size) fails, and one byte over the
/// limit is refused while the limit itself is not.
#[test]
fn read_text_refuses_huge_files_without_reading_them() {
    let d = tmp("huge");
    let over = d.join("disk.bsc");
    // sparse: set_len reserves the size, not the bytes; 8 MB over the limit so a wrong length shows in the message
    let over_len = bs_cli::fsx::MAX_TEXT_BYTES + 8 * 1024 * 1024;
    std::fs::File::create(&over).unwrap().set_len(over_len).unwrap();
    // the bytes a reading path would cross, measured here: one real read of the same file
    let t0 = Instant::now();
    let bytes = std::fs::read(&over).unwrap();
    let t_read = t0.elapsed();
    assert_eq!(bytes.len() as u64, over_len, "the comparison read is the whole file");
    drop(bytes);
    let want = format!("{:.0} MB", over_len as f64 / 1048576.0);

    let refused = |p: &Path| -> (Duration, String) {
        match read_text_within(p, Duration::from_secs(10)) {
            (_, Ok(t)) => panic!("{} was read ({} bytes), not refused for its size", p.display(), t.len()),
            (dt, Err(e)) => (dt, e),
        }
    };
    let (mut t_check, e) = refused(&over);
    assert!(e.contains("too large"), "{e}");
    assert!(e.contains(&want), "the check names the file's real size ({want}): {e}");
    // the check is the folder entry's size, not a read: the best of three, so one scheduling pause cannot look like one
    t_check = t_check.min(refused(&over).0).min(refused(&over).0);
    assert!(t_check * 4 < t_read, "the size check took {t_check:?} and a read of the same {over_len} bytes took {t_read:?}: the check reads the file");
    eprintln!("huge file: {over_len} bytes, a real read {t_read:?}, the refusal {t_check:?}");

    // the same file held open with no read sharing: its folder entry still gives the size, a read cannot open it.
    // A check that opens the file answers "locked", not "too large".
    let held_path = d.join("held.bsc");
    #[cfg(windows)]
    let held = {
        use std::os::windows::fs::OpenOptionsExt;
        // created by the handle itself and shared with nobody, so no other program can be holding it first
        let f = std::fs::OpenOptions::new().write(true).create_new(true).share_mode(0).open(&held_path).unwrap();
        f.set_len(over_len).unwrap();
        f
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::File::create(&held_path).unwrap().set_len(over_len).unwrap();
        std::fs::set_permissions(&held_path, std::fs::Permissions::from_mode(0o000)).unwrap();
    }
    #[cfg(windows)]
    assert!(std::fs::read(&held_path).is_err(), "the test could not keep the file unreadable");
    let (_, e) = refused(&held_path);
    assert!(e.contains(&want) && !e.contains("locked") && !e.contains("another program"), "the size check opened the held file: {e}");
    #[cfg(windows)]
    drop(held);

    // the limit is exact: one byte over is refused, the limit itself is not
    let edge = d.join("edge.bsc");
    std::fs::File::create(&edge).unwrap().set_len(bs_cli::fsx::MAX_TEXT_BYTES + 1).unwrap();
    let (_, e) = refused(&edge);
    assert!(e.contains("64 MB"), "{e}");
    assert!(bs_cli::fsx::size_ok(Path::new("limit.bsc"), bs_cli::fsx::MAX_TEXT_BYTES).is_ok(), "a file at the limit is refused for its size");
    assert!(bs_cli::fsx::size_ok(Path::new("limit.bsc"), bs_cli::fsx::MAX_TEXT_BYTES + 1).is_err(), "a file one byte over the limit is not refused");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn write_text_is_atomic_and_explains_failures() {
    let a = app();
    let h = a.handle().clone();
    let d = tmp("write");
    let f = d.join("w.bsc");
    block(commands::write_text(h.clone(), s(&f), RC.into())).unwrap();
    assert_eq!(std::fs::read_to_string(&f).unwrap(), RC);
    // overwrite: no staging file left behind
    block(commands::write_text(h.clone(), s(&f), "{}".into())).unwrap();
    assert_eq!(std::fs::read_to_string(&f).unwrap(), "{}");
    let left: Vec<_> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    assert_eq!(left, vec!["w.bsc".to_string()], "staging files left: {left:?}");
    // unicode names and text
    let u = d.join("Ω-фильтр µ.bsc");
    block(commands::write_text(h.clone(), s(&u), "{\"name\":\"Ω\"}".into())).unwrap();
    assert_eq!(block(commands::read_text(s(&u))).unwrap(), "{\"name\":\"Ω\"}");

    let e = block(commands::write_text(h.clone(), s(&d.join("no/such/dir/x.bsc")), "x".into())).unwrap_err();
    assert!(e.contains("does not exist"), "{e}");
    let e = block(commands::write_text(h.clone(), s(&d), "x".into())).unwrap_err();
    assert!(e.contains("is a folder"), "{e}");

    // a read-only file is not replaced behind the user's back
    let ro = d.join("ro.bsc");
    std::fs::write(&ro, "old").unwrap();
    let mut perm = std::fs::metadata(&ro).unwrap().permissions();
    perm.set_readonly(true);
    std::fs::set_permissions(&ro, perm.clone()).unwrap();
    let e = block(commands::write_text(h.clone(), s(&ro), "new".into())).unwrap_err();
    assert!(e.contains("read-only"), "{e}");
    assert_eq!(std::fs::read_to_string(&ro).unwrap(), "old");
    #[allow(clippy::permissions_set_readonly_false)]
    perm.set_readonly(false);
    std::fs::set_permissions(&ro, perm).unwrap();
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn write_text_to_a_file_open_in_another_program_still_saves() {
    // Excel-style exclusive handles are rare; editors keep the file open with read sharing. The replace then fails
    // (no delete sharing) and the fallback writes in place.
    let a = app();
    let d = tmp("open");
    let f = d.join("held.bsc");
    std::fs::write(&f, "old").unwrap();
    let _held = std::fs::File::open(&f).unwrap();
    block(commands::write_text(a.handle().clone(), s(&f), "new".into())).unwrap();
    assert_eq!(std::fs::read_to_string(&f).unwrap(), "new");
    drop(_held);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn save_file_with_a_path_writes_and_goes_on_the_recent_list() {
    let a = app();
    let h = a.handle().clone();
    let d = tmp("save");
    let f = d.join("saved.bsc");
    let got = block(commands::save_file(h.clone(), RC.into(), Some(s(&f)), None, None, None)).unwrap();
    assert_eq!(got.as_deref(), Some(s(&f).as_str()));
    let rec = block(desktop::recent_files(h.clone())).unwrap();
    assert!(rec.iter().any(|r| r.name == "saved.bsc"), "{rec:?}");
    // a .bspart is saved but stays off the circuit list
    let p = d.join("x.bspart");
    block(commands::save_file(h.clone(), "{}".into(), Some(s(&p)), None, None, None)).unwrap();
    assert!(!block(desktop::recent_files(h.clone())).unwrap().iter().any(|r| r.name == "x.bspart"));
    let e = block(commands::save_file(h, "x".into(), Some(s(&d.join("nope/x.bsc"))), None, None, None)).unwrap_err();
    assert!(e.contains("does not exist"), "{e}");
    let _ = std::fs::remove_dir_all(&d);
}

/* ------------------------------------------------------------ folders and files */

#[test]
fn list_dir_and_remove_file_edges() {
    // list_dir lists only the user parts folder (the test's APPDATA is a scratch folder), and only parts and symbols
    let d = PathBuf::from(block(commands::user_parts_dir()).unwrap());
    let _ = std::fs::remove_dir_all(&d);
    let d = PathBuf::from(block(commands::user_parts_dir()).unwrap());
    std::fs::write(d.join("b.bspart"), "{}").unwrap();
    std::fs::write(d.join("A.bssym"), "{}").unwrap();
    std::fs::write(d.join("notes.txt"), "x").unwrap();
    std::fs::create_dir(d.join("sub")).unwrap();
    assert_eq!(block(commands::list_dir(s(&d))).unwrap(), vec!["A.bssym", "b.bspart"]);
    // the same folder spelled another way still passes; any other folder, existing or not, does not
    assert_eq!(block(commands::list_dir(s(&d.join("sub").join("..")))).unwrap(), vec!["A.bssym", "b.bspart"]);
    for other in [d.join("sub"), d.parent().unwrap().to_path_buf(), std::env::temp_dir(), d.join("missing")] {
        let e = block(commands::list_dir(s(&other))).unwrap_err();
        assert!(e.contains("not the parts folder"), "{other:?}: {e}");
    }
    assert!(block(commands::list_dir(s(&d.join("b.bspart")))).is_err(), "a file is not a folder");

    block(commands::remove_file(s(&d.join("b.bspart")))).unwrap();
    block(commands::remove_file(s(&d.join("b.bspart")))).unwrap(); // already gone: same result
    assert!(block(commands::remove_file(s(&d.join("sub")))).unwrap_err().contains("folder"));
    assert!(d.join("sub").is_dir());
    std::fs::write(d.join("keep.txt"), "x").unwrap();
    assert!(block(commands::remove_file(s(&d.join("keep.txt")))).unwrap_err().contains("not a .bspart"), "only parts and symbols are deleted");
    assert!(d.join("keep.txt").is_file());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn user_parts_dir_is_created_in_the_config_folder() {
    setup();
    let p = block(commands::user_parts_dir()).unwrap();
    assert!(Path::new(&p).is_dir());
    assert!(p.contains("bs-tauri-cfg-"), "tests must not use the real %APPDATA%: {p}");
}

/* ------------------------------------------------------------ engine-backed commands */

#[test]
fn validate_handles_malformed_documents() {
    setup();
    let ok = block(commands::validate(RC.into())).unwrap();
    assert!(ok.as_array().unwrap().iter().all(|d| d["severity"] != "Error"), "{ok}");
    for bad in ["", "{", "null", "[]", "42", "\"x\"", r#"{"bsc":1}"#, r#"{"parts":"nope"}"#, r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0]]}]}"#] {
        let d = block(commands::validate(bad.into())).unwrap();
        let arr = d.as_array().unwrap_or_else(|| panic!("{bad}: {d}"));
        assert!(arr.iter().any(|x| x["severity"] == "Error"), "{bad:?} validated clean: {d}");
        assert!(arr.iter().all(|x| x["message"].as_str().is_some_and(|m| !m.is_empty())), "{bad:?}: {d}");
    }
    // a deeply nested document must not overflow the stack
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    assert!(block(commands::validate(deep)).is_ok());
}

/// A circuit document for the concurrency case: big enough that validating it is real work (a debug build walks the
/// JSON twice), and its answer names the document it validated: the id `DUP-<i>-MARKER` is used twice, so the one
/// diagnosis points back at this task's input.
fn concurrent_doc(i: usize) -> String {
    let mut parts = String::new();
    for k in 0..3000 {
        parts.push_str(&format!(r#"{{"id":"R{i}_{k}","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}},"#));
    }
    parts.push_str(&format!(r#"{{"id":"DUP-{i}-MARKER","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}},"#));
    parts.push_str(&format!(r#"{{"id":"DUP-{i}-MARKER","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}}"#));
    format!(r#"{{"bsc":1,"name":"load-{i}","parts":[{parts}]}}"#)
}

/// 32 commands started at once run at the same time, and each answers its own input.
/// The old check allowed 30 s for commands of about a millisecond: a path that ran them one after another, or dropped
/// one, passed it. Here one command of each kind is timed alone (three tries, before and after the round), the 32 are
/// timed, and the round must take under half of what the same 32 cost one after another; every reply is checked
/// against its own document or file, and the start-to-finish intervals must overlap. A path that serializes the work
/// pays the full cost; a dispatcher that starts one command after the other has no overlap; a dropped command has no
/// answer. The 30 s wait is only the hang guard: a dropped command never answers.
#[test]
fn concurrent_commands_do_not_block_each_other() {
    setup();
    let docs: Vec<String> = (0..32).step_by(2).map(concurrent_doc).collect();
    let d = tmp("concurrent");
    let mut files = Vec::new();
    let mut texts = Vec::new();
    for i in (1..32).step_by(2) {
        let text = format!(r#"{{"bsc":1,"name":"read-{i}","pad":"{}"}}"#, "x".repeat(16 * 1024));
        let f = d.join(format!("r{i}.bsc"));
        std::fs::write(&f, &text).unwrap();
        files.push(f);
        texts.push(text);
    }
    // one command of each kind, alone, under the same hang guard: three tries, the best (a single slow scheduling pause
    // must not set the bar)
    let one = |i: usize| -> Duration {
        if i % 2 == 0 {
            let doc = docs[i / 2].clone();
            within("a validate", Duration::from_secs(30), move || block(commands::validate(doc))).0
        } else {
            let f = files[i / 2].clone();
            within("a read_text", Duration::from_secs(30), move || block(commands::read_text(s(&f)))).0
        }
    };
    let best = |i: usize| (0..3).map(|_| one(i)).min().unwrap();
    let before = (best(0), best(1));
    let payloads: Vec<(usize, Option<String>, Option<PathBuf>)> =
        (0..32).map(|i| (i, (i % 2 == 0).then(|| docs[i / 2].clone()), (i % 2 == 1).then(|| files[i / 2].clone()))).collect();
    let t0 = Instant::now();
    let jobs: Vec<_> = payloads
        .into_iter()
        .map(|(i, doc, file)| {
            tauri::async_runtime::spawn(async move {
                let start = Instant::now();
                let reply = match (doc, file) {
                    (Some(doc), _) => commands::validate(doc).await,
                    (_, Some(file)) => commands::read_text(s(&file)).await.map(Value::String),
                    _ => unreachable!(),
                };
                (i, start, Instant::now(), reply)
            })
        })
        .collect();
    // the join is the hang guard: the answers come back over a channel, and 30 s without all 32 is a failure
    let (tx, rx) = std::sync::mpsc::channel();
    let _joiner = std::thread::spawn(move || {
        let mut out = Vec::with_capacity(32);
        for j in jobs {
            out.push(block(j));
        }
        let _ = tx.send(out);
    });
    let joined = rx
        .recv_timeout(Duration::from_secs(30))
        .unwrap_or_else(|_| panic!("the 32 commands did not all answer within 30 s: one was dropped, or the command path blocks"));
    let round = t0.elapsed();
    let mut spans = Vec::with_capacity(32);
    for j in joined {
        let (i, start, end, reply) = j.expect("a command task panicked");
        match reply {
            Err(e) => panic!("command {i} failed: {e}"),
            Ok(reply) if i % 2 == 0 => {
                let marker = format!("DUP-{i}-MARKER");
                let named = reply.as_array().is_some_and(|a| a.iter().any(|x| x["message"].as_str().is_some_and(|m| m.contains(&marker))));
                assert!(named, "command {i} did not validate its own document: {reply}");
            }
            Ok(reply) => assert_eq!(reply.as_str(), Some(texts[i / 2].as_str()), "command {i} did not read its own file"),
        }
        spans.push((start, end));
    }
    assert_eq!(spans.len(), 32, "a command did not answer");
    // the calibration is taken again after the round and the larger value used, so a load that changes during the test
    // cannot make a serialized path look concurrent
    let after = (best(0), best(1));
    let (cal_v, cal_r) = (before.0.max(after.0), before.1.max(after.1));
    let serial = cal_v * 16 + cal_r * 16;
    assert!(round < serial / 2, "the 32 commands took {round:?}, but one after another they cost {serial:?} (calibrated in this run: {cal_v:?} for a validate, {cal_r:?} for a read): the path serializes them");
    let mut in_flight = 0;
    for (start, _) in &spans {
        in_flight = in_flight.max(spans.iter().filter(|(s, e)| s <= start && start <= e).count());
    }
    assert!(in_flight >= 8, "at most {in_flight} of the 32 commands were running at once: they were started one after another");
    eprintln!("32 commands: {round:?} in a round, {serial:?} one after another ({cal_v:?} validate, {cal_r:?} read), up to {in_flight} at once");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn list_examples_finds_the_repository_examples() {
    setup();
    let ex = block(commands::list_examples()).unwrap();
    assert!(ex.len() > 10, "{}", ex.len());
    assert!(ex.iter().all(|e| e.path.ends_with(".bsc") && !e.name.is_empty()));
}

#[test]
fn verify_circuit_reports_bad_input_as_a_result() {
    setup();
    let v = block(commands::verify_circuit("{".into(), None)).unwrap();
    assert_eq!(v["pass"], false, "{v}");
    assert!(v["error"].as_str().is_some_and(|m| !m.is_empty()), "{v}");
    if bs_ngspice::testing::ngspice_present("the structured diagnostics of verify_circuit_reports_bad_input_as_a_result") {
        // structured diags, not Rust debug text
        assert!(v["diags"].is_array() && v["diags"][0]["code"].is_string(), "{v}");
        assert!(v["error"].as_str().unwrap().contains("not valid"), "{v}");
    }
    let v = block(commands::verify_circuit(RC.into(), Some("Z:/no/such/dir/x.bsc".into()))).unwrap();
    assert!(v.is_object(), "{v}");
}

/// The report tests one at a time: the progress of the report being built is process-wide (the app builds one at a time).
/// They run simulations, so they also take SIM_TEST_LOCK (after this one): a bs-engine run of theirs beside another test's
/// run answered that test's look at "the only run going" (packed::the_thinned_run_so_far_keeps_every_slices_extremes, LO1).
static REPORT_LOCK: Mutex<()> = Mutex::new(());
/// The agent token file is one per test process (setup's folder): the tests that read or write it take turns (LO1: the
/// token test failed 2 of 7 full runs under load when startup_commands_are_fast made a new token between its steps).
static TOKEN_LOCK: Mutex<()> = Mutex::new(());

#[test]
fn report_errors_and_output() {
    let _one = REPORT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let _sim = commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    setup();
    let e = block(report::report("{".into(), None, None, None, None, None)).unwrap_err();
    assert!(!e.is_empty());
    let d = tmp("report");
    let out = d.join("r.html");
    let html = block(report::report(RC.into(), None, Some(s(&out)), None, None, None)).unwrap();
    assert!(html.contains("<html") && out.is_file());
    let e = block(report::report(RC.into(), None, Some(s(&d.join("no/dir/r.html"))), None, None, None)).unwrap_err();
    assert!(e.contains("Cannot write the report"), "{e}");
    assert!(report::verification_status().is_ok());
    // BF-02: `out` is a report file, not any file
    let keep = d.join("keep.txt");
    std::fs::write(&keep, "mine").unwrap();
    let e = block(report::report(RC.into(), None, Some(s(&keep)), None, None, None)).unwrap_err();
    assert!(e.contains(".html"), "{e}");
    assert_eq!(std::fs::read_to_string(&keep).unwrap(), "mine");
    let _ = std::fs::remove_dir_all(&d);
}

/// File > Generate report showed nothing while the report ran its analyses (26 s for the buck example, 100 s for a
/// current-mode boost): `report_progress` follows the build step by step, and `report_cancel` stops it.
#[test]
fn report_progress_follows_the_build_and_cancel_stops_it() {
    let _one = REPORT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let _sim = commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    setup();
    // an RC whose 400-run tolerance analysis repeats a 20 ms transient: long enough to watch and cancel
    let doc = r#"{"bsc":1,"name":"slow rc","sim":{"simulate":{"stop":0.02,"maxStep":1e-6},"tol":{"base":"tran","runs":400}},"parts":[
      {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
      {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
      {"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{"c":1e-7}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,4,4]],"labels":[],"probes":[{"at":[4,0],"label":"out"}]}"#;
    assert_eq!(report::report_progress()["busy"], json!(false));
    assert!(!report::report_cancel(), "nothing to cancel");
    let opts = json!({"sections": ["summary", "tol"], "runMissing": true});
    let h = std::thread::spawn(move || block(report::report(doc.into(), None, None, None, None, Some(opts))));
    let t0 = Instant::now();
    let mut seen = vec![];
    let mut in_tol = None;
    let mut hi = 0.0f64;
    while t0.elapsed() < Duration::from_secs(120) && !h.is_finished() {
        let p = report::report_progress();
        if p["busy"] == json!(true) {
            let st = p["stage"].as_str().unwrap_or("").to_string();
            if !seen.contains(&st) {
                seen.push(st.clone());
            }
            assert!(p["fraction"].as_f64().is_some_and(|f| (0.0..=1.0).contains(&f)), "{p}");
            // the bar never falls (PB2: steps weighted by measured cost, a high-water mark)
            let f = p["fraction"].as_f64().unwrap();
            assert!(f >= hi - 1e-12, "the fraction fell from {hi} to {f}: {p}");
            hi = hi.max(f);
            if st == "Tolerance analysis" && p["runsDone"].as_u64().unwrap_or(0) > 0 {
                in_tol = Some(p.clone());
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let p = in_tol.unwrap_or_else(|| panic!("never saw the tolerance runs counted; steps seen: {seen:?}"));
    assert_eq!(p["runs"], json!(400), "{p}");
    assert!(p["steps"].as_u64().unwrap() >= 3 && p["step"].as_u64().unwrap() >= 2, "{p}");
    // D39: the bar moved through the steps before the tolerance runs: the step number and the fraction say so. The
    // polled list of stages cannot: in a release build the operating point and the transient of this RC take a few
    // milliseconds, less than the 20 ms between polls, and the run seen in the 0.7.0 check had only ["Tolerance analysis"]
    let (step, steps) = (p["step"].as_u64().unwrap() as f64, p["steps"].as_u64().unwrap() as f64);
    // the steps are weighted by their measured cost (PB2), so a cheap early step can count for little: what holds is that
    // the fraction is above zero once a step is done
    assert!(step < 2.0 || p["fraction"].as_f64().unwrap() > 0.0, "a finished step moved the bar: {p} (stages polled: {seen:?}, steps {steps})");
    assert!(report::report_cancel(), "a report is being built");
    assert_eq!(report::report_progress()["cancelling"], json!(true));
    let t1 = Instant::now();
    let r = h.join().unwrap();
    assert_eq!(r.unwrap_err(), "The report was cancelled.");
    assert!(t1.elapsed() < Duration::from_secs(20), "Cancel took {:?}", t1.elapsed());
    assert_eq!(report::report_progress()["busy"], json!(false), "the bar goes away");
    // the next report is not cancelled by the old click
    let html = block(report::report(RC.into(), None, None, None, None, None)).unwrap();
    assert!(html.contains("<html"));
}

#[test]
fn save_file_with_a_path_writes_only_the_apps_own_kinds() {
    // BF-01: a path from script is not a way to replace any document
    let a = app();
    let h = a.handle().clone();
    let d = tmp("savekinds");
    let keep = d.join("notes.txt");
    std::fs::write(&keep, "mine").unwrap();
    for name in ["notes.txt", "run.bat", "noext", "x.exe"] {
        let e = block(commands::save_file(h.clone(), "oops".into(), Some(s(&d.join(name))), None, None, None)).unwrap_err();
        assert!(e.contains("only writes its own files"), "{name}: {e}");
        assert!(!d.join(name).exists() || name == "notes.txt");
    }
    assert_eq!(std::fs::read_to_string(&keep).unwrap(), "mine");
    for name in ["a.bsc", "b.JSON", "c.bspart", "d.bssym"] {
        block(commands::save_file(h.clone(), "{}".into(), Some(s(&d.join(name))), None, None, None)).unwrap();
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn import_file_bad_input_is_a_diag() {
    setup();
    let diag = |v: Value| -> String {
        let a = v.as_array().unwrap_or_else(|| panic!("not a Diag[]: {v}"));
        a[0]["message"].as_str().unwrap().to_string()
    };
    let m = diag(block(import::import_file(None, None, None, None, None)).unwrap_err());
    assert!(m.contains("path"), "{m}");
    let m = diag(block(import::import_file(Some("Z:/no/such/board.kicad_sch".into()), None, None, None, None)).unwrap_err());
    assert!(m.contains("Cannot read"), "{m}");
    // BF-07: an existing file of another kind is not read at all
    let m = diag(block(import::import_file(Some(std::env::current_exe().unwrap().to_string_lossy().into_owned()), None, None, None, None)).unwrap_err());
    assert!(m.contains("not a schematic file"), "{m}");
    for (name, bytes) in [("x.kicad_sch", vec![]), ("x.zip", b"PK\x03\x04garbage".to_vec()), ("x.epro", vec![0xFF; 1000]), ("x.kicad_sch", b"(kicad_sch (version".to_vec()), ("x.txt", b"hello".to_vec())] {
        let r = block(import::import_file(None, Some(name.into()), Some(bytes), None, Some(json!({"flat": "yes"}))));
        if let Err(v) = r {
            assert!(!diag(v).is_empty(), "{name}");
        }
    }
}

#[test]
fn accurate_mode_commands_reject_malformed_input() {
    setup();
    assert!(block(models::needs_accurate("{".into())).is_err() || !block(models::needs_accurate("{".into())).unwrap());
    assert!(!block(models::needs_accurate(RC.into())).unwrap());
    let r = block(models::simulate_accurate("{".into(), "op".into(), None, None));
    assert!(r.is_err());
    let r = block(models::simulate_accurate(RC.into(), "bogus".into(), Some(json!({"stop": "x"})), Some("Z:/nope".into())));
    let e = r.expect_err("an unknown analysis is refused");
    assert_eq!(e[0]["code"], "E_PARAM", "{e}");
    assert!(e[0]["message"].as_str().unwrap().contains("Unknown analysis `bogus`"), "{e}");
    // a vendor-model part whose model file is missing: the error names the part and the file
    let missing = r#"{"bsc":1,"name":"m","parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},
      {"id":"U1","type":"subckt","pins":[[0,0],[8,0],[0,4],[0,4]],"p":{"model":"BUF","lib":"no-such-model.lib","pinmap":[0,1,2,3]}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[]}"#;
    assert!(block(models::needs_accurate(missing.into())).unwrap());
    let e = block(models::simulate_accurate(missing.into(), "op".into(), None, Some(s(&std::env::temp_dir())))).unwrap_err();
    assert!(e.to_string().contains("no-such-model.lib"), "{e}");
    // the desktop `simulate` path (accurate.rs) says the same
    let e = crate::accurate::simulate(missing, "op", &json!({}), &std::env::temp_dir()).unwrap_err();
    assert!(e.to_string().contains("no-such-model.lib"), "{e}");
}

/* ------------------------------------------------------------ desktop: recent, open requests, close */

#[test]
fn recent_list_dedupes_caps_and_survives_damage() {
    let a = app();
    let h = a.handle().clone();
    let d = tmp("recent");
    let e = block(desktop::add_recent(h.clone(), s(&d.join("missing.bsc")))).unwrap_err();
    assert!(e.contains("not a file"), "{e}");
    for i in 0..14 {
        let f = d.join(format!("c{i}.bsc"));
        std::fs::write(&f, "{}").unwrap();
        block(desktop::add_recent(h.clone(), s(&f))).unwrap();
    }
    // the same file in another case goes to the top once
    // (only where the file system folds case; on Linux the upper-case path is another, missing file, so the same path is added again)
    let upper = s(&d.join("c3.bsc")).to_uppercase().replace(".BSC", ".bsc");
    let again = if std::path::Path::new(&upper).is_file() { upper } else { s(&d.join("c3.bsc")) };
    block(desktop::add_recent(h.clone(), again)).unwrap();
    let rec = block(desktop::recent_files(h.clone())).unwrap();
    assert!(rec.len() <= 10, "{}", rec.len());
    assert_eq!(rec.iter().filter(|r| r.name.eq_ignore_ascii_case("c3.bsc")).count(), 1, "{rec:?}");
    // deleted files drop out of the list
    std::fs::remove_file(d.join("c13.bsc")).unwrap();
    assert!(!block(desktop::recent_files(h.clone())).unwrap().iter().any(|r| r.name == "c13.bsc"));
    block(desktop::clear_recent(h.clone())).unwrap();
    assert!(block(desktop::recent_files(h)).unwrap().is_empty());

    // a damaged list file is set aside, not silently overwritten
    let bad = d.join("recent.json");
    std::fs::write(&bad, "[{\"path\": 12").unwrap();
    assert!(desktop::parse_recent(&bad).is_empty());
    assert!(d.join("recent.json.bad").is_file());
    assert!(desktop::parse_recent(&d.join("none.json")).is_empty());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn second_launch_files_wait_until_the_window_is_ready() {
    let a = app();
    let h = a.handle().clone();
    let d = tmp("second");
    std::fs::write(d.join("x.bsc"), "{}").unwrap();
    std::fs::write(d.join("y.BSC"), "{}").unwrap();
    let got = Arc::new(Mutex::new(Vec::<String>::new()));
    let g = got.clone();
    h.listen("app://open-files", move |e| g.lock().unwrap().push(e.payload().to_string()));

    // the window is still loading: the file must not be sent into the void
    desktop::on_second_instance(&h, vec!["betterspice.exe".into(), "x.bsc".into()], s(&d));
    assert!(got.lock().unwrap().is_empty());
    let st = h.state::<desktop::DesktopState>();
    let first = desktop::take_open_requests(st.clone());
    assert_eq!(first.len(), 1, "{first:?}");
    assert!(first[0].ends_with("x.bsc"));

    // now it listens: later launches arrive as an event, upper-case extensions included
    desktop::on_second_instance(&h, vec!["betterspice.exe".into(), s(&d.join("y.BSC")), "--flag".into(), "nope.bsc".into()], s(&d));
    let t0 = Instant::now();
    while got.lock().unwrap().is_empty() && t0.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(10));
    }
    let ev = got.lock().unwrap().clone();
    assert_eq!(ev.len(), 1, "{ev:?}");
    assert!(ev[0].contains("y.BSC") && !ev[0].contains("nope"), "{ev:?}");
    assert!(desktop::take_open_requests(st).is_empty());
    // no files: nothing sent
    desktop::on_second_instance(&h, vec!["betterspice.exe".into()], s(&d));
    // the page reloads: files queue again until the new page collects them
    crate::agent_api::agent_emit(h.clone(), "bridge.closed".into(), json!({}));
    desktop::on_second_instance(&h, vec!["betterspice.exe".into(), "x.bsc".into()], s(&d));
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(got.lock().unwrap().len(), 1, "sent to an unloading page");
    assert_eq!(desktop::take_open_requests(h.state::<desktop::DesktopState>()).len(), 1);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn close_asks_only_with_unsaved_work() {
    let a = app();
    let h = a.handle().clone();
    let st = h.state::<desktop::DesktopState>();
    assert_eq!(desktop::close_prompt(&st), None);
    desktop::set_dirty(st.clone(), true, None);
    assert_eq!(desktop::close_prompt(&st).as_deref(), Some("The circuit has unsaved changes."));
    desktop::set_dirty(st.clone(), true, Some(vec!["a.bsc".into()]));
    assert_eq!(desktop::close_prompt(&st).as_deref(), Some("a.bsc has unsaved changes."));
    desktop::set_dirty(st.clone(), true, Some(vec!["a.bsc".into(), "b.bsc".into()]));
    assert!(desktop::close_prompt(&st).unwrap().starts_with("2 circuits"));
    desktop::set_dirty(st.clone(), false, Some(vec![]));
    assert_eq!(desktop::close_prompt(&st), None);
    // after the user chose Save / Don't save, the close goes through even if a tab is still dirty
    desktop::set_dirty(st.clone(), true, None);
    desktop::close_now(h.clone(), st.clone());
    assert_eq!(desktop::close_prompt(&st), None);
}

/// 2026-11-08: the token now lives outside AppData (a packaged app such as Claude sees a private copy of AppData). The
/// app takes the token an older version left in the settings folder, writes it to the shared place and keeps the old
/// file equal, and a client reads the same token from either.
#[test]
fn the_agent_token_is_shared_outside_appdata_and_kept_in_the_old_place() {
    let _tok = TOKEN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    setup();
    let new = bs_cli::hub::token_path();
    let old = bs_cli::hub::config_dir().join("agent-token");
    assert!(new.to_string_lossy().contains("bs-tauri-cfg-"), "tests must not touch the real token: {}", new.display());
    if cfg!(windows) {
        assert!(new.ends_with(".bspice/agent-token") || new.ends_with(".bspice\\agent-token"), "{}", new.display());
    }
    let _ = std::fs::remove_file(&new);
    std::fs::create_dir_all(old.parent().unwrap()).unwrap();
    std::fs::write(&old, "0123456789abcdef0123456789abcdef").unwrap();
    private_file(&old); // a file others could read is not trusted (Linux, macOS)
    let (t, p) = bs_cli::hub::load_or_create_token().unwrap();
    assert_eq!(t, "0123456789abcdef0123456789abcdef", "the older version's token is kept");
    assert_eq!(p, new);
    assert_eq!(std::fs::read_to_string(&new).unwrap().trim(), t);
    assert_eq!(bs_cli::hub::read_token().as_deref(), Some(t.as_str()));
    if new != old {
        // the shared file wins over a different old one, which is brought in line for older clients
        std::fs::write(&old, "ffffffffffffffffffffffffffffffff").unwrap();
        private_file(&old);
        let (t2, _) = bs_cli::hub::load_or_create_token().unwrap();
        assert_eq!(t2, t);
        assert_eq!(std::fs::read_to_string(&old).unwrap().trim(), t);
    }
}

fn private_file(p: &std::path::Path) {
    #[cfg(unix)]
    std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    #[cfg(not(unix))]
    let _ = p;
}

/// What the window waits for at startup on the Rust side, timed: the app's setup work (token, control API listen,
/// queued files) and the first commands the page calls (app_info, recent_files, take_open_requests, list_examples).
#[test]
fn startup_commands_are_fast() {
    let _tok = TOKEN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let a = app();
    let h = a.handle().clone();
    let t = Instant::now();
    let (tok, _) = bs_cli::hub::load_or_create_token().unwrap();
    let hub = bs_cli::hub::Hub::new(tok, None, false, "t");
    hub.listen(47997).unwrap();
    let setup = t.elapsed();
    let t = Instant::now();
    let _ = block(desktop::app_info(h.clone()));
    let info = t.elapsed();
    let t = Instant::now();
    let _ = block(desktop::recent_files(h.clone()));
    let _ = desktop::take_open_requests(h.state::<desktop::DesktopState>());
    let small = t.elapsed();
    let t = Instant::now();
    let ex = block(commands::list_examples()).unwrap();
    let examples = t.elapsed();
    eprintln!("startup ({} build): setup {setup:?}, app_info {info:?}, recent+open requests {small:?}, list_examples ({} files) {examples:?}", if cfg!(debug_assertions) { "debug" } else { "release" }, ex.len());
    assert!(setup + info + small < Duration::from_secs(2));
    assert!(examples < Duration::from_secs(10));
}

/// What large IPC payloads cost on the Rust side (serialising the command's return value to the JSON the webview
/// parses): a big board (the `big_board` line of the git-ignored local-tests.txt) through read_text and a long transient result through simulate.
/// `cargo test --release -p betterspice ipc_payload_costs -- --ignored --nocapture`
#[test]
#[ignore]
fn ipc_payload_costs() {
    setup();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let local = std::fs::read_to_string(root.join("local-tests.txt")).unwrap_or_default();
    let board = std::path::PathBuf::from(local.lines().filter_map(|l| l.split_once('=')).find(|(k, _)| k.trim() == "big_board").map(|(_, v)| v.trim()).unwrap_or(""));
    if board.is_file() {
        let t = Instant::now();
        let text = block(commands::read_text(s(&board))).unwrap();
        let read = t.elapsed();
        let t = Instant::now();
        let ipc = serde_json::to_string(&text).unwrap();
        let ser = t.elapsed();
        let t = Instant::now();
        let back: String = serde_json::from_str(&ipc).unwrap();
        let de = t.elapsed();
        assert_eq!(back.len(), text.len());
        eprintln!("big board: {} kB text, read_text {read:?}, IPC serialise {ser:?} ({} kB), parse back {de:?}", text.len() / 1024, ipc.len() / 1024);
    }
    let buck = root.join("examples/switching-converters/buck-12v-to-5v.bsc");
    let json = std::fs::read_to_string(&buck).unwrap();
    let t = Instant::now();
    let r = bs_cli::sim::simulate_in(&json, Some(&buck), "tran", &json!({})).unwrap();
    let sim = t.elapsed();
    let t = Instant::now();
    let ipc = serde_json::to_string(&r).unwrap();
    let ser = t.elapsed();
    let pts = r["t"].as_array().map(|a| a.len()).unwrap_or(0);
    let ns = r["series"].as_array().map(|a| a.len()).unwrap_or(0);
    eprintln!("buck tran: {pts} points x {ns} series, simulate {sim:?}, IPC JSON {:.1} MB serialised in {ser:?} ({:.1} bytes per number; f64 binary would be {:.1} MB)", ipc.len() as f64 / 1048576.0, ipc.len() as f64 / (pts * (ns + 1)) as f64, (pts * (ns + 1) * 8) as f64 / 1048576.0);
    std::fs::write(std::env::temp_dir().join("bs-ipc-buck.json"), &ipc).unwrap();
    let t = Instant::now();
    let packed = crate::packed::pack(&r);
    let pk = t.elapsed();
    eprintln!("buck tran packed (simulate_packed): {:.1} MB in {pk:?} (JSON: {:.1} MB in {ser:?})", packed.len() as f64 / 1048576.0, ipc.len() as f64 / 1048576.0);
    assert_eq!(crate::packed::unpack(&packed).unwrap(), r, "packed result differs");
    std::fs::write(std::env::temp_dir().join("bs-ipc-buck.bsp"), packed).unwrap();
}

#[test]
fn app_info_and_agent_commands_without_a_hub() {
    let a = app();
    let v = block(desktop::app_info(a.handle().clone()));
    for k in ["app", "version", "engine", "ngspice", "os", "configDir", "controlApi"] {
        assert!(!v[k].is_null(), "{k} missing: {v}");
    }
    // the control API never started in tests: replies and events are dropped, status says why
    crate::agent_api::agent_reply(1, Some(json!(1)), None);
    crate::agent_api::agent_emit(a.handle().clone(), "bridge.ready".into(), json!({}));
    // not started in tests: "starting" (null), never reported as listening
    assert_ne!(crate::agent_api::agent_info()["listening"], true);
}

/* ------------------------------------------------------------ file watcher */

#[test]
fn watcher_reports_external_writes_but_not_our_own() {
    let a = app();
    let h = a.handle().clone();
    let d = tmp("watch");
    let f = d.join("w.bsc");
    std::fs::write(&f, "{\"v\":0}").unwrap();
    let got = Arc::new(Mutex::new(Vec::<Value>::new()));
    let g = got.clone();
    h.listen("file://changed", move |e| g.lock().unwrap().push(serde_json::from_str(e.payload()).unwrap()));
    let st = h.state::<watcher::WatchState>();
    assert!(watcher::watch_file(h.clone(), st.clone(), s(&d.join("missing.bsc"))).unwrap_err().contains("does not exist"));
    watcher::watch_file(h.clone(), st.clone(), s(&f)).unwrap();
    std::thread::sleep(Duration::from_millis(200));

    // our own save: no echo
    block(commands::write_text(h.clone(), s(&f), "{\"v\":1}".into())).unwrap();
    std::thread::sleep(Duration::from_millis(600));
    assert!(got.lock().unwrap().is_empty(), "own write echoed: {:?}", got.lock().unwrap());

    // an agent edits the file: one event with the new text and the plain path
    std::fs::write(&f, "{\"v\":2}").unwrap();
    let t0 = Instant::now();
    while got.lock().unwrap().is_empty() && t0.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let ev = got.lock().unwrap().clone();
    assert!(!ev.is_empty(), "external write not reported");
    assert_eq!(ev.last().unwrap()["text"], "{\"v\":2}");
    assert!(!ev[0]["path"].as_str().unwrap().starts_with(r"\\?\"), "{ev:?}");
    // an external write the window cannot read back: an error event (and a log line), not silence
    let errs = Arc::new(Mutex::new(Vec::<Value>::new()));
    let e2 = errs.clone();
    h.listen("file://error", move |e| e2.lock().unwrap().push(serde_json::from_str(e.payload()).unwrap()));
    std::fs::write(&f, b"{\"name\":\"caf\xE9\"}").unwrap();
    let t0 = Instant::now();
    while errs.lock().unwrap().is_empty() && t0.elapsed() < Duration::from_secs(6) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let ev = errs.lock().unwrap().clone();
    assert!(!ev.is_empty() && ev[0]["message"].as_str().unwrap().contains("UTF-8"), "{ev:?}");
    assert!(std::fs::read_to_string(desktop::log_path()).unwrap_or_default().contains("cannot be reloaded"));
    assert!(watcher::unwatch_file(st.clone()).is_some());
    assert!(watcher::unwatch_file(st).is_none());
    let _ = std::fs::remove_dir_all(&d);
}

/* ------------------------------------------------------------ webview security settings */

/// The window's security settings a test can see: one capability for the main window with a narrow permission list,
/// and a page policy that keeps inline and remote script out.
#[test]
fn the_webview_security_settings_are_pinned() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let cap: Value = serde_json::from_str(&std::fs::read_to_string(root.join("capabilities/default.json")).unwrap()).unwrap();
    assert_eq!(cap["windows"], json!(["main"]), "the capability applies to more than the main window: {cap}");
    let allowed = ["core:default", "core:event:default", "core:window:default", "dialog:default", "core:webview:allow-set-webview-zoom"];
    let perms = cap["permissions"].as_array().expect("a permission list");
    for p in perms {
        let p = p.as_str().unwrap_or("");
        assert!(allowed.contains(&p), "a permission outside the pinned list: {p}");
    }
    assert_eq!(perms.len(), allowed.len(), "the permission list changed: {perms:?}");
    let conf: Value = serde_json::from_str(&std::fs::read_to_string(root.join("tauri.conf.json")).unwrap()).unwrap();
    let sec = &conf["app"]["security"];
    assert!(sec["devCsp"].is_null(), "a development policy replaces the release one: {sec}");
    let csp = sec["csp"].as_str().expect("a page policy");
    for needed in ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'none'"] {
        assert!(csp.contains(needed), "the page policy lost {needed}: {csp}");
    }
    assert!(!csp.contains("'unsafe-eval'") && !csp.contains("connect-src *"), "the page policy allows inline script or any address: {csp}");
    // no blob: scripts, in the app or the web app: the Faust tab loads libfaust and faustwasm's AudioWorklet module from
    // the app's own files (ui/src/faust/libfaust.ts, player.ts), not from blob: URLs
    let script = csp.split(';').map(str::trim).find(|d| d.starts_with("script-src")).unwrap_or("");
    assert_eq!(script, "script-src 'self' 'wasm-unsafe-eval'", "the script policy changed: {csp}");
    let web = std::fs::read_to_string(root.join("../web/_headers")).unwrap();
    let web_csp = web.lines().map(str::trim).find(|l| l.starts_with("Content-Security-Policy:")).expect("a web page policy");
    let web_script = web_csp.trim_start_matches("Content-Security-Policy:").split(';').map(str::trim).find(|d| d.starts_with("script-src")).unwrap_or("");
    assert_eq!(web_script, "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com", "the web script policy changed: {web_csp}");
}

/// The Faust tab's live input (ui/src/faust/live.ts): the main window may use the microphone and nothing else is
/// granted; the Mac app declares why it asks (macOS refuses an app that records without a usage string) and holds the
/// audio-input entitlement (the hardened runtime refuses the input without it, without asking); the web app's
/// permissions policy lets its own pages, and no other, ask for the microphone.
#[test]
fn only_the_main_window_may_use_the_microphone() {
    use tauri::webview::{PermissionKind, PermissionResponse};
    assert_eq!(crate::permission_for("main", PermissionKind::Microphone), PermissionResponse::Allow);
    for (label, kind) in [("main", PermissionKind::Camera), ("main", PermissionKind::Geolocation), ("main", PermissionKind::DisplayCapture), ("popout-1", PermissionKind::Microphone), ("other", PermissionKind::Microphone)] {
        assert_eq!(crate::permission_for(label, kind), PermissionResponse::Default, "{label} {kind:?}");
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let plist = std::fs::read_to_string(root.join("Info.plist")).unwrap();
    assert!(plist.contains("<key>NSMicrophoneUsageDescription</key>"), "no microphone usage string: {plist}");
    let ent = std::fs::read_to_string(root.join("macos.entitlements")).unwrap();
    assert!(ent.contains("<key>com.apple.security.device.audio-input</key>"), "no audio-input entitlement: {ent}");
    let headers = std::fs::read_to_string(root.join("../web/_headers")).unwrap();
    let policy = headers.lines().map(str::trim).find(|l| l.starts_with("Permissions-Policy:")).expect("a permissions policy");
    assert_eq!(policy, "Permissions-Policy: camera=(), microphone=(self), geolocation=(), payment=(), usb=()", "the permissions policy changed");
}

/// P28: the `import_model` command reads a maker's model and its .asy (the bs-cli fixtures) into the card's JSON,
/// writes nothing without `save`, and refuses an encrypted model with a Diag[].
#[test]
fn import_model_reads_a_pile_and_refuses_encrypted() {
    setup();
    let fx = |n: &str| std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../crates/bs-cli/tests/fixtures/model-import").join(n)).unwrap();
    let file = |n: &str| import::ExtraFile { name: n.into(), bytes: fx(n) };
    let ok = block(import::import_model(vec![file("qdemo.lib"), file("qdemo.asy")], None, None, None, None)).unwrap();
    assert_eq!(ok["summary"]["mpn"], "QDEMO", "{ok}");
    assert_eq!(ok["summary"]["type"], "npn");
    assert_eq!(ok["summary"]["symbol"]["source"], "qdemo.asy");
    assert!(ok["written"]["library"].is_null(), "nothing is written without save: {ok}");
    assert!(ok["part"]["model"]["spice"]["text"].as_str().unwrap().contains(".subckt QDEMO"));
    let err = block(import::import_model(vec![file("encrypted.lib")], None, None, None, None)).unwrap_err();
    assert!(err.as_array().is_some_and(|a| a.iter().any(|d| d["severity"] == "Error")), "{err}");
}
