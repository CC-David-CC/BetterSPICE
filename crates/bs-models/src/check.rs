//! Whole-catalog integrity check (`bspice models check`): every catalog entry must resolve to a
//! readable file, a definition of that name and type at (or near) its line, an include closure with
//! nothing missing, the pin list the catalog shows, and an `encrypted` flag that matches the text.
//! The scan is parallel over files (one [`Library`] per file and its includes).

use crate::catalog::{default_search_dirs, Catalog, Entry};
use crate::parse::{DefRef, Library};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// Problem classes, most severe first. Entries with none of them are `ok`.
pub const CLASSES: &[(&str, &str)] = &[
    ("no_source", "the entry's source root is not in categories.json"),
    ("file_missing", "the file does not exist or cannot be read"),
    ("def_missing", "no .model / .subckt of that name in the file or its includes"),
    ("type_mismatch", "the definition is a different card (subckt vs model, or another model type)"),
    ("encrypted_unflagged", "the definition (or a subcircuit it uses) is encrypted but the catalog says it is not"),
    ("encrypted_false", "the catalog says encrypted but nothing in the closure is"),
    ("closure_incomplete", "a model or subcircuit the definition uses is defined nowhere (include missing)"),
    ("pins_mismatch", "the catalog pin list differs from the .subckt header"),
    ("kind_suspect", "the catalog kind does not fit the definition (model type or pin count)"),
    ("line_moved", "the definition exists but not at the catalog line"),
];

#[derive(Clone, Debug, Serialize)]
pub struct Finding {
    pub id: String,
    pub mpn: String,
    pub kind: String,
    pub group: String,
    pub class: &'static str,
    pub detail: String,
    pub at: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Report {
    pub entries: usize,
    pub files: usize,
    pub ok: usize,
    /// class -> count (an entry is counted under its most severe class only)
    pub by_class: BTreeMap<String, usize>,
    /// group (source folder) -> class -> count, `ok` included
    pub by_group: BTreeMap<String, BTreeMap<String, usize>>,
    /// vendor / dialect bucket (TI, ADI, LTspice, PSpice, HSPICE, KiCad, ...) -> class -> count
    pub by_bucket: BTreeMap<String, BTreeMap<String, usize>>,
    pub findings: Vec<Finding>,
    pub seconds: f64,
}

/// Source folder of an entry: the top folder under `library/raw`, else the source name.
pub fn group_of(e: &Entry) -> String {
    if e.source == "raw" {
        e.file.split('/').next().unwrap_or("raw").to_string()
    } else {
        e.source.clone()
    }
}

/// The library-panel buckets an entry falls in (vendor chips and dialects).
pub fn buckets_of(e: &Entry) -> Vec<&'static str> {
    let mut v = vec![];
    let m = e.manufacturer.as_deref().unwrap_or("").to_ascii_lowercase();
    if m.starts_with("texas instruments") || m == "ti" {
        v.push("TI");
    }
    if m.starts_with("analog devices") || m.starts_with("linear technology") || m.starts_with("maxim") {
        v.push("ADI");
    }
    v.push(match e.dialect.as_str() {
        "ltspice" => "LTspice",
        "pspice" => "PSpice",
        "hspice" => "HSPICE",
        _ => "SPICE (generic)",
    });
    if e.source == "kicad" {
        v.push("KiCad");
    }
    if e.source == "ltspice" {
        v.push("LTspice install");
    }
    v
}

/// Model types a catalog kind may hold.
fn kind_fits_model(kind: &str, mtype: &str, card: &str) -> bool {
    let pchan = card.to_ascii_lowercase().split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w == "pchan");
    match mtype {
        "D" => matches!(kind, "diode" | "zener" | "schottky" | "led"),
        "NPN" => kind == "npn",
        "PNP" | "LPNP" => kind == "pnp",
        "NMOS" => kind == "nmos",
        "PMOS" => kind == "pmos",
        "VDMOS" => kind == if pchan { "pmos" } else { "nmos" },
        "NJF" | "PJF" | "NMF" | "PMF" => kind == "jfet",
        _ => true,
    }
}

/// Pin counts that make sense for a subcircuit of a catalog kind (None = any).
fn kind_pin_range(kind: &str) -> Option<(usize, usize)> {
    Some(match kind {
        "diode" | "zener" | "schottky" | "led" => (2, 4),
        "npn" | "pnp" => (3, 6),
        "nmos" | "pmos" => (3, 7),
        "jfet" => (3, 4),
        "opamp" => (5, 12),
        "comparator" => (4, 10),
        "regulator" => (2, 40),
        "reference" => (2, 10),
        "timer" => (6, 16),
        _ => return None,
    })
}

/// Check one file's entries.
fn check_file(path: &PathBuf, es: &[Entry], out: &mut Vec<Finding>, ok: &mut Vec<Entry>) {
    let mut lib = Library::with_search(default_search_dirs());
    let f = lib.load_file(path);
    for e in es {
        let mut push = |class: &'static str, detail: String, at: String| {
            out.push(Finding { id: e.id.clone(), mpn: e.mpn.clone(), kind: e.kind.clone(), group: group_of(e), class, detail, at });
        };
        let at0 = format!("{}:{}", path.display(), e.line);
        let Some(f) = f else {
            push("file_missing", format!("cannot read {}", path.display()), at0);
            continue;
        };
        if let Some((ln, mk)) = &lib.files[f].encrypted {
            // whole-file LTspice encryption: nothing can be parsed, only the flag can be checked
            if !e.encrypted {
                push("encrypted_unflagged", format!("{mk} (file line {ln})"), at0);
            } else {
                ok.push(e.clone());
            }
            continue;
        }
        let want_sub = e.is_subckt();
        let name_ok = |n: &str| n.eq_ignore_ascii_case(&e.mpn);
        let mut moved = false;
        let def = match lib.at_line(f, e.line) {
            Some(DefRef::Subckt(i)) if want_sub && name_ok(&lib.subckts[i].name) => Some(DefRef::Subckt(i)),
            Some(DefRef::Model(i)) if !want_sub && name_ok(&lib.models[i].name) => Some(DefRef::Model(i)),
            _ => {
                // the line holds something else: find the name in this file, then anywhere (includes)
                let found = if want_sub {
                    lib.subckts.iter().position(|s| s.file == f && name_ok(&s.name)).map(DefRef::Subckt)
                } else {
                    lib.models.iter().position(|m| m.file == f && name_ok(&m.name) && m.parent.is_none()).map(DefRef::Model)
                };
                if found.is_some() {
                    moved = true;
                }
                found
            }
        };
        let Some(def) = def else {
            // definitions inside a top-level `.protect` region are hidden from the parser; the catalog lists them
            // as encrypted, which is all the user can be told
            if e.encrypted && lib.diags.iter().any(|d| d.code == "E_ENCRYPTED" && d.file == lib.files[f].display) {
                ok.push(e.clone());
                continue;
            }
            // a definition of the other card type with this name is a type mismatch, not a missing one
            let other = if want_sub { lib.find_model(&e.mpn, Some(f)).map(|i| format!("found .model {} {}", lib.models[i].name, lib.models[i].mtype)) } else { lib.find_subckt(&e.mpn, Some(f)).map(|i| format!("found .subckt {}", lib.subckts[i].name)) };
            match other {
                Some(o) => push("type_mismatch", format!("catalog type {}, {o}", e.ty), at0),
                None => push("def_missing", format!("no {} {} in the file ({} subckts, {} models parsed)", if want_sub { ".subckt" } else { ".model" }, e.mpn, lib.subckts.iter().filter(|s| s.file == f).count(), lib.models.iter().filter(|m| m.file == f).count()), at0),
            }
            continue;
        };
        let deck = crate::deck::closure_full(&mut lib, def);
        let def_enc = match def {
            DefRef::Subckt(i) => lib.subckts[i].encrypted.is_some(),
            DefRef::Model(i) => lib.models[i].encrypted,
        };
        let enc = def_enc || deck.encrypted.is_some();
        let mut problems: Vec<(&'static str, String)> = vec![];
        if let DefRef::Model(i) = def {
            let m = &lib.models[i];
            let want = e.model_type();
            if !want.eq_ignore_ascii_case(&m.mtype) && !(want == "LPNP" && m.mtype == "PNP") {
                problems.push(("type_mismatch", format!("catalog model:{want}, file has {}", m.mtype)));
            } else if !kind_fits_model(&e.kind, &m.mtype.to_ascii_uppercase(), &m.card) {
                problems.push(("kind_suspect", format!("kind {} for a {} model", e.kind, m.mtype)));
            }
        }
        if enc && !e.encrypted {
            let (fi, ln, mk) = deck.encrypted.clone().unwrap_or((f, e.line, "encrypted".into()));
            problems.push(("encrypted_unflagged", format!("{mk} at {}:{ln}", lib.display(fi))));
        }
        if !enc && e.encrypted {
            problems.push(("encrypted_false", "no encrypted block in the definition or anything it uses".into()));
        }
        if !enc && !deck.missing.is_empty() {
            let mut names: Vec<String> = deck.missing.iter().map(|(n, fi, ln)| format!("{n} ({}:{ln})", lib.display(*fi).rsplit('/').next().unwrap_or(""))).collect();
            names.dedup();
            names.truncate(4);
            problems.push(("closure_incomplete", format!("undefined: {}", names.join(", "))));
        }
        if let DefRef::Subckt(i) = def {
            let s = &lib.subckts[i];
            if s.pins != e.pins {
                problems.push(("pins_mismatch", format!("catalog [{}], header [{}]", e.pins.join(" "), s.pins.join(" "))));
            }
            if let Some((lo, hi)) = kind_pin_range(&e.kind) {
                let n = s.pins.len();
                if n < lo || n > hi {
                    problems.push(("kind_suspect", format!("kind {} with {n} pins ({})", e.kind, s.pins.join(" "))));
                }
            }
        }
        if moved {
            let line = match def {
                DefRef::Subckt(i) => lib.subckts[i].line,
                DefRef::Model(i) => lib.models[i].line,
            };
            problems.push(("line_moved", format!("defined at line {line}")));
        }
        if problems.is_empty() {
            ok.push(e.clone());
        } else {
            // most severe first: the order of CLASSES
            problems.sort_by_key(|(c, _)| CLASSES.iter().position(|(k, _)| k == c).unwrap_or(99));
            let detail = problems.iter().map(|(c, d)| format!("{c}: {d}")).collect::<Vec<_>>().join("; ");
            push(problems[0].0, detail, at0);
        }
    }
}

/// Scan every entry of `kinds` with `jobs` threads. `progress` is called with (files done, files).
pub fn check(cat: &Catalog, kinds: &[String], jobs: usize, progress: &(dyn Fn(usize, usize) + Sync)) -> Result<Report, String> {
    let t0 = std::time::Instant::now();
    let mut entries = vec![];
    for k in kinds {
        entries.extend(cat.entries(k)?);
    }
    let mut rep = Report { entries: entries.len(), ..Report::default() };
    let mut by_file: BTreeMap<(String, String), Vec<Entry>> = BTreeMap::new();
    let mut findings = vec![];
    for e in entries {
        if !cat.roots.contains_key(&e.source) {
            findings.push(Finding { id: e.id.clone(), mpn: e.mpn.clone(), kind: e.kind.clone(), group: group_of(&e), class: "no_source", detail: format!("source `{}` has no root", e.source), at: e.file.clone() });
            continue;
        }
        by_file.entry((e.source.clone(), e.file.clone())).or_default().push(e);
    }
    let work: Vec<(PathBuf, Vec<Entry>)> = by_file.into_values().map(|v| (cat.path_of(&v[0]).unwrap_or_default(), v)).collect();
    rep.files = work.len();
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let shared = Mutex::new((findings, Vec::<Entry>::new()));
    std::thread::scope(|sc| {
        for _ in 0..jobs.max(1) {
            sc.spawn(|| {
                let (mut fo, mut ok) = (vec![], vec![]);
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some((p, es)) = work.get(i) else { break };
                    // a parser panic on one vendor file must not lose the whole scan
                    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        let (mut a, mut b) = (vec![], vec![]);
                        check_file(p, es, &mut a, &mut b);
                        (a, b)
                    }));
                    match r {
                        Ok((a, b)) => {
                            fo.extend(a);
                            ok.extend(b);
                        }
                        Err(_) => {
                            for e in es {
                                fo.push(Finding { id: e.id.clone(), mpn: e.mpn.clone(), kind: e.kind.clone(), group: group_of(e), class: "def_missing", detail: "the parser panicked on this file".into(), at: p.display().to_string() });
                            }
                        }
                    }
                    let d = done.fetch_add(1, Ordering::Relaxed) + 1;
                    progress(d, work.len());
                }
                let mut g = crate::pool::lock(&shared);
                g.0.extend(fo);
                g.1.extend(ok);
            });
        }
    });
    let (findings, ok) = shared.into_inner().unwrap();
    for e in &ok {
        *rep.by_group.entry(group_of(e)).or_default().entry("ok".into()).or_insert(0) += 1;
        for b in buckets_of(e) {
            *rep.by_bucket.entry(b.into()).or_default().entry("ok".into()).or_insert(0) += 1;
        }
    }
    rep.ok = ok.len();
    for f in &findings {
        *rep.by_class.entry(f.class.into()).or_insert(0) += 1;
        *rep.by_group.entry(f.group.clone()).or_default().entry(f.class.into()).or_insert(0) += 1;
    }
    rep.findings = findings;
    rep.findings.sort_by(|a, b| (a.class, &a.group, &a.mpn).cmp(&(b.class, &b.group, &b.mpn)));
    rep.seconds = t0.elapsed().as_secs_f64();
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(mpn: &str, kind: &str, ty: &str, line: usize, pins: &[&str], enc: bool) -> Entry {
        Entry { id: mpn.into(), mpn: mpn.into(), kind: kind.into(), manufacturer: None, dialect: "pspice".into(), encrypted: enc, pins: pins.iter().map(|s| s.to_string()).collect(), file: "t.lib".into(), line, description: String::new(), source: "s".into(), ty: ty.into(), replaced_by: None, part: None }
    }

    #[test]
    fn classifies_each_problem() {
        let dir = std::env::temp_dir().join(format!("bs-check-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("t.lib");
        std::fs::write(
            &p,
            "* t\n.model D1 D(IS=1n)\n.model Q1 PNP(BF=100)\n.subckt OA 1 2 3 4 5\nX1 1 2 NOWHERE\n.ends\n.subckt ENC a b\n$CDNENCSTART\n00\n$CDNENCFINISH\n.ends\n.subckt GOOD a b c\nD1 a b D1\n.ends\n",
        )
        .unwrap();
        let es = vec![
            entry("D1", "diode", "model:D", 2, &[], false),
            entry("Q1", "npn", "model:NPN", 3, &[], false),
            entry("OA", "opamp", "subckt", 4, &["1", "2", "3", "4", "5"], false),
            entry("ENC", "other", "subckt", 7, &["a", "b"], false),
            entry("GOOD", "diode", "subckt", 12, &["a", "b"], false),
            entry("GOOD", "other", "subckt", 13, &["a", "b", "c"], true),
            entry("NONE", "other", "subckt", 1, &[], false),
        ];
        let (mut f, mut ok) = (vec![], vec![]);
        check_file(&p, &es, &mut f, &mut ok);
        let cls: Vec<(&str, &str)> = f.iter().map(|x| (x.mpn.as_str(), x.class)).collect();
        assert_eq!(ok.len(), 1, "{cls:?}");
        assert!(cls.contains(&("Q1", "type_mismatch")), "{cls:?}");
        assert!(cls.contains(&("OA", "closure_incomplete")), "{cls:?}");
        assert!(cls.contains(&("ENC", "encrypted_unflagged")), "{cls:?}");
        assert!(cls.contains(&("GOOD", "pins_mismatch")), "{cls:?}");
        assert!(cls.contains(&("GOOD", "encrypted_false")), "{cls:?}");
        assert!(cls.contains(&("NONE", "def_missing")), "{cls:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
