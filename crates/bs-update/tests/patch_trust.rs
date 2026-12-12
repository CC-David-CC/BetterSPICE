//! Patch trust: the whole patch file is covered by its signature, `apply` checks the version itself, and a new signing
//! key file is private to its owner.
use bs_update::{patch, sign};
use std::path::{Path, PathBuf};

fn put(root: &Path, rel: &str, text: &[u8]) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

fn scratch(tag: &str) -> PathBuf {
    let d = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("trust-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn meta() -> patch::Meta {
    patch::Meta { version: "0.2.1".into(), commit: "abc".into(), date: "2026-12-12".into(), notes: "n".into(), platform: "windows-x64".into(), min_from: "0.2.0".into() }
}

/// base, new and install folders, and a patch from base to new (with `runner` in front when given).
fn made(t: &Path, runner: Option<&[u8]>) -> (PathBuf, PathBuf, String) {
    let (base, new, install) = (t.join("base"), t.join("new"), t.join("install"));
    put(&base, "a.txt", b"old");
    put(&install, "a.txt", b"old");
    put(&new, "a.txt", b"new");
    let (private, public) = sign::generate().unwrap();
    let runner_file = runner.map(|r| {
        let f = t.join("runner.bin");
        std::fs::write(&f, r).unwrap();
        f
    });
    let p = t.join("p.bspatch");
    patch::make(&base, &new, &meta(), &private, runner_file.as_deref(), &p).unwrap();
    (p, install, public)
}

/// Bytes put in front of a signed patch (no program was signed with it) are refused: the file is not the one signed.
#[test]
fn bytes_put_in_front_of_a_signed_patch_are_refused() {
    let t = scratch("front");
    let (p, _, public) = made(&t, None);
    patch::read(&p, &public).expect("the patch as made reads");
    let mut evil = b"MZ not the signed program".to_vec();
    evil.extend(std::fs::read(&p).unwrap());
    let e = t.join("front.exe");
    std::fs::write(&e, &evil).unwrap();
    assert!(patch::read(&e, &public).is_err(), "a patch with unsigned bytes in front was accepted");
    let _ = std::fs::remove_dir_all(&t);
}

/// The program in front of a patch is covered by the signature: another program of the same size in its place is
/// refused, and the signed one reads.
#[test]
fn a_changed_program_in_front_of_a_signed_patch_is_refused() {
    let t = scratch("runner");
    let program = vec![0x4du8; 4096];
    let (p, _, public) = made(&t, Some(&program));
    patch::read(&p, &public).expect("the patch as made reads");
    let mut bytes = std::fs::read(&p).unwrap();
    bytes[100] ^= 0xff;
    let e = t.join("swapped.exe");
    std::fs::write(&e, &bytes).unwrap();
    assert!(patch::read(&e, &public).is_err(), "a patch whose program was changed was accepted");
    let _ = std::fs::remove_dir_all(&t);
}

/// `apply` itself refuses a patch older than the copy, and one for a copy older than its lowest version: nothing changes.
#[test]
fn apply_refuses_a_patch_the_copy_is_newer_or_too_old_for() {
    let t = scratch("version");
    let (p, install, public) = made(&t, None);
    for installed in ["0.3.0", "0.1.0"] {
        let r = patch::apply(&p, &install, installed, &public, |_, _| {});
        assert!(r.is_err(), "patch 0.2.1 (from 0.2.0) went on a copy at {installed}");
        assert_eq!(std::fs::read_to_string(install.join("a.txt")).unwrap(), "old", "{installed}");
    }
    patch::apply(&p, &install, "0.2.0", &public, |_, _| {}).expect("the patch goes on 0.2.0");
    assert_eq!(std::fs::read_to_string(install.join("a.txt")).unwrap(), "new");
    let _ = std::fs::remove_dir_all(&t);
}

fn keygen(path: &Path) -> std::process::Output {
    std::process::Command::new(env!("CARGO_BIN_EXE_bs-patch")).arg("keygen").arg(path).output().unwrap()
}

/// A new key file is created new (never through a link or over a file) and, on Linux and macOS, readable by its owner
/// only, in a folder only the owner can open.
#[test]
fn keygen_writes_a_private_new_file() {
    let t = scratch("keygen");
    let key = t.join("keys").join("release.key");
    let out = keygen(&key);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let k = std::fs::read_to_string(&key).unwrap();
    assert_eq!(sign::public_of(k.trim()).unwrap(), String::from_utf8_lossy(&out.stdout).trim());
    assert!(!keygen(&key).status.success(), "keygen wrote over a key");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&key), 0o600, "key file");
        assert_eq!(mode(key.parent().unwrap()), 0o700, "key folder");
        // a link left where the key goes: the key must not land at its target
        let target = t.join("elsewhere.key");
        let link = t.join("keys").join("linked.key");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(!keygen(&link).status.success(), "keygen followed a link");
        assert!(!target.exists(), "the key was written through a link");
    }
    let _ = std::fs::remove_dir_all(&t);
}
