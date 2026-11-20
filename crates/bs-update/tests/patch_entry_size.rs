//! Proofs of the FR2 review (F8): a patch entry is held to the size its signed list states.
use bs_update::{patch, sign};
use std::io::Write;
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

/// F8: a signed patch whose zip entry is far larger than the size the signed list states stops at that size.
#[test]
fn patch_entry_larger_than_its_signed_size_is_stopped() {
    let (private, public) = sign::generate().unwrap();
    let t = scratch("bomb");
    let (base, new, install) = (t.join("base"), t.join("new"), t.join("install"));
    put(&base, "a.txt", b"old");
    put(&install, "a.txt", b"old");
    put(&new, "a.txt", b"new");
    let p = t.join("p.bspatch");
    patch::make(&base, &new, &meta(), &private, None, &p).unwrap();
    let mut z = zip::ZipArchive::new(std::fs::File::open(&p).unwrap()).unwrap();
    let rd = |z: &mut zip::ZipArchive<std::fs::File>, n: &str| {
        let mut v = vec![];
        std::io::Read::read_to_end(&mut z.by_name(n).unwrap(), &mut v).unwrap();
        v
    };
    let (m, s) = (rd(&mut z, "patch.json"), rd(&mut z, "patch.sig"));
    let evil = t.join("evil.bspatch");
    let mut w = zip::ZipWriter::new(std::fs::File::create(&evil).unwrap());
    let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    w.start_file("patch.json", o).unwrap();
    w.write_all(&m).unwrap();
    w.start_file("patch.sig", o).unwrap();
    w.write_all(&s).unwrap();
    w.start_file("files/a.txt", o).unwrap();
    let zeros = vec![0u8; 1 << 20];
    for _ in 0..300 {
        w.write_all(&zeros).unwrap();
    }
    w.finish().unwrap();
    let stage = install.join(".bs-update/stage/0");
    let stop = Arc::new(AtomicBool::new(false));
    let (s2, st2) = (stop.clone(), stage.clone());
    let watch = std::thread::spawn(move || {
        let mut max = 0u64;
        while !s2.load(SeqCst) {
            if let Ok(m) = std::fs::metadata(&st2) {
                max = max.max(m.len());
            }
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        max
    });
    let r = patch::apply(&evil, &install, "0.2.0", &public, |_, _| {});
    stop.store(true, SeqCst);
    let max = watch.join().unwrap();
    let e = r.expect_err("the oversized entry was accepted");
    assert!(e.contains("larger than its signed size"), "{e}");
    assert!(max < 4 << 20, "the staged file grew to {} MB", max >> 20);
    assert_eq!(std::fs::read_to_string(install.join("a.txt")).unwrap(), "old");
    let _ = std::fs::remove_dir_all(&t);
}

