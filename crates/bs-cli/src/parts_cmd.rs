//! `bspice parts list|show|new` and the MCP `list_parts` / `create_part` tools.
//! Listing works on raw JSON so it runs before `crates/bs-parts` lands; validation and templates use
//! bs-parts behind the cargo feature `parts`.
use crate::diag::DiagJson;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

/// `$BSPICE_PARTS`, else `parts/` in the current directory, an ancestor, or an ancestor of the executable.
pub fn find_parts_dir() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("BSPICE_PARTS").map(PathBuf::from) {
        if p.is_dir() {
            return Some(p);
        }
    }
    let mut starts = vec![];
    if let Ok(c) = std::env::current_dir() {
        starts.push(c);
    }
    if let Ok(e) = std::env::current_exe() {
        if let Some(d) = e.parent() {
            starts.push(d.to_path_buf());
        }
    }
    for s in starts {
        let mut cur: Option<&Path> = Some(&s);
        while let Some(d) = cur {
            if d.join("parts").is_dir() {
                return Some(d.join("parts"));
            }
            cur = d.parent();
        }
    }
    None
}

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut v: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    v.sort();
    for p in v {
        if p.is_dir() {
            collect(&p, out);
        } else if p.extension().map(|x| x == "bspart").unwrap_or(false) {
            out.push(p);
        }
    }
}

/// One line per part: path, mpn, manufacturer, kind, description. `query` filters case-insensitively.
pub fn list(dir: &Path, query: Option<&str>) -> Vec<Value> {
    let mut files = vec![];
    collect(dir, &mut files);
    let q = query.map(|s| s.to_ascii_lowercase());
    files
        .into_iter()
        .filter_map(|p| {
            let text = std::fs::read_to_string(&p).ok()?;
            let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            let id = &v["identity"];
            let item = json!({
                "path": p.to_string_lossy().replace('\\', "/"),
                "mpn": id["mpn"].as_str().unwrap_or(""),
                "manufacturer": id["manufacturer"].as_str().unwrap_or(""),
                "kind": v["kind"].as_str().unwrap_or(""),
                "description": id["description"].as_str().unwrap_or(""),
                "valid_json": !v.is_null(),
            });
            if let Some(q) = &q {
                let hay = format!("{} {} {} {} {}", item["mpn"], item["manufacturer"], item["kind"], item["description"], id["aliases"]).to_ascii_lowercase();
                if !hay.contains(q.as_str()) {
                    return None;
                }
            }
            Some(item)
        })
        .collect()
}

/// Resolve `name` as a path, or as an MPN / file stem inside the parts folder.
pub fn resolve(name: &str) -> Option<PathBuf> {
    let p = PathBuf::from(name);
    if p.is_file() {
        return Some(p);
    }
    let dir = find_parts_dir()?;
    let mut files = vec![];
    collect(&dir, &mut files);
    let n = name.to_ascii_lowercase();
    files.into_iter().find(|f| {
        f.file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase() == n).unwrap_or(false)
            || std::fs::read_to_string(f)
                .ok()
                .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                .and_then(|v| v["identity"]["mpn"].as_str().map(|m| m.to_ascii_lowercase() == n))
                .unwrap_or(false)
    })
}

/// Validate a `.bspart` text. Without the `parts` feature only JSON syntax and required keys are checked.
pub fn validate_text(text: &str) -> Vec<DiagJson> {
    let v: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(e) => return vec![DiagJson::error("E_PARSE", format!("The part is not valid JSON: {e}."), "Fix the JSON at that line and column.")],
    };
    let mut d = vec![];
    for k in ["bspart", "kind"] {
        if v.get(k).is_none() {
            d.push(DiagJson::error("E_PART", format!("The part has no \"{k}\" field."), format!("Add \"{k}\" (see docs/BSPART.md).")));
        }
    }
    d
}

pub fn run(pos: &[String], opts: &[(String, String)]) -> ExitCode {
    let opt = |names: &[&str]| opts.iter().rev().find(|(k, _)| names.contains(&k.as_str())).map(|(_, v)| v.clone());
    match pos.first().map(|s| s.as_str()) {
        Some("list") => {
            let dir = pos.get(1).map(PathBuf::from).or_else(find_parts_dir);
            let Some(dir) = dir else {
                eprintln!("bspice parts list: no parts/ folder found above the working directory; pass a folder or set BSPICE_PARTS.");
                return ExitCode::from(1);
            };
            let items = list(&dir, opt(&["query", "q"]).as_deref());
            for i in &items {
                println!("{i}");
            }
            eprintln!("{} part(s) in {}", items.len(), dir.display());
            ExitCode::SUCCESS
        }
        Some("show") => {
            let Some(name) = pos.get(1) else {
                eprintln!("bspice parts show: pass a .bspart path or an MPN.");
                return ExitCode::from(2);
            };
            let Some(p) = resolve(name) else {
                eprintln!("bspice parts show: no part file or MPN `{name}` found in the parts folder. Run `bspice parts list` to see what exists.");
                return ExitCode::from(1);
            };
            match std::fs::read_to_string(&p) {
                Ok(t) => {
                    println!("{t}");
                    let d = validate_text(&t);
                    for x in &d {
                        eprintln!("{}", x.to_value());
                    }
                    if d.iter().any(|x| x.is_error()) {
                        ExitCode::from(1)
                    } else {
                        ExitCode::SUCCESS
                    }
                }
                Err(e) => {
                    eprintln!("bspice parts show: cannot read {}: {e}.", p.display());
                    ExitCode::from(1)
                }
            }
        }
        Some("new") => {
            let Some(kind) = opt(&["template", "t", "kind"]) else {
                eprintln!("bspice parts new: pass --template <kind> (for example --template ldo).");
                return ExitCode::from(2);
            };
            match template(&kind) {
                Ok(v) => {
                    let text = serde_json::to_string_pretty(&v).unwrap_or_default();
                    match opt(&["o", "out"]) {
                        Some(p) => match std::fs::write(&p, text) {
                            Ok(()) => {
                                eprintln!("wrote {p}");
                                ExitCode::SUCCESS
                            }
                            Err(e) => {
                                eprintln!("bspice parts new: cannot write {p}: {e}.");
                                ExitCode::from(1)
                            }
                        },
                        None => {
                            println!("{text}");
                            ExitCode::SUCCESS
                        }
                    }
                }
                Err(m) => {
                    eprintln!("bspice parts new: {m}");
                    ExitCode::from(1)
                }
            }
        }
        _ => {
            eprintln!("usage: bspice parts list [dir] [--query text] | show <file.bspart|MPN> | new --template <kind> [-o file.bspart]");
            ExitCode::from(2)
        }
    }
}

/// A skeleton `.bspart` for a template kind.
pub fn template(kind: &str) -> Result<Value, String> {
    let k = kind.to_ascii_lowercase();
    Ok(json!({
        "bspart": "1.0",
        "kind": k,
        "identity": { "mpn": "", "manufacturer": "", "description": "" },
        "package": { "name": "", "pins": [] },
        "electrical": {},
        "provenance": { "note": format!("Created by `bspice parts new --template {k}`; fill the fields from the datasheet (see docs/BSPART.md).") }
    }))
}
