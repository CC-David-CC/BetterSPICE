//! Proofs of the FR2 review (F2): a patch holds a lock while it runs; a second apply or recover leaves it alone.
use bs_update::{patch, sign};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::Arc;

fn put(root: &Path, rel: &str, text: &[u8]) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

fn scratch(tag: &str) -> PathBuf {
    let d = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn meta() -> patch::Meta {
    patch::Meta { version: "0.2.1".into(), commit: "abc".into(), date: "2026-11-19".into(), notes: "n".into(), platform: "windows-x64".into(), min_from: "0.2.0".into() }
}

/// F2: the app starting (its `recover`) while another process is in the middle of `apply` must not undo it.
#[test]
fn recover_during_apply_leaves_the_running_patch_alone() {
    let (private, public) = sign::generate().unwrap();
    for round in 0..4 {
        let t = scratch(&format!("race{round}"));
        let (base, new, install) = (t.join("base"), t.join("new"), t.join("install"));
        let nfiles = 400;
        for i in 0..nfiles {
            put(&base, &format!("examples/f{i}.bsc"), format!("old {i}").as_bytes());
            put(&install, &format!("examples/f{i}.bsc"), format!("old {i}").as_bytes());
            put(&new, &format!("examples/f{i}.bsc"), format!("new {i}").as_bytes());
        }
        let p = t.join("p.bspatch");
        patch::make(&base, &new, &meta(), &private, None, &p).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let (s2, i2) = (stop.clone(), install.clone());
        let other = std::thread::spawn(move || {
            let j = i2.join(".bs-update").join("journal.json");
            while !s2.load(SeqCst) && !j.exists() {
                std::hint::spin_loop();
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
            u32::from(patch::recover(&i2).rolled_back.is_some())
        });
        let r = patch::apply(&p, &install, "0.2.0", &public, |_, _| {});
        stop.store(true, SeqCst);
        let rolled = other.join().unwrap();
        assert_eq!(rolled, 0, "round {round}: the second process rolled the running patch back");
        r.unwrap_or_else(|e| panic!("round {round}: apply failed: {e}"));
        for i in 0..nfiles {
            let s = std::fs::read_to_string(install.join(format!("examples/f{i}.bsc"))).unwrap();
            assert_eq!(s, format!("new {i}"), "round {round}: file {i} is not the new one");
        }
        let _ = std::fs::remove_dir_all(&t);
    }
}

/// F2: a second apply on the same install, while the first is unpacking, is refused and changes nothing.
#[test]
fn a_second_apply_while_one_runs_is_refused() {
    let (private, public) = sign::generate().unwrap();
    let t = scratch("second");
    let (base, new, install) = (t.join("base"), t.join("new"), t.join("install"));
    put(&base, "a.txt", b"old");
    put(&install, "a.txt", b"old");
    put(&new, "a.txt", b"new");
    let p = t.join("p.bspatch");
    patch::make(&base, &new, &meta(), &private, None, &p).unwrap();
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let (go_tx, go_rx) = std::sync::mpsc::channel::<()>();
    let (p2, i2, k2) = (p.clone(), install.clone(), public.clone());
    let first = std::thread::spawn(move || {
        let mut once = true;
        patch::apply(&p2, &i2, "0.2.0", &k2, |_, _| {
            if once {
                once = false;
                tx.send(()).unwrap();
                go_rx.recv().unwrap(); // hold the patch open (its lock is taken) until the second one has been tried
            }
        })
    });
    rx.recv().unwrap();
    let second = patch::apply(&p, &install, "0.2.0", &public, |_, _| {});
    let err = second.expect_err("a second apply ran at the same time");
    assert!(err.contains("another update"), "{err}");
    assert!(patch::recover(&install).rolled_back.is_none());
    go_tx.send(()).unwrap();
    first.join().unwrap().unwrap();
    assert_eq!(std::fs::read_to_string(install.join("a.txt")).unwrap(), "new");
    // the lock is gone with the patch: a later apply works again
    assert!(patch::recover(&install).rolled_back.is_none());
    let _ = std::fs::remove_dir_all(&t);
}

