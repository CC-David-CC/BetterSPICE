//! Text file reading and writing with errors that say what is wrong, shared by the `bspice` CLI, the MCP server
//! and the desktop app's `read_text` / `write_text` / `save_file` commands.
use std::path::Path;

/// Largest text file read (circuits, parts, symbols are kilobytes; a mistaken pick of a video or a disk image must
/// not freeze the window while hundreds of megabytes cross the IPC bridge, or fill the CLI's memory).
pub const MAX_TEXT_BYTES: u64 = 64 * 1024 * 1024;

/// Two paths that name one existing file, however they are written (case, `.` and `..`, a trailing dot on Windows).
/// The outputs of `bspice app -o` and the MCP `get_report` `out` are checked with it against the open circuit (RV3-2:
/// both wrote over the circuit file, as HO6 found for the plain commands).
pub fn same_file(a: &Path, b: &Path) -> bool {
    matches!((std::fs::canonicalize(a), std::fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

/// Read a UTF-8 text file. Errors name the cause: a folder ("Access is denied" on Windows before), a missing file,
/// UTF-16, a binary or non-UTF-8 file, a file too large to be a circuit. A UTF-8 byte-order mark (Notepad adds
/// one) is dropped so the JSON parses.
pub fn read_text(path: &Path) -> Result<String, String> {
    let shown = path.display();
    let meta = std::fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => format!("Cannot read {shown}: the file does not exist. Check the path. It may have been moved or deleted."),
        std::io::ErrorKind::PermissionDenied => format!("Cannot read {shown}: access denied. Check that you may read the file."),
        _ => format!("Cannot read {shown}: {e}. Check the path is correct and the file is not locked."),
    })?;
    if meta.is_dir() {
        return Err(format!("Cannot read {shown}: it is a folder, not a file. Pick a file inside it."));
    }
    size_ok(path, meta.len())?;
    let bytes = std::fs::read(path).map_err(|e| format!("Cannot read {shown}: {e}. Check the file is not locked by another program."))?;
    decode(&bytes).map_err(|what| format!("Cannot read {shown}: {what}. BetterSPICE files are UTF-8 JSON."))
}

/// The [`MAX_TEXT_BYTES`] limit on a file of `len` bytes, with the message every command gives. `bspice verify` checks it
/// before its own reads (HO9: it read an 80 MB circuit that validate, op and export-spice refuse).
pub fn size_ok(path: &Path, len: u64) -> Result<(), String> {
    if len > MAX_TEXT_BYTES {
        return Err(format!(
            "Cannot read {}: it is {:.0} MB, too large for a circuit, part or symbol file (limit {} MB). Check that you picked the right file.",
            path.display(),
            len as f64 / 1048576.0,
            MAX_TEXT_BYTES / 1048576
        ));
    }
    Ok(())
}

/// UTF-8 bytes to text (BOM dropped), or why they are not UTF-8 text.
pub fn decode(bytes: &[u8]) -> Result<String, String> {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(t) => Ok(t.to_string()),
        Err(e) => Err(if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
            "it is saved as UTF-16. Save it as UTF-8".to_string()
        } else if bytes.iter().take(8192).any(|&b| b == 0) {
            "it is a binary file, not text".to_string()
        } else {
            format!("it is not UTF-8 text (invalid byte at offset {}). Save it as UTF-8", e.valid_up_to())
        }),
    }
}

/// Write `text` to `path` without ever leaving a half-written file: the text goes to a temporary file next to it
/// that then replaces the target (a crash, a full disk or a lost network share mid-save used to truncate the
/// circuit). When the replace is not possible (another program holds the file open without delete sharing, or the
/// folder takes no new files) the file is written in place. A staging file that could not be written because of the
/// disk or the share is an error and the file stays as it was: writing in place then destroyed it.
pub fn write_text(path: &Path, text: &str) -> Result<(), String> {
    write_bytes(path, text.as_bytes())
}

/// The staging file, on the disk before it replaces anything (and with the permissions of the file it replaces: a
/// private file stayed private only until the first save on Linux). A target that does not exist yet keeps the staging
/// file's own mode, which tempfile makes 0600 on Unix: a new file is private. Existing files keep their mode.
fn stage(tmp: &Path, target: &Path, text: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    let mut f = std::fs::File::create(tmp)?;
    f.write_all(text)?;
    f.sync_all()?;
    #[cfg(unix)]
    if let Ok(m) = std::fs::metadata(target) {
        std::fs::set_permissions(tmp, m.permissions())?;
    }
    #[cfg(not(unix))]
    let _ = target;
    Ok(())
}

/// Atomic write of any bytes (pictures): the same checks and staging file as `write_text`.
pub fn write_bytes(path: &Path, text: &[u8]) -> Result<(), String> {
    write_staged(path, text, &|tmp| stage(tmp, path, text))
}

fn write_staged(path: &Path, text: &[u8], stage: &dyn Fn(&Path) -> std::io::Result<()>) -> Result<(), String> {
    let shown = path.display();
    if path.is_dir() {
        return Err(format!("Cannot write {shown}: it is a folder. Choose a file name inside it."));
    }
    if let Some(dir) = path.parent() {
        if !dir.as_os_str().is_empty() && !dir.is_dir() {
            return Err(format!("Cannot write {shown}: folder {} does not exist. Create it first or choose another folder.", dir.display()));
        }
    }
    let link = std::fs::symlink_metadata(path).map(|m| m.file_type().is_symlink()).unwrap_or(false);
    if std::fs::metadata(path).map(|m| m.permissions().readonly()).unwrap_or(false) {
        return Err(format!("Cannot write {shown}: the file is read-only. Clear its read-only attribute or save under another name."));
    }
    // a symbolic link is written through (replacing it would swap the link for a plain file)
    if !link {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
        // a fresh staging file per write: two saves of the same file at once (a tab and an agent) must not share one
        let dir = path.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or_else(|| Path::new("."));
        match tempfile::Builder::new().prefix(&format!(".{name}.")).suffix(".tmp").tempfile_in(dir) {
            Ok(tmp) => match stage(tmp.path()) {
                Ok(()) => {
                    if tmp.persist(path).is_ok() {
                        return Ok(());
                    }
                    // the target is locked: in place, below (the guard removes the staging file)
                }
                Err(e) => {
                    // only a folder that takes no new files leaves writing in place: anything else (disk full, share gone)
                    // would fail the same way there, after the old contents are already gone
                    if e.kind() != std::io::ErrorKind::PermissionDenied {
                        return Err(format!("Cannot write {shown}: {e}. The file was not changed. Check the disk has space and the folder is still reachable."));
                    }
                }
            },
            Err(e) => {
                if e.kind() != std::io::ErrorKind::PermissionDenied {
                    return Err(format!("Cannot write {shown}: {e}. The file was not changed. Check the disk has space and the folder is still reachable."));
                }
            }
        }
    }
    std::fs::write(path, text).map_err(|e| {
        let hint = match e.kind() {
            std::io::ErrorKind::PermissionDenied => "Check you have write permission, the file is not read-only and no other program has it open.",
            _ => "Check the disk has space and the folder is still reachable.",
        };
        format!("Cannot write {shown}: {e}. {hint}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_names_the_problem() {
        assert_eq!(decode(b"\xEF\xBB\xBF{}").unwrap(), "{}");
        assert!(decode(b"caf\xE9").unwrap_err().contains("offset 3"));
        assert!(decode(&[0xFF, 0xFE, b'{', 0]).unwrap_err().contains("UTF-16"));
        assert!(decode(&[0x89, b'P', 0, 0xFF]).unwrap_err().contains("binary"));
        assert_eq!(decode(b"").unwrap(), "");
    }

    #[test]
    fn concurrent_writes_to_one_file_all_succeed_and_leave_no_staging_files() {
        let d = std::env::temp_dir().join(format!("bs-fsx-conc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("c.bsc");
        let hs: Vec<_> = (0..16)
            .map(|i| {
                let f = f.clone();
                std::thread::spawn(move || write_text(&f, &format!("{{\"v\":{i}}}")))
            })
            .collect();
        for h in hs {
            h.join().unwrap().unwrap();
        }
        let t = read_text(&f).unwrap();
        assert!(t.starts_with("{\"v\":") && t.ends_with('}'), "{t}");
        let left: Vec<_> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left.len(), 1, "{left:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A full disk mid-save: the staging file fails and the circuit must keep its old contents. It used to be written
    /// in place next, which truncates it first.
    #[test]
    fn a_failed_staging_file_leaves_the_target_alone() {
        let d = std::env::temp_dir().join(format!("bs-fsx-full-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("c.bsc");
        std::fs::write(&f, "old").unwrap();
        let full = |tmp: &Path| {
            std::fs::write(tmp, "half")?;
            Err(std::io::Error::new(std::io::ErrorKind::StorageFull, "There is not enough space on the disk"))
        };
        let e = write_staged(&f, b"new", &full).unwrap_err();
        assert!(e.contains("not enough space") && e.contains("not changed"), "{e}");
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "old");
        let left: Vec<_> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left.len(), 1, "no staging file left: {left:?}");
        // a folder that takes no new files, but a file that can be written: in place
        let denied = |_: &Path| Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "denied"));
        write_staged(&f, b"new", &denied).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "new");
        // the normal path
        write_bytes(&f, b"third").unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "third");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_save_keeps_the_files_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("bs-fsx-mode-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("c.bsc");
        std::fs::write(&f, "old").unwrap();
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o600)).unwrap();
        write_text(&f, "new").unwrap();
        assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn folders_and_missing_files_are_named() {
        let d = std::env::temp_dir();
        assert!(read_text(&d).unwrap_err().contains("is a folder"));
        assert!(read_text(&d.join("bs-surely-missing.bsc")).unwrap_err().contains("does not exist"));
        assert!(write_text(&d, "x").unwrap_err().contains("is a folder"));
        assert!(write_text(&d.join("no-such-dir-bs/x.bsc"), "x").unwrap_err().contains("does not exist"));
    }
}
