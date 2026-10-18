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

/// Find the `examples` directory: `$BSPICE_EXAMPLES`, then `examples/` in the current directory or
/// any ancestor of it, then in any ancestor of the running executable (covers `target/debug/...`
/// and `src-tauri` as working directory), then `<exe dir>/examples` (bundled app).
pub fn find_examples_dir() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("BSPICE_EXAMPLES") {
        let p = PathBuf::from(p);
        if p.is_dir() {
            return Some(p);
        }
    }
    let mut starts: Vec<PathBuf> = vec![];
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            starts.push(d.to_path_buf());
        }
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
    let mut out: Vec<ExampleInfo> = files
        .into_iter()
        .map(|p| {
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
            if let Ok(text) = std::fs::read_to_string(&p) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(s) = v.get("name").and_then(|x| x.as_str()) {
                        info.name = s.to_string();
                    }
                    if let Some(s) = v.get("category").and_then(|x| x.as_str()) {
                        info.category = s.to_string();
                    }
                    if let Some(s) = v.get("description").and_then(|x| x.as_str()) {
                        info.description = s.to_string();
                    }
                }
            }
            info
        })
        .collect();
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
