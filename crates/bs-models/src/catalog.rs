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
    /// The part number the model audit gave a renamed entry (tools/model-index/audit_apply.py: `mpn` stays the
    /// definition name Simulate looks up, e.g. 2N3904_Cordell for the part 2N3904). The library search matches it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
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
    /// True when `q` names this entry by its part number: the definition name (`mpn`) or the part number the model
    /// audit gave it (`part`), any case.
    pub fn named(&self, q: &str) -> bool {
        self.mpn.eq_ignore_ascii_case(q) || self.part.as_deref().is_some_and(|p| p.eq_ignore_ascii_case(q))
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
    /// Old catalog id -> the id of the entry that now stands for the same part (`aliases.json`, written by
    /// tools/model-index/audit_apply.py when the model audit drops a duplicate). Saved circuits keep their `modelId`.
    pub aliases: BTreeMap<String, String>,
    /// Entries the audit retired because they cannot be made to run (read on first use, see [`Catalog::retired_of`]).
    retired: std::sync::OnceLock<BTreeMap<String, Retired>>,
    /// Entries kept out of the library but still runnable by id (`fragments.json`, read on first use, see [`Catalog::find_id`]).
    fragments: std::sync::OnceLock<BTreeMap<String, Entry>>,
}

/// A catalog entry that was retired (`library/broken/catalog/<kind>.json`, or `retired.json` next to the catalog): it
/// no longer runs anywhere in BetterSPICE, and `reason` says why. Circuits that stored its id (or the id of a dropped
/// duplicate whose keeper it was) report this instead of "not in the model catalog".
#[derive(Clone, Debug, Deserialize, serde::Serialize)]
pub struct Retired {
    pub id: String,
    pub mpn: String,
    #[serde(default, deserialize_with = "null_as_empty")]
    pub kind: String,
    #[serde(default, deserialize_with = "null_as_empty")]
    pub maker: String,
    #[serde(default, deserialize_with = "null_as_empty")]
    pub reason: String,
}

/// A JSON null (the broken records have `"maker": null` when the catalog entry had no maker) reads as "".
fn null_as_empty<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(d)?.unwrap_or_default())
}

impl Retired {
    /// "OPA2189 (opamp, Texas Instruments) was retired from the model catalog: <reason>"
    pub fn sentence(&self) -> String {
        let who = [self.kind.as_str(), self.maker.as_str()].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(", ");
        let who = if who.is_empty() { String::new() } else { format!(" ({who})") };
        let reason = self.reason.trim().trim_end_matches('.');
        format!("{}{who} was retired from the model catalog: {}.", self.mpn, if reason.is_empty() { "it does not run in BetterSPICE" } else { reason })
    }
}

/// `retired.json` (`{"retired": {id: {mpn, kind, maker, reason}}}`, written by tools/model-index/retire.py) when the
/// catalog folder has it, else the broken folder of a source checkout or install (`library/broken/catalog/*.json`).
fn load_retired(dir: &Path) -> BTreeMap<String, Retired> {
    let mut out = BTreeMap::new();
    if let Ok(txt) = std::fs::read_to_string(dir.join("retired.json")) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
            if let Some(m) = v.get("retired").and_then(|r| r.as_object()) {
                for (id, e) in m {
                    let g = |k: &str| e.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
                    out.insert(id.clone(), Retired { id: id.clone(), mpn: g("mpn"), kind: g("kind"), maker: g("maker"), reason: g("reason") });
                }
            }
        }
        if !out.is_empty() {
            return out;
        }
    }
    let mut roots: Vec<PathBuf> = std::env::var_os("BETTERSPICE_BROKEN").map(PathBuf::from).into_iter().collect();
    for up in [dir.join("..").join("..").join(".."), dir.join(".."), dir.join("..").join("..")] {
        roots.push(up.join("library").join("broken").join("catalog"));
        roots.push(up.join("broken").join("catalog"));
    }
    for r in roots {
        let Ok(rd) = std::fs::read_dir(&r) else { continue };
        for f in rd.flatten().map(|e| e.path()).filter(|p| p.extension().map(|x| x == "json").unwrap_or(false)) {
            if f.file_name().map(|n| n.to_string_lossy().starts_with('_')).unwrap_or(false) {
                continue;
            }
            let Ok(txt) = std::fs::read_to_string(&f) else { continue };
            #[derive(Deserialize)]
            struct Shard {
                #[serde(default)]
                entries: Vec<Retired>,
            }
            if let Ok(sh) = serde_json::from_str::<Shard>(&txt) {
                for e in sh.entries {
                    out.insert(e.id.clone(), e);
                }
            }
        }
        if !out.is_empty() {
            break;
        }
    }
    out
}

/// `fragments.json` rows that name a file and a definition line (id, mpn, kind, source, file, line; `type`, `pins` and the
/// rest when the row has them): entries kept out of the library lists. Missing or unreadable: none.
fn load_fragments(dir: &Path) -> BTreeMap<String, Entry> {
    #[derive(Deserialize)]
    struct Row {
        id: String,
        mpn: String,
        kind: String,
        source: String,
        file: String,
        line: usize,
        #[serde(default)]
        pins: Vec<String>,
        #[serde(default, rename = "type")]
        ty: Option<String>,
        #[serde(default)]
        dialect: Option<String>,
        #[serde(default)]
        encrypted: bool,
        #[serde(default)]
        manufacturer: Option<String>,
    }
    let Ok(txt) = std::fs::read_to_string(dir.join("fragments.json")) else { return BTreeMap::new() };
    let Ok(rows) = serde_json::from_str::<Vec<serde_json::Value>>(&txt) else { return BTreeMap::new() };
    rows.into_iter()
        .filter_map(|v| serde_json::from_value::<Row>(v).ok())
        .map(|r| {
            let e = Entry {
                id: r.id.clone(),
                mpn: r.mpn,
                kind: r.kind,
                manufacturer: r.manufacturer,
                dialect: r.dialect.unwrap_or_default(),
                encrypted: r.encrypted,
                pins: r.pins,
                file: r.file,
                line: r.line,
                description: String::new(),
                source: r.source,
                ty: r.ty.unwrap_or_default(),
                replaced_by: None,
                part: None,
            };
            (r.id, e)
        })
        .collect()
}

/// `aliases.json`: `{"aliases": {old: keeper}}` (or a flat map). Missing or unreadable: no aliases.
fn load_aliases(dir: &Path) -> BTreeMap<String, String> {
    let Ok(txt) = std::fs::read_to_string(dir.join("aliases.json")) else { return BTreeMap::new() };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) else { return BTreeMap::new() };
    let m = v.get("aliases").filter(|a| a.is_object()).unwrap_or(&v);
    m.as_object().map(|o| o.iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect()).unwrap_or_default()
}

/// Follow `id` through `aliases` to the final keeper (chains stop at 32 hops; a cycle returns `id`).
pub fn resolve_alias(id: &str, aliases: &BTreeMap<String, String>) -> String {
    let mut cur = id.to_string();
    let mut seen = std::collections::BTreeSet::new();
    seen.insert(cur.clone());
    for _ in 0..32 {
        match aliases.get(&cur) {
            None => return cur,
            Some(n) if seen.contains(n) => return id.to_string(),
            Some(n) => {
                cur = n.clone();
                seen.insert(cur.clone());
            }
        }
    }
    id.to_string()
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
            aliases: load_aliases(dir),
            retired: Default::default(),
            fragments: Default::default(),
        })
    }

    /// The id an old `modelId` stands for now: itself, or its keeper through `aliases.json`.
    pub fn resolve_id(&self, id: &str) -> String {
        resolve_alias(id, &self.aliases)
    }

    /// The entry with catalog id `id`, following `aliases.json` when the id was dropped as a duplicate. The bool is
    /// true when the entry was found through an alias (its `mpn` is then the definition name to use, not the part's).
    ///
    /// An id the library no longer lists because it is not a real part (a helper sub-model, a PDK cell, a generic block:
    /// `fragments.json`, tools/model-index/nonparts_apply.py) is still found there, so a circuit saved with it by id
    /// resolves to the same file and definition as before (docs/COMPATIBILITY.md); [`Catalog::entries`] does not list it.
    pub fn find_id(&self, id: &str) -> Option<(Entry, bool)> {
        let find = |want: &str| self.kinds().into_iter().find_map(|k| self.entries(&k).ok().and_then(|es| es.into_iter().find(|e| e.id == want)));
        if let Some(e) = find(id) {
            return Some((e, false));
        }
        let to = self.resolve_id(id);
        if to != id {
            if let Some(e) = find(&to) {
                return Some((e, true));
            }
        }
        let frag = self.fragments.get_or_init(|| load_fragments(&self.dir));
        if let Some(e) = frag.get(id) {
            return Some((e.clone(), false));
        }
        if to != id {
            return frag.get(&to).map(|e| (e.clone(), true));
        }
        None
    }

    /// The retired entry `id` stands for: itself, or the keeper of the duplicate it was dropped for (`aliases.json`),
    /// when that entry was retired. The bool is true when the match came through an alias. `None` for an id the
    /// catalog still lists or has never heard of.
    pub fn retired_of(&self, id: &str) -> Option<(&Retired, bool)> {
        let all = self.retired.get_or_init(|| load_retired(&self.dir));
        if let Some(r) = all.get(id) {
            return Some((r, false));
        }
        let to = self.resolve_id(id);
        if to == id {
            return None;
        }
        all.get(&to).map(|r| (r, true))
    }

    /// Retired entries named `mpn` (any case): `bspice models show <mpn>` for a part that is no longer listed.
    pub fn retired_by_mpn(&self, mpn: &str) -> Vec<&Retired> {
        let all = self.retired.get_or_init(|| load_retired(&self.dir));
        all.values().filter(|r| r.mpn.eq_ignore_ascii_case(mpn)).collect()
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
        for f in self.files.get(kind).ok_or_else(|| format!("The catalog has no kind `{kind}`. Kinds: {}.", self.kinds().join(", ")))? {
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
/// and `/opt/betterspice/models`, and on macOS `~/Library/Application Support/BetterSPICE/models` and
/// `/Library/Application Support/BetterSPICE/models` (where the Full .pkg puts it).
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
        #[cfg(target_os = "macos")]
        v.push(d.join("..").join("Resources").join("models"));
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
    // macOS: outside the signed app, so an update (the whole app) never carries or removes it
    #[cfg(target_os = "macos")]
    {
        if let Some(h) = std::env::var_os("HOME") {
            v.push(PathBuf::from(h).join("Library/Application Support/BetterSPICE/models"));
        }
        v.push(PathBuf::from("/Library/Application Support/BetterSPICE/models"));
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
    // D57: an absolute root written on another system is absolute here too: a Windows drive (`D:/...`) or UNC path
    // on Linux and macOS, a POSIX one (`/home/...`) on Windows. Joined to a base it named a folder below the base
    let b = spec.as_bytes();
    let foreign = (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'/') || spec.starts_with('/');
    if p.is_absolute() || foreign {
        if p.is_absolute() && p.is_dir() {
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
        // an absolute root from another machine: retried by its tail (D57: a drive path on Linux and macOS, a POSIX
        // path on Windows)
        assert_eq!(resolve_root("D:\\Other\\BetterSPICE\\library\\raw", &bases), b.join("library/raw"));
        assert_eq!(resolve_root("/home/other/BetterSPICE/sources/models/KiCad", &bases), a.join("sources/models/KiCad"));
        // missing on every base: the foreign path itself, never a folder below a base
        assert_eq!(resolve_root("D:/Other/nothing", &bases), PathBuf::from("D:/Other/nothing"));
        // ${VAR}: environment expansion
        std::env::set_var("BS_ROOT_TEST_VAR", &a);
        assert_eq!(resolve_root("${BS_ROOT_TEST_VAR}/sources/models/KiCad", &bases), a.join("sources/models/KiCad"));
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn old_ids_resolve_through_aliases() {
        let t = std::env::temp_dir().join(format!("bs-aliases-{}", std::process::id()));
        std::fs::create_dir_all(&t).unwrap();
        let e = |id: &str, mpn: &str| format!(r#"{{"id":"{id}","mpn":"{mpn}","kind":"npn","file":"a/{mpn}.lib","line":1,"source":"raw","type":"model:NPN"}}"#);
        std::fs::write(t.join("categories.json"), r#"{"sources":{"raw":{"root":"library/raw"}},"files":{"npn":["models-npn.json"]}}"#).unwrap();
        std::fs::write(t.join("models-npn.json"), format!("[{},{}]", e("keep1", "13003"), e("keep2", "2N3904"))).unwrap();
        // a dropped duplicate, a chain (old -> dropped -> keeper), a cycle and an alias to nowhere
        std::fs::write(t.join("aliases.json"), r#"{"generated":"x","aliases":{"dup1":"keep1","old0":"dup2","dup2":"keep2","c1":"c2","c2":"c1","gone":"nowhere"}}"#).unwrap();
        let c = Catalog::open(&t).unwrap();
        assert_eq!(c.resolve_id("dup1"), "keep1");
        assert_eq!(c.resolve_id("old0"), "keep2");
        assert_eq!(c.resolve_id("keep1"), "keep1");
        assert_eq!(c.resolve_id("c1"), "c1");
        let (hit, via) = c.find_id("keep2").unwrap();
        assert_eq!((hit.id.as_str(), via), ("keep2", false));
        let (hit, via) = c.find_id("old0").unwrap();
        assert_eq!((hit.id.as_str(), hit.mpn.as_str(), via), ("keep2", "2N3904", true));
        assert!(c.find_id("gone").is_none());
        assert!(c.find_id("c1").is_none());
        // no aliases.json: plain lookups only
        std::fs::remove_file(t.join("aliases.json")).unwrap();
        let c = Catalog::open(&t).unwrap();
        assert!(c.aliases.is_empty() && c.find_id("dup1").is_none() && c.find_id("keep1").is_some());
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn ids_taken_out_as_non_parts_still_resolve_but_are_not_listed() {
        // NP1 (21 Nov): a helper sub-model taken out of the library (fragments.json) that a saved circuit names by
        // modelId resolves to its file and line as before; a dropped duplicate of it too; the library lists stay without it
        let t = std::env::temp_dir().join(format!("bs-frag-{}", std::process::id()));
        std::fs::create_dir_all(&t).unwrap();
        std::fs::write(t.join("categories.json"), r#"{"sources":{"raw":{"root":"library/raw"}},"files":{"diode":["models-diode.json"]}}"#).unwrap();
        std::fs::write(t.join("models-diode.json"), r#"[{"id":"real","mpn":"1N4148","kind":"diode","file":"a.lib","line":1,"source":"raw","type":"model:D"}]"#).unwrap();
        let frags = [
            r#"{"id":"h1","mpn":"DX6262","kind":"diode","source":"raw","file":"nat/NATIONALSEMI.lib","line":4094,"pins":[],"type":"model:D","audit":true,"nonpart":"helper"}"#,
            r#"{"id":"old","mpn":"BLK","kind":"other","source":"raw","file":"ti/x.lib","line":7,"pins":["1","2"],"parents":["X"],"reason":"building block"}"#,
            r#"{"id":"bad","mpn":"NOFILE"}"#,
        ];
        std::fs::write(t.join("fragments.json"), format!("[{}]", frags.join(","))).unwrap();
        std::fs::write(t.join("aliases.json"), r#"{"aliases":{"dupofh1":"h1"}}"#).unwrap();
        let c = Catalog::open(&t).unwrap();
        let (e, via) = c.find_id("h1").unwrap();
        assert_eq!((e.mpn.as_str(), e.file.as_str(), e.line, e.ty.as_str(), via), ("DX6262", "nat/NATIONALSEMI.lib", 4094, "model:D", false));
        assert_eq!(c.path_of(&e), Some(c.roots["raw"].join("nat/NATIONALSEMI.lib")));
        let (e, via) = c.find_id("dupofh1").unwrap();
        assert_eq!((e.id.as_str(), via), ("h1", true));
        // an index.py fragment row without `type` still resolves; a row without a file does not
        let (e, _) = c.find_id("old").unwrap();
        assert_eq!((e.mpn.as_str(), e.ty.as_str(), e.pins.len()), ("BLK", "", 2));
        assert!(c.find_id("bad").is_none() && c.find_id("nowhere").is_none());
        // listed entries win, and the library lists only them
        assert_eq!(c.find_id("real").unwrap().0.mpn, "1N4148");
        assert_eq!(c.entries("diode").unwrap().iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), vec!["real"]);
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn renamed_entries_are_found_by_their_part_number() {
        // HJ1: the model audit keeps 2N3904 as the definition 2N3904_Cordell with `"part": "2N3904"`; the library search
        // matches `part` (ui/src/panels/library/catalog.ts), `models info 2N3904` / `models show` / MCP model_info said
        // "No model `2N3904`"
        let t = std::env::temp_dir().join(format!("bs-partname-{}", std::process::id()));
        std::fs::create_dir_all(&t).unwrap();
        std::fs::write(t.join("categories.json"), r#"{"sources":{"raw":{"root":"library/raw"}},"files":{"npn":["models-npn.json"]}}"#).unwrap();
        std::fs::write(t.join("models-npn.json"), r#"[{"id":"k1","mpn":"2N3904_Cordell","part":"2N3904","kind":"npn","file":"a.lib","line":1,"source":"raw","type":"model:NPN"},{"id":"k2","mpn":"BC547","kind":"npn","file":"a.lib","line":2,"source":"raw","type":"model:NPN"}]"#).unwrap();
        let c = Catalog::open(&t).unwrap();
        let es = c.entries("npn").unwrap();
        assert_eq!(es[0].part.as_deref(), Some("2N3904"));
        assert!(es[0].named("2n3904") && es[0].named("2N3904_CORDELL") && !es[0].named("BC547"));
        assert!(es[1].named("bc547") && es[1].part.is_none());
        let v = crate::info::model_info(&c, "2N3904", None).unwrap();
        assert_eq!((v["matches"].as_u64(), v["models"][0]["id"].as_str()), (Some(1), Some("k1")));
        // the entry serialises its part number again (models show prints it)
        assert!(serde_json::to_string(&es[0]).unwrap().contains(r#""part":"2N3904""#));
        assert!(!serde_json::to_string(&es[1]).unwrap().contains(r#""part""#));
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn retired_ids_and_their_duplicates_report_the_reason() {
        let t = std::env::temp_dir().join(format!("bs-retired-{}", std::process::id()));
        std::fs::create_dir_all(&t).unwrap();
        std::fs::write(t.join("categories.json"), r#"{"sources":{"raw":{"root":"library/raw"}},"files":{"opamp":["models-opamp.json"]}}"#).unwrap();
        std::fs::write(t.join("models-opamp.json"), r#"[{"id":"ok1","mpn":"OPOK","kind":"opamp","file":"a.lib","line":1,"source":"raw","type":"subckt"}]"#).unwrap();
        std::fs::write(t.join("aliases.json"), r#"{"aliases":{"dup":"gone","dup2":"dup","okdup":"ok1"}}"#).unwrap();
        std::fs::write(t.join("retired.json"), r#"{"retired":{"gone":{"mpn":"OPGONE","kind":"opamp","maker":"Acme","reason":"Runs, but no pin order tried regulates."}}}"#).unwrap();
        let c = Catalog::open(&t).unwrap();
        // the keeper retired: the id itself, a dropped duplicate and a chain of duplicates all say why
        let (r, via) = c.retired_of("gone").unwrap();
        assert_eq!((r.mpn.as_str(), via), ("OPGONE", false));
        assert!(r.sentence().contains("OPGONE (opamp, Acme) was retired from the model catalog: Runs, but no pin order tried regulates."), "{}", r.sentence());
        assert_eq!(c.retired_of("dup").map(|(r, v)| (r.id.clone(), v)), Some(("gone".to_string(), true)));
        assert_eq!(c.retired_of("dup2").map(|(r, v)| (r.id.clone(), v)), Some(("gone".to_string(), true)));
        // still listed, or never known: not retired
        assert!(c.retired_of("ok1").is_none() && c.retired_of("okdup").is_none() && c.retired_of("nowhere").is_none());
        assert!(c.find_id("dup").is_none());
        assert_eq!(c.retired_by_mpn("opgone").len(), 1);
        // no retired.json and no broken folder: nothing is retired
        std::fs::remove_file(t.join("retired.json")).unwrap();
        let c = Catalog::open(&t).unwrap();
        assert!(c.retired_of("gone").is_none());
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
