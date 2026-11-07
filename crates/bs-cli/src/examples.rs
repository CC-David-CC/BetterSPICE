//! Locating and listing example circuits (`examples/**/*.bsc`).
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize)]
pub struct ExampleInfo {
    pub path: String,
    pub file: String,
    pub name: String,
    pub category: String,
    pub description: String,
}

/// Find the `examples` directory: `$BSPICE_EXAMPLES`, then `examples/` next to the running executable or in any
/// ancestor of it (`<exe dir>/examples` of the bundled app, `target/debug/...` in the repository), then in the current
/// directory or any ancestor of it. The executable comes first: an installed app started inside some project that has
/// its own `examples/` folder listed that folder instead of the shipped examples.
pub fn find_examples_dir() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("BSPICE_EXAMPLES") {
        let p = PathBuf::from(p);
        if p.is_dir() {
            return Some(p);
        }
    }
    let mut starts: Vec<PathBuf> = vec![];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            starts.push(d.to_path_buf());
            // Linux packages: /usr/bin/betterspice, resources in /usr/lib/BetterSPICE (deb, AppImage)
            #[cfg(all(unix, not(target_os = "macos")))]
            starts.push(d.join("..").join("lib").join("BetterSPICE"));
            #[cfg(target_os = "macos")]
            starts.push(d.join("..").join("Resources"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    for s in starts {
        let mut cur: Option<&Path> = Some(s.as_path());
        while let Some(dir) = cur {
            let cand = dir.join("examples");
            // target/debug/examples (cargo) is not ours: require at least one .bsc below it.
            if cand.is_dir() && has_bsc(&cand) {
                return Some(cand);
            }
            cur = dir.parent();
        }
    }
    None
}

/// Every `.bsc` file below `dir` (recursive), sorted by category then name.
pub fn list_examples(dir: &Path) -> Vec<ExampleInfo> {
    let mut files = vec![];
    collect(dir, &mut files);
    // the name / category / description of 500+ files: read on every core and parsed into just those three fields
    // (a full serde_json::Value per file, one file at a time, took ~0.4 s; the desktop asks at every start)
    #[derive(serde::Deserialize)]
    struct Head {
        name: Option<String>,
        category: Option<String>,
        description: Option<String>,
    }
    let mut out: Vec<ExampleInfo> = bs_verify::par::map(&files, |p| {
        let p = p.as_path();
        {
            let file = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let mut info = ExampleInfo {
                path: p.to_string_lossy().replace('\\', "/"),
                file: file.clone(),
                name: file.trim_end_matches(".bsc").to_string(),
                category: p
                    .parent()
                    .filter(|d| *d != dir)
                    .and_then(|d| d.file_name())
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default(),
                description: String::new(),
            };
            if let Ok(text) = crate::fsx::read_text(p) {
                if let Ok(h) = serde_json::from_str::<Head>(&text) {
                    if let Some(s) = h.name {
                        info.name = s;
                    }
                    if let Some(s) = h.category {
                        info.category = s;
                    }
                    if let Some(s) = h.description {
                        info.description = s;
                    }
                }
            }
            info
        }
    });
    out.sort_by(|a, b| (a.category.as_str(), a.name.as_str()).cmp(&(b.category.as_str(), b.name.as_str())));
    out
}

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect(&p, out);
        } else if p.extension().map(|x| x == "bsc").unwrap_or(false) {
            out.push(p);
        }
    }
}

fn has_bsc(dir: &Path) -> bool {
    let mut v = vec![];
    collect(dir, &mut v);
    !v.is_empty()
}
