//! Reader for AG5's model catalog (`ui/public/catalog/models-*.json`, `categories.json`, written by
//! `tools/model-index/index.py`). The catalog holds metadata only; model text is read in place from
//! the source roots listed in `categories.json`.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Deserialize, serde::Serialize)]
pub struct Entry {
    pub id: String,
    pub mpn: String,
    pub kind: String,
    #[serde(default)]
    pub manufacturer: Option<String>,
    #[serde(default)]
    pub dialect: String,
    #[serde(default)]
    pub encrypted: bool,
    #[serde(default)]
    pub pins: Vec<String>,
    pub file: String,
    pub line: usize,
    #[serde(default)]
    pub description: String,
    pub source: String,
    /// `model:<TYPE>` or `subckt`.
    #[serde(rename = "type")]
    pub ty: String,
}

impl Entry {
    pub fn is_subckt(&self) -> bool {
        self.ty == "subckt"
    }
    /// The `.model` type (`D`, `NPN`, `VDMOS`) or "" for subcircuits.
    pub fn model_type(&self) -> &str {
        self.ty.strip_prefix("model:").unwrap_or("")
    }
}

#[derive(Debug, Deserialize)]
struct SourceInfo {
    root: String,
}

#[derive(Debug, Deserialize)]
struct Categories {
    sources: BTreeMap<String, SourceInfo>,
    files: BTreeMap<String, Vec<String>>,
}

/// The catalog: entries per kind plus the source roots.
#[derive(Debug, Default)]
pub struct Catalog {
    pub dir: PathBuf,
    pub roots: BTreeMap<String, PathBuf>,
    pub files: BTreeMap<String, Vec<String>>,
}

impl Catalog {
    /// Open `dir` (the folder holding `categories.json`).
    pub fn open(dir: &Path) -> Result<Catalog, String> {
        let p = dir.join("categories.json");
        let txt = std::fs::read_to_string(&p).map_err(|e| format!("Cannot read {}: {e}. Run tools/model-index/index.py or pass --catalog <dir>.", p.display()))?;
        let c: Categories = serde_json::from_str(&txt).map_err(|e| format!("{} is not a model catalog: {e}.", p.display()))?;
        Ok(Catalog {
            dir: dir.to_path_buf(),
            roots: c.sources.into_iter().map(|(k, v)| (k, PathBuf::from(v.root))).collect(),
            files: c.files,
        })
    }

    /// Default location: `$BETTERSPICE_CATALOG`, else `ui/public/catalog` under the working directory, the
    /// executable's folder (the desktop app is started from anywhere) or one of their ancestors.
    pub fn find_default() -> Option<PathBuf> {
        if let Some(d) = std::env::var_os("BETTERSPICE_CATALOG").map(PathBuf::from) {
            if d.join("categories.json").is_file() {
                return Some(d);
            }
        }
        let starts = [std::env::current_dir().ok(), std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf()))];
        for start in starts.into_iter().flatten() {
            let mut cur = Some(start);
            while let Some(d) = cur {
                let c = d.join("ui").join("public").join("catalog");
                if c.join("categories.json").is_file() {
                    return Some(c);
                }
                cur = d.parent().map(|p| p.to_path_buf());
            }
        }
        None
    }

    pub fn kinds(&self) -> Vec<String> {
        self.files.keys().cloned().collect()
    }

    /// All entries of one kind (`diode`, `npn`, `opamp`, ...).
    pub fn entries(&self, kind: &str) -> Result<Vec<Entry>, String> {
        let mut out = Vec::new();
        for f in self.files.get(kind).ok_or_else(|| format!("The catalog has no kind `{kind}`; kinds: {}.", self.kinds().join(", ")))? {
            let p = self.dir.join(f);
            let txt = std::fs::read_to_string(&p).map_err(|e| format!("Cannot read {}: {e}.", p.display()))?;
            let mut v: Vec<Entry> = serde_json::from_str(&txt).map_err(|e| format!("{} is not a catalog shard: {e}.", p.display()))?;
            out.append(&mut v);
        }
        Ok(out)
    }

    /// Absolute path of an entry's file.
    pub fn path_of(&self, e: &Entry) -> Option<PathBuf> {
        self.roots.get(&e.source).map(|r| r.join(&e.file))
    }
}

/// Default include search directories: the local LTspice library (`lib/sub`, `lib/cmp`) when present.
pub fn default_search_dirs() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(la) = std::env::var_os("LOCALAPPDATA") {
        let base = PathBuf::from(la).join("LTspice").join("lib");
        for d in ["sub", "cmp"] {
            let p = base.join(d);
            if p.is_dir() {
                v.push(p);
            }
        }
    }
    v
}
