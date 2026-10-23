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
            // an unreadable part used to vanish from the list without a word
            let text = match crate::fsx::read_text(&p) {
                Ok(t) => t,
                Err(e) => {
                    eprintln!("bspice parts list: skipped {e}");
                    return None;
                }
            };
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

/// Validate a `.bspart` text with crates/bs-parts (errors and warnings, each naming the JSON path).
pub fn validate_text(text: &str) -> Vec<DiagJson> {
    let conv = |i: &bs_parts::Issue| {
        let fix = format!("Correct `{}` (see docs/BSPART.md and the template for this kind).", i.path);
        let msg = if i.path.is_empty() || i.message.contains(&i.path) { i.message.clone() } else { format!("{}: {}", i.path, i.message) };
        if i.is_error() {
            DiagJson::error("E_PART", msg, fix)
        } else {
            DiagJson::warning("W_PART", msg, fix)
        }
    };
    match bs_parts::load_with_warnings(text) {
        Ok((_, warnings)) => warnings.iter().map(conv).collect(),
        Err(issues) => issues.iter().map(conv).collect(),
    }
}

pub fn run(pos: &[String], opts: &[(String, String)]) -> ExitCode {
    let opt = |names: &[&str]| opts.iter().rev().find(|(k, _)| names.contains(&k.as_str())).map(|(_, v)| v.clone());
    match pos.first().map(|s| s.as_str()) {
        Some("validate") => {
            if pos.len() < 2 {
                eprintln!("bspice parts validate: pass one or more .bspart files or folders.");
                return ExitCode::from(2);
            }
            let mut files = vec![];
            for a in &pos[1..] {
                let p = PathBuf::from(a);
                if p.is_dir() {
                    collect(&p, &mut files);
                } else if p.exists() {
                    files.push(p);
                } else {
                    println!("{}", DiagJson::error("E_FILE", format!("{a} does not exist."), "Pass an existing .bspart file or folder.").to_value());
                    return ExitCode::from(1);
                }
            }
            let (mut errs, mut warns) = (0, 0);
            for f in &files {
                let fs = f.to_string_lossy().replace('\\', "/");
                let d = match crate::fsx::read_text(f) {
                    Ok(t) => validate_text(&t),
                    Err(e) => vec![DiagJson::error("E_FILE", e, "Pass a .bspart file (UTF-8 JSON).")],
                };
                for x in &d {
                    let mut v = x.to_value();
                    if let Value::Object(m) = &mut v {
                        m.insert("file".into(), Value::String(fs.clone()));
                    }
                    println!("{v}");
                    if x.is_error() {
                        errs += 1;
                    } else {
                        warns += 1;
                    }
                }
            }
            eprintln!("validated {} part file(s): {errs} error(s), {warns} warning(s)", files.len());
            if errs > 0 {
                ExitCode::from(1)
            } else {
                ExitCode::SUCCESS
            }
        }
        Some("list") => {
            let dir = pos.get(1).map(PathBuf::from).or_else(find_parts_dir);
            let Some(dir) = dir else {
                eprintln!("bspice parts list: no parts/ folder found above the working directory; pass a folder or set BSPICE_PARTS.");
                return ExitCode::from(1);
            };
            if !dir.is_dir() {
                eprintln!("bspice parts list: {} is not a folder. Pass an existing parts folder, or no argument to use the repository's parts/.", dir.display());
                return ExitCode::from(1);
            }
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
            match crate::fsx::read_text(&p) {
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
        Some("quick") => {
            // bspice parts quick <kind> vf=1.0 if=1 ...   |   bspice parts quick defaults <type> [variant]   (owned by AG5, bs-parts quick.rs)
            if pos.get(1).map(|s| s.as_str()) == Some("defaults") {
                let Some(t) = pos.get(2) else {
                    eprintln!("bspice parts quick defaults: pass a device type, e.g. `defaults diode zener`.");
                    return ExitCode::from(2);
                };
                return match bs_parts::basic_defaults(t, pos.get(3).map(|s| s.as_str())) {
                    Some(m) => { println!("{}", Value::Object(m)); ExitCode::SUCCESS }
                    None => { eprintln!("bspice parts quick defaults: no basic defaults for {t} {}.", pos.get(3).map(|s| s.as_str()).unwrap_or("")); ExitCode::from(1) }
                };
            }
            let Some(kind) = pos.get(1) else {
                let kinds: Vec<String> = bs_parts::QUICK_KINDS.iter().map(|(k, f)| format!("  {k}: {f}")).collect();
                eprintln!("bspice parts quick <kind> key=value ...  (SI units)\n{}", kinds.join("\n"));
                return ExitCode::from(2);
            };
            let mut fields = serde_json::Map::new();
            for kv in &pos[2..] {
                let Some((k, v)) = kv.split_once('=') else {
                    eprintln!("bspice parts quick: `{kv}` is not key=value (for example vf=0.7).");
                    return ExitCode::from(2);
                };
                fields.insert(k.to_string(), v.parse::<f64>().map(Value::from).unwrap_or_else(|_| Value::from(v)));
            }
            match bs_parts::quick_model(kind, &fields) {
                Ok(q) => { println!("{}", serde_json::to_string_pretty(&q).unwrap_or_default()); ExitCode::SUCCESS }
                Err(d) => { eprintln!("{}", serde_json::to_string(&d).unwrap_or_default()); ExitCode::from(1) }
            }
        }
        _ => {
            eprintln!("usage: bspice parts list [dir] [--query text] | show <file.bspart|MPN> | validate <file.bspart|dir>... | new --template <kind> [-o file.bspart] | quick <kind> key=value ... | quick defaults <type> [variant]");
            ExitCode::from(2)
        }
    }
}

/// A skeleton `.bspart` for a template (matched by template name or kind, e.g. `ldo`, `regulator.ldo`).
pub fn template(kind: &str) -> Result<Value, String> {
    let k = kind.to_ascii_lowercase();
    let all = bs_parts::templates();
    let t = all
        .iter()
        .find(|t| t.name.eq_ignore_ascii_case(&k) || t.kind.eq_ignore_ascii_case(&k))
        .or_else(|| all.iter().find(|t| t.kind.to_ascii_lowercase().ends_with(&format!(".{k}"))))
        .ok_or_else(|| {
            format!(
                "No part template `{kind}`. Templates: {}.",
                all.iter().map(|t| t.name.as_str()).collect::<Vec<_>>().join(", ")
            )
        })?;
    let mut sections: serde_json::Map<String, Value> = serde_json::Map::new();
    for f in &t.fields {
        let entry = json!({ "typ": null, "unit": f.unit, "note": format!("{} ({}): {}", f.label, if f.required { "required" } else { "optional" }, f.datasheet_hint) });
        let sec = f.section();
        if sec == "package.fields" {
            continue;
        }
        sections.entry(sec.to_string()).or_insert_with(|| json!({}))[&f.key] = entry;
    }
    let pins: Vec<Value> = t.pins.iter().enumerate().map(|(i, p)| json!({ "number": (i + 1).to_string(), "name": p, "function": p })).collect();
    let mut v = json!({
        "bspart": "1.0",
        "kind": t.kind,
        "identity": { "mpn": "", "manufacturer": "", "description": "" },
        "package": { "name": "", "pins": pins },
        "provenance": { "note": format!("Created by `bspice parts new --template {}`; fill every value from the datasheet (hints in each field's note).", t.name) }
    });
    for (k, s) in sections {
        v[k] = s;
    }
    Ok(v)
}
