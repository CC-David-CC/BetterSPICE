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
    /// A broken / encrypted entry's working copy of the same part (tools/model-index/replace.py, bake.py).
    #[serde(default, rename = "replacedBy", skip_serializing_if = "Option::is_none")]
    pub replaced_by: Option<Replacement>,
}

/// The catalog entry the library places instead of a broken or encrypted one.
#[derive(Clone, Debug, Deserialize, serde::Serialize)]
pub struct Replacement {
    pub id: String,
    pub mpn: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub origin: String,
    #[serde(default)]
    pub reason: String,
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
            roots: {
                let bases = model_bases(dir);
                c.sources.into_iter().map(|(k, v)| (k, resolve_root(&v.root, &bases))).collect()
            },
            files: c.files,
        })
    }

    /// Default location: `$BETTERSPICE_CATALOG`, else `ui/public/catalog` under the working directory, the
    /// executable's folder (the desktop app is started from anywhere) or one of their ancestors, else the
    /// installed model library (`<models>/catalog` in one of [`installed_model_dirs`]).
    pub fn find_default() -> Option<PathBuf> {
        if let Some(d) = std::env::var_os("BETTERSPICE_CATALOG").map(PathBuf::from) {
            if d.join("categories.json").is_file() {
                return Some(d);
            }
        }
        if let Some(c) = Self::find_in_tree() {
            return Some(c);
        }
        installed_model_dirs().into_iter().map(|m| m.join("catalog")).find(|c| c.join("categories.json").is_file())
    }

    /// `ui/public/catalog` above the working directory or the executable (a source checkout).
    fn find_in_tree() -> Option<PathBuf> {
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

/// Where the BetterSPICE Model library package installs (`catalog/`, `library/raw`, `library/raw-fix`,
/// `sources/models/...` below it), in order: every folder in `BSPICE_MODELS`, `<exe dir>/models` (the Windows model
/// library setup and the Full installer put it in the app's folder; Linux Full packages in `<exe>/../lib/BetterSPICE/models`),
/// `%APPDATA%\BetterSPICE\models`, and on Linux
/// `$XDG_DATA_HOME/BetterSPICE/models` (default `~/.local/share/BetterSPICE/models`), `/usr/share/betterspice/models`
/// and `/opt/betterspice/models`.
pub fn installed_model_dirs() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = vec![];
    if let Some(m) = std::env::var_os("BSPICE_MODELS") {
        v.extend(std::env::split_paths(&m).filter(|p| !p.as_os_str().is_empty()));
    }
    if let Some(d) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf())) {
        v.push(d.join("models"));
        // Linux Full packages: the library inside the app's resources (/usr/lib/BetterSPICE/models, AppImage too)
        #[cfg(all(unix, not(target_os = "macos")))]
        v.push(d.join("..").join("lib").join("BetterSPICE").join("models"));
    }
    if let Some(a) = std::env::var_os("APPDATA") {
        v.push(PathBuf::from(a).join("BetterSPICE").join("models"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let xdg = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).filter(|p| p.is_absolute()).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")));
        if let Some(x) = xdg {
            v.push(x.join("BetterSPICE").join("models"));
        }
        v.push(PathBuf::from("/usr/share/betterspice/models"));
        v.push(PathBuf::from("/opt/betterspice/models"));
    }
    v
}

/// Where model roots are looked for, in order: every folder in `BSPICE_MODELS` (`;`-separated), the repository
/// the catalog lives in (`<repo>/ui/public/catalog`) or the installed model library the catalog lives in
/// (`<models>/catalog`), the other [`installed_model_dirs`], and the working directory.
pub fn model_bases(catalog_dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = vec![];
    if let Some(m) = std::env::var_os("BSPICE_MODELS") {
        v.extend(std::env::split_paths(&m).filter(|p| !p.as_os_str().is_empty()));
    }
    let in_tree = catalog_dir.parent().is_some_and(|p| p.ends_with("public")) && catalog_dir.parent().and_then(|p| p.parent()).is_some_and(|p| p.ends_with("ui"));
    if in_tree {
        if let Some(repo) = catalog_dir.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
            v.push(repo.to_path_buf());
        }
    } else {
        // the installed model library (`<models>/catalog`), and the old rule for a catalog elsewhere (three levels up)
        v.extend(catalog_dir.parent().map(|p| p.to_path_buf()));
        v.extend(catalog_dir.parent().and_then(|p| p.parent()).and_then(|p| p.parent()).map(|p| p.to_path_buf()));
    }
    for d in installed_model_dirs() {
        if !v.contains(&d) {
            v.push(d);
        }
    }
    if let Ok(c) = std::env::current_dir() {
        v.push(c);
    }
    v
}

/// A source root from `categories.json`. The catalog stores portable roots: relative to a model base
/// (`library/raw`, `sources/models/KiCad-Spice-Library/Models`) or starting with `${VAR}` (`${LOCALAPPDATA}/LTspice/lib`,
/// the LTspice install). The first base under which the root exists wins; when none has it, the first candidate is
/// returned, so `bspice models check` reports the files as missing instead of failing to open the catalog. Old
/// catalogs with absolute roots still work: an absolute root that does not exist on this machine is retried relative to
/// each base by its tail after `library/raw`, `sources/models` or `LTspice/lib`.
pub fn resolve_root(spec: &str, bases: &[PathBuf]) -> PathBuf {
    let spec = spec.replace('\\', "/");
    if let Some(rest) = spec.strip_prefix("${") {
        if let Some((var, tail)) = rest.split_once('}') {
            let base = std::env::var_os(var).map(PathBuf::from).unwrap_or_default();
            return base.join(tail.trim_start_matches('/'));
        }
    }
    let p = Path::new(&spec);
    if p.is_absolute() {
        if p.is_dir() {
            return p.to_path_buf();
        }
        let low = spec.to_ascii_lowercase();
        for marker in ["library/raw", "sources/models", "ltspice/lib"] {
            if let Some(i) = low.find(marker) {
                let rel = &spec[i..];
                if let Some(b) = bases.iter().map(|b| b.join(rel)).find(|c| c.is_dir()) {
                    return b;
                }
            }
        }
        return p.to_path_buf();
    }
    let cands: Vec<PathBuf> = bases.iter().map(|b| b.join(&spec)).collect();
    cands.iter().find(|c| c.is_dir()).cloned().or_else(|| cands.first().cloned()).unwrap_or_else(|| PathBuf::from(&spec))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_roots_resolve_through_the_search_list() {
        let t = std::env::temp_dir().join(format!("bs-roots-{}", std::process::id()));
        let (a, b) = (t.join("installed"), t.join("repo"));
        std::fs::create_dir_all(b.join("library").join("raw")).unwrap();
        std::fs::create_dir_all(a.join("sources").join("models").join("KiCad")).unwrap();
        let bases = vec![a.clone(), b.clone()];
        // relative: the first base that has it
        assert_eq!(resolve_root("library/raw", &bases), b.join("library/raw"));
        assert_eq!(resolve_root("sources/models/KiCad", &bases), a.join("sources/models/KiCad"));
        // missing everywhere: first candidate (check reports the files missing)
        assert_eq!(resolve_root("nowhere/x", &bases), a.join("nowhere/x"));
        // an absolute root from another machine: retried by its tail
        assert_eq!(resolve_root("D:\\Other\\BetterSPICE\\library\\raw", &bases), b.join("library/raw"));
        // ${VAR}: environment expansion
        std::env::set_var("BS_ROOT_TEST_VAR", &a);
        assert_eq!(resolve_root("${BS_ROOT_TEST_VAR}/sources/models/KiCad", &bases), a.join("sources/models/KiCad"));
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn shipped_catalog_has_no_absolute_roots() {
        let Some(dir) = Catalog::find_default() else { return };
        let txt = std::fs::read_to_string(dir.join("categories.json")).unwrap();
        let v: serde_json::Value = serde_json::from_str(&txt).unwrap();
        for (k, s) in v["sources"].as_object().unwrap() {
            let r = s["root"].as_str().unwrap();
            assert!(!Path::new(r).is_absolute() && !r.contains(":\\") && !r.to_ascii_lowercase().contains("users"), "source {k} root {r} is machine-specific");
        }
    }
}
