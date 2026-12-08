//! `bs-unzip <zip> <dest> [--strip N]`: unpacks the model library in the Windows setups.
//!
//! Windows' own tar.exe converts each name to the system code page and skips the names that don't fit ("Archive entry
//! has empty or unreadable filename"), and it can't write paths over 260 characters. How many vendor files that loses
//! depends on the language of the PC. This one writes every name as it is in the zip, through a `\\?\` path.
//!
//! Exit code: 0 when every entry was written, 1 when any failed (each is printed, the rest are still written), 2 when
//! the zip can't be read at all. A bad checksum counts as a failure and leaves no partial file behind, and so does a
//! name that would leave the destination after `--strip`.
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::process::ExitCode;

/// How many failed names are printed; the total is always printed.
const MAX_PRINTED: usize = 20;

#[derive(Debug, Default, PartialEq)]
struct Summary {
    files: usize,
    failed: usize,
}

/// A path Windows accepts at any length. Elsewhere, the absolute path.
fn long_path(dest: &Path) -> io::Result<PathBuf> {
    let abs = std::path::absolute(dest)?;
    if !cfg!(windows) {
        return Ok(abs);
    }
    let s = abs.to_string_lossy();
    Ok(PathBuf::from(if s.starts_with(r"\\?\") {
        s.into_owned()
    } else if let Some(unc) = s.strip_prefix(r"\\") {
        format!(r"\\?\UNC\{unc}")
    } else {
        format!(r"\\?\{s}")
    }))
}

/// Names can hold anything; the setup's log window gets plain ASCII.
fn printable(name: &str) -> String {
    name.chars().map(|c| if c.is_ascii() && !c.is_ascii_control() { c.to_string() } else { c.escape_unicode().to_string() }).collect()
}

fn write_file(entry: &mut impl io::Read, target: &Path) -> io::Result<()> {
    let result = fs::File::create(target).and_then(|mut f| io::copy(entry, &mut f));
    if let Err(e) = result {
        let _ = fs::remove_file(target);
        return Err(e);
    }
    Ok(())
}

/// True when the components left after dropping the first `strip` ones would climb out of the destination.
fn leaves_destination(name: &str, strip: usize) -> bool {
    let mut depth = 0usize;
    for component in Path::new(name).components().skip(strip) {
        match component {
            Component::Normal(_) => depth += 1,
            Component::ParentDir => {
                if depth == 0 {
                    return true;
                }
                depth -= 1;
            }
            Component::Prefix(_) | Component::RootDir => return true,
            Component::CurDir => {}
        }
    }
    false
}

fn unpack(zip_path: &Path, dest: &Path, strip: usize, mut log: impl FnMut(String)) -> io::Result<Summary> {
    let mut archive = zip::ZipArchive::new(fs::File::open(zip_path)?).map_err(io::Error::other)?;
    let root = long_path(dest)?;
    fs::create_dir_all(&root)?;
    let total = archive.len();
    let mut summary = Summary::default();
    let mut made_dir: Option<PathBuf> = None;
    let mut next_percent = 10;
    for i in 0..total {
        let mut entry = match archive.by_index(i) {
            Ok(entry) => entry,
            Err(e) => {
                summary.failed += 1;
                if summary.failed <= MAX_PRINTED {
                    log(format!("FAILED entry {i}: {e}"));
                }
                continue;
            }
        };
        let name = match entry.name() {
            Ok(name) => name.to_string(),
            Err(e) => {
                summary.failed += 1;
                if summary.failed <= MAX_PRINTED {
                    log(format!("FAILED entry {i}: {e}"));
                }
                continue;
            }
        };
        let result = (|| -> io::Result<bool> {
            // zip 9's enclosed_name drops an absolute prefix instead of refusing it; zip 2 refused
            // it, so refuse it here: an absolute name is one failed entry and nothing is written.
            if Path::new(&name)
                .components()
                .any(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
            {
                return Err(io::Error::other("unsafe path"));
            }
            // --strip can drop the components that kept a ".." inside the name, so refuse a name
            // whose remaining components would leave the destination: one failed entry, nothing written.
            if leaves_destination(&name, strip) {
                return Err(io::Error::other("unsafe path"));
            }
            // enclosed_name refuses any name that climbs out with ".."
            let rel = entry.enclosed_name().ok_or_else(|| io::Error::other("unsafe path"))?;
            let mut target = root.clone();
            let mut parts = 0;
            for part in rel.components().skip(strip) {
                target.push(part);
                parts += 1;
            }
            if parts == 0 {
                return Ok(false);
            }
            if entry.is_dir() {
                fs::create_dir_all(&target)?;
                return Ok(false);
            }
            let parent = target.parent().map(Path::to_path_buf);
            if parent != made_dir {
                if let Some(p) = &parent {
                    fs::create_dir_all(p)?;
                }
                made_dir = parent;
            }
            write_file(&mut entry, &target)?;
            Ok(true)
        })();
        match result {
            Ok(true) => summary.files += 1,
            Ok(false) => {}
            Err(e) => {
                summary.failed += 1;
                if summary.failed <= MAX_PRINTED {
                    log(format!("FAILED {}: {e}", printable(&name)));
                }
            }
        }
        if total > 0 && (i + 1) * 100 / total >= next_percent {
            log(format!("Unpacked {next_percent} %"));
            next_percent += 10;
        }
    }
    Ok(summary)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut positional = Vec::new();
    let mut strip = 0;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--strip" {
            match it.next().and_then(|v| v.parse().ok()) {
                Some(n) => strip = n,
                None => {
                    println!("--strip needs a number");
                    return ExitCode::from(2);
                }
            }
        } else {
            positional.push(a);
        }
    }
    let [zip_path, dest] = positional[..] else {
        println!("usage: bs-unzip <zip> <dest> [--strip N]");
        return ExitCode::from(2);
    };
    match unpack(Path::new(zip_path), Path::new(dest), strip, |line| println!("{line}")) {
        Ok(s) if s.failed == 0 => {
            println!("Unpacked {} files", s.files);
            ExitCode::SUCCESS
        }
        Ok(s) => {
            println!("Unpacked {} files, {} failed", s.files, s.failed);
            ExitCode::from(1)
        }
        Err(e) => {
            println!("Can't read {}: {e}", printable(zip_path));
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    /// A folder of its own under the system temp folder, removed by the caller's last line.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bs-unzip-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(long_path(&dir).unwrap());
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut w = zip::ZipWriter::new(fs::File::create(path).unwrap());
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            w.start_file(*name, options).unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
    }

    #[test]
    fn names_tar_skips_are_written_with_their_own_names() {
        let dir = scratch("unicode");
        let zip_path = dir.join("a.zip");
        // the shipped zip's cases: Cyrillic and Hangul (tar skips them on Western Windows), Chinese, the micro sign, TM
        let names = ["models/стекло/ext-utf8-c.cir", "models/어댑터/a.txt", "models/模型/b.lib", "models/10µH.lib", "models/CoolMOS™.lib"];
        let entries: Vec<(&str, &[u8])> = names.iter().map(|n| (*n, n.as_bytes())).collect();
        make_zip(&zip_path, &entries);
        let out = dir.join("out");
        let s = unpack(&zip_path, &out, 0, |_| {}).unwrap();
        assert_eq!(s, Summary { files: names.len(), failed: 0 });
        for n in names {
            assert_eq!(fs::read(out.join(n)).unwrap(), n.as_bytes(), "{n}");
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn paths_over_the_windows_limit_are_written() {
        let dir = scratch("long");
        let zip_path = dir.join("a.zip");
        let deep = format!("models/{}/deep.lib", ["a-rather-long-vendor-folder-name"; 12].join("/"));
        assert!(deep.len() > 300);
        make_zip(&zip_path, &[(&deep, b"data")]);
        let out = dir.join("out");
        assert_eq!(unpack(&zip_path, &out, 0, |_| {}).unwrap(), Summary { files: 1, failed: 0 });
        let target = long_path(&out).unwrap().join(deep.replace('/', std::path::MAIN_SEPARATOR_STR));
        assert_eq!(fs::read(target).unwrap(), b"data");
        fs::remove_dir_all(long_path(&dir).unwrap()).unwrap();
    }

    #[test]
    fn strip_drops_the_top_folder() {
        let dir = scratch("strip");
        let zip_path = dir.join("a.zip");
        make_zip(&zip_path, &[("models/catalog/categories.json", b"{}")]);
        let out = dir.join("out");
        assert_eq!(unpack(&zip_path, &out, 1, |_| {}).unwrap(), Summary { files: 1, failed: 0 });
        assert!(out.join("catalog").join("categories.json").is_file());
        assert!(!out.join("models").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_name_climbing_out_is_counted_and_nothing_lands_outside() {
        let dir = scratch("slip");
        let zip_path = dir.join("a.zip");
        make_zip(&zip_path, &[("../escaped.txt", b"bad"), ("models/ok.txt", b"ok")]);
        let out = dir.join("out");
        let mut lines = Vec::new();
        let s = unpack(&zip_path, &out, 0, |l| lines.push(l)).unwrap();
        assert_eq!(s, Summary { files: 1, failed: 1 });
        assert!(lines.iter().any(|l| l.contains("FAILED") && l.contains("escaped.txt")));
        assert!(!dir.join("escaped.txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_absolute_name_is_counted_and_nothing_is_written() {
        let dir = scratch("absolute");
        let zip_path = dir.join("a.zip");
        make_zip(&zip_path, &[("/escaped.txt", b"bad"), ("models/ok.txt", b"ok")]);
        let out = dir.join("out");
        let mut lines = Vec::new();
        let s = unpack(&zip_path, &out, 0, |l| lines.push(l)).unwrap();
        assert_eq!(s, Summary { files: 1, failed: 1 });
        assert!(lines.iter().any(|l| l.contains("FAILED") && l.contains("escaped.txt")));
        assert!(!out.join("escaped.txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_name_that_leaves_the_destination_after_strip_is_refused() {
        let dir = scratch("strip-escape");
        let zip_path = dir.join("a.zip");
        make_zip(&zip_path, &[("a/../escaped.txt", b"bad"), ("models/ok.txt", b"ok")]);
        let out = dir.join("out");
        let mut lines = Vec::new();
        let s = unpack(&zip_path, &out, 1, |l| lines.push(l)).unwrap();
        assert_eq!(s, Summary { files: 1, failed: 1 });
        assert!(lines.iter().any(|l| l.contains("FAILED") && l.contains("escaped.txt")));
        assert_eq!(fs::read(out.join("ok.txt")).unwrap(), b"ok");
        assert!(!out.join("escaped.txt").exists());
        assert!(!dir.join("escaped.txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_name_that_stays_inside_is_still_written() {
        let dir = scratch("self-cancel");
        let zip_path = dir.join("a.zip");
        make_zip(&zip_path, &[("models/a/../b.lib", b"b")]);
        let out0 = dir.join("out0");
        assert_eq!(unpack(&zip_path, &out0, 0, |_| {}).unwrap(), Summary { files: 1, failed: 0 });
        assert_eq!(fs::read(out0.join("models").join("b.lib")).unwrap(), b"b");
        let out1 = dir.join("out1");
        assert_eq!(unpack(&zip_path, &out1, 1, |_| {}).unwrap(), Summary { files: 1, failed: 0 });
        assert_eq!(fs::read(out1.join("b.lib")).unwrap(), b"b");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_corrupt_file_counts_as_failed_and_leaves_nothing_behind() {
        let dir = scratch("crc");
        let zip_path = dir.join("a.zip");
        let good: Vec<u8> = (0..4000u32).flat_map(|i| i.wrapping_mul(2654435761).to_le_bytes()).collect();
        let mut w = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
        let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        w.start_file("models/bad.lib", stored).unwrap();
        w.write_all(&good).unwrap();
        w.start_file("models/after.lib", stored).unwrap();
        w.write_all(b"after").unwrap();
        w.finish().unwrap();
        // flip one byte of the stored data of the first file
        let mut bytes = fs::read(&zip_path).unwrap();
        let at = bytes.windows(good.len().min(64)).position(|x| x == &good[..good.len().min(64)]).unwrap() + 100;
        bytes[at] ^= 0xff;
        fs::write(&zip_path, bytes).unwrap();
        let out = dir.join("out");
        let s = unpack(&zip_path, &out, 0, |_| {}).unwrap();
        assert_eq!(s, Summary { files: 1, failed: 1 });
        assert!(!out.join("models").join("bad.lib").exists());
        assert_eq!(fs::read(out.join("models").join("after.lib")).unwrap(), b"after");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_file_that_is_no_zip_is_an_error() {
        let dir = scratch("nozip");
        let zip_path = dir.join("a.zip");
        fs::write(&zip_path, b"not a zip").unwrap();
        assert!(unpack(&zip_path, &dir.join("out"), 0, |_| {}).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
