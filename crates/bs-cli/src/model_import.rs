//! `bspice models import` and the MCP `import_model` tool: a maker's model file (with or without its
//! LTspice `.asy` symbol, as loose files, a folder or the maker's zip) becomes one ready `.bspart`, and on request the
//! same part is written into the user library or placed into a `.bsc` circuit. Headless only: it reads files on this
//! machine (or an upload) and writes only where `out` / `save` / `place` say.
//!
//! The pile is sorted by [`bs_import::pile`], the model read by [`bs_models::usermodel`], the symbol converted by
//! [`bs_import::modelsym::symbol_from_asy`], and the mapping into a `.bsc` part is [`bs_parts::to_bsc_part`], the same
//! code the app's place path uses. docs/MODELS.md, "Import a model file".

use crate::diag::ToolError;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use bs_import::modelsym::{symbol_from_asy, ImportedSymbol};
use bs_import::pile::{self, Class, PileFile};
use bs_models::parse::Library;
use bs_models::usermodel::{self, UserModel};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::diag::DiagJson;

// ---------------------------------------------------------------- codes (the design's table, docs/MODELS.md)

pub const E_MODEL_NONE: &str = "E_IMPORT_MODEL_NONE";
pub const E_MODEL_SYMBOL: &str = "E_IMPORT_MODEL_SYMBOL";
pub const E_MODEL_PICTURE: &str = "E_IMPORT_MODEL_PICTURE";
pub const E_MODEL_SCHEMATIC: &str = "E_IMPORT_MODEL_SCHEMATIC";
pub const E_MODEL_NETLIST: &str = "E_IMPORT_MODEL_NETLIST";
pub const E_MODEL_EMPTY: &str = "E_IMPORT_MODEL_EMPTY";
pub const E_MODEL_FILE: &str = "E_FILE";
pub const E_MODEL_PART_EXISTS: &str = "E_IMPORT_PART_EXISTS";
pub const E_MODEL_PLACE: &str = "E_IMPORT_PLACE";
pub const E_MODEL_PART: &str = "E_PART";
pub const W_SYMBOL_EDGE: &str = "W_IMPORT_SYMBOL_EDGE";
pub const W_SYMBOL_UNFIT: &str = "W_IMPORT_SYMBOL_UNFIT";
pub const W_MODEL_MULTI: &str = "W_IMPORT_MODEL_MULTI";
pub const W_MODEL_LEFT_OUT: &str = "W_IMPORT_MODEL_LEFT_OUT";

/// What `import` takes: the pile's bytes and where (if anywhere) to write.
#[derive(Default, Clone, Debug)]
pub struct Request {
    /// The pile: plain names (no path) and bytes.
    pub entries: Vec<(String, Vec<u8>)>,
    /// `--model`: the `.subckt`/`.model` name when the file holds several.
    pub model: Option<String>,
    /// `--name`: the MPN to record (else the definition name / file stem).
    pub mpn: Option<String>,
    /// `--out`: a `.bspart` file, or a folder to write `<mpn-slug>.bspart` in.
    pub out: Option<PathBuf>,
    /// `--place`: a `.bsc` circuit to add the part to.
    pub place: Option<PathBuf>,
    /// `--at`: the part's grid point in that circuit.
    pub at: Option<[i64; 2]>,
    /// `--id`: the part id in that circuit.
    pub id: Option<String>,
    /// `--save`: write the part to the user parts library.
    pub save: bool,
    /// `--replace`: overwrite an existing part file / symbol.
    pub replace: bool,
}

/// What one import produced.
#[derive(Clone, Debug)]
pub struct Outcome {
    pub summary: Value,
    pub part: Value,
    /// The `.bspart` file written by `--out`, if any.
    pub written_part: Option<String>,
    /// The user-library file written by `--save`, if any.
    pub written_library: Option<String>,
    /// `{circuit, id, at}` when `--place` was used.
    pub placed: Option<Value>,
    pub diags: Vec<DiagJson>,
}

impl Outcome {
    pub fn to_json(&self) -> Value {
        json!({
            "ok": true,
            "summary": self.summary,
            "part": self.part,
            "written": { "part": self.written_part, "library": self.written_library },
            "placed": self.placed,
            "diags": self.diags,
        })
    }

    /// The one-line human summary (stderr; `--quiet` drops it).
    pub fn human(&self) -> String {
        let s = &self.summary;
        let mut out = format!(
            "{} ({})",
            s["mpn"].as_str().unwrap_or("part"),
            s["manufacturer"].as_str().filter(|m| !m.is_empty()).unwrap_or("maker not named in the file")
        );
        out.push_str(&format!(": {}, {} pins, model {}", s["type"].as_str().unwrap_or("?"), s["pins"].as_array().map(|a| a.len()).unwrap_or(0), s["model"].as_str().unwrap_or("?")));
        if let Some(l) = s.get("live").filter(|l| !l.is_null()) {
            out.push_str(&format!(", live values {}", l["class"].as_str().unwrap_or("?")));
        } else {
            out.push_str(", model-only (Simulate runs it)");
        }
        if let Some(sym) = s.get("symbol").filter(|x| !x.is_null()) {
            out.push_str(&format!(", symbol {}", sym["source"].as_str().unwrap_or("?")));
        }
        if let Some(p) = &self.written_part {
            out.push_str(&format!(". Wrote {p}"));
        }
        if let Some(p) = &self.written_library {
            out.push_str(&format!(". Saved to the user library: {p}"));
        }
        if let Some(p) = &self.placed {
            out.push_str(&format!(". Placed {} in {}", p["id"].as_str().unwrap_or("?"), p["circuit"].as_str().unwrap_or("?")));
        }
        if !self.diags.is_empty() {
            out.push_str(&format!(" ({} warning(s))", self.diags.len()));
        }
        out
    }
}

fn dj(d: &bs_models::Diag) -> DiagJson {
    let sev = match d.severity {
        bs_models::Severity::Error => "Error",
        // a note the user should read never counts as a failure
        _ => "Warning",
    };
    DiagJson { severity: sev.into(), code: d.code.clone(), message: d.message.clone(), fix: fix_for(&d.code).into(), parts: vec![], at: vec![], time: None, apply: None }
}

/// A diagnostic of the pile sorter (a different `Diag` type from the model record's).
fn dj_import(d: &bs_import::Diag) -> DiagJson {
    DiagJson {
        severity: if d.is_error() { "Error".into() } else { "Warning".into() },
        code: d.code.clone(),
        message: d.message.clone(),
        fix: d.fix.clone(),
        parts: d.parts.clone(),
        at: d.at.clone(),
        time: d.time,
        apply: None,
    }
}

/// The fix a refusal of the model record suggests (the design's table, docs/MODELS.md).
fn fix_for(code: &str) -> &'static str {
    match code {
        usermodel::E_MODEL_AMBIGUOUS => "Run `bspice models parse <file>` to list the definitions, then pass one with --model <name>.",
        usermodel::E_MODEL_NOT_FOUND => "Run `bspice models parse <file>` to list the definitions, then pass one with --model <name>.",
        usermodel::E_MODEL_ENCRYPTED => "Ask the maker for an unencrypted model of the same part.",
        usermodel::E_MODEL_CARD => "Import the whole library folder or zip, or pass --model with a definition that has its card.",
        usermodel::E_MODEL_EXPR => "Fix the model value, or import the file that defines the parameter.",
        usermodel::E_MODEL_UNSUPPORTED => "Pick an unencrypted model the converter can represent, or report the model.",
        usermodel::E_MODEL_TYPE => "Import a BJT, MOSFET, JFET, diode or zener model, or use the app's Assign model.",
        usermodel::E_MODEL_BIG => "Import the single model's own file, not the whole library.",
        usermodel::E_MODEL_AKO => "Import the file that defines the base, or import the whole zip.",
        _ => "Nothing to do.",
    }
}

fn warning(code: &str, message: impl Into<String>, fix: impl Into<String>) -> DiagJson {
    DiagJson::warning(code, message, fix)
}

fn error(code: &str, message: impl Into<String>, fix: impl Into<String>) -> DiagJson {
    DiagJson::error(code, message, fix)
}

// ---------------------------------------------------------------- the import

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// The pile entry that is the model file: the one holding a definition named `model` when asked, else the first.
fn pick_model(sorted: &pile::Pile, model: Option<&str>) -> Option<PileFile> {
    if let Some(want) = model.map(str::trim).filter(|w| !w.is_empty()) {
        if let Some(f) = sorted.models.iter().find(|f| f.defs.iter().any(|(_, n)| n.eq_ignore_ascii_case(want))) {
            return Some(f.clone());
        }
    }
    // a readable file first: an encrypted one is never the pick while another can be read
    let mut files = sorted.models.clone();
    files.sort_by(|a, b| (a.encrypted, a.name.to_ascii_lowercase()).cmp(&(b.encrypted, b.name.to_ascii_lowercase())));
    files.into_iter().next()
}

/// The refusal when the pile holds no model: name what it does hold and the door that reads it.
fn no_model_refusal(sorted: &pile::Pile) -> Vec<DiagJson> {
    if let Some(s) = &sorted.schematic {
        return vec![error(E_MODEL_SCHEMATIC, format!("{} is a schematic, not a model file.", s.name), "Use bspice import for a schematic.")];
    }
    if let Some(n) = sorted.other.iter().find(|f| f.class == Class::Netlist) {
        return vec![error(E_MODEL_NETLIST, format!("{} is a circuit netlist with no .model or .subckt card.", n.name), "Use bspice import for a circuit.")];
    }
    if let Some(s) = sorted.symbols.first() {
        return vec![error(
            E_MODEL_SYMBOL,
            format!("{} is an LTspice symbol, not a model. Import it together with its model file: bspice models import <model.lib> <symbol.asy>.", s.name),
            "Pass the model file with the symbol, or the maker's zip.",
        )];
    }
    if let Some(p) = sorted.other.iter().find(|f| matches!(f.class, Class::Picture | Class::Datasheet)) {
        return vec![error(
            E_MODEL_PICTURE,
            format!("{} is a picture or a datasheet, not a model: it has no pin data.", p.name),
            "Pass the model file and, if the maker has one, the .asy symbol.",
        )];
    }
    if let Some(e) = sorted.other.iter().find(|f| f.note.as_deref() == Some("empty")) {
        return vec![error(E_MODEL_EMPTY, format!("{} is empty.", e.name), "Pass the model file the maker delivers.")];
    }
    if sorted.is_empty() {
        return vec![error(E_MODEL_EMPTY, "The pile is empty: there is no file to read.", "Pass the maker's SPICE model file, its .asy, or the zip they came in.")];
    }
    let name = sorted.other.first().map(|f| f.name.clone()).unwrap_or_default();
    vec![error(
        E_MODEL_NONE,
        format!("{name} has no .model or .subckt card, so there is no model to import."),
        "Pass the maker's SPICE model file or the zip it came in.",
    )]
}

/// The `SYMATTR Value` of an `.asy` (the model name it belongs to).
fn asy_value(bytes: &[u8]) -> Option<String> {
    let a = bs_import::ltspice::parse_asy(&bs_import::ltspice::decode(bytes));
    a.attrs.get("Value").map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

/// What `--model` (or the symbol's Value) asks for, when the file has more than one top-level definition.
fn choose_hint(sorted: &pile::Pile, file: &PileFile, requested: Option<&str>) -> Option<String> {
    if let Some(m) = requested.map(str::trim).filter(|m| !m.is_empty()) {
        return Some(m.to_string());
    }
    let subckts = file.defs.iter().filter(|(k, _)| k == "subckt").count();
    if subckts == 1 {
        return None;
    }
    for s in &sorted.symbols {
        if let Some(v) = asy_value(&s.bytes) {
            if file.defs.iter().any(|(_, n)| n.eq_ignore_ascii_case(&v)) {
                return Some(v);
            }
        }
    }
    None
}

fn base_name(name: &str) -> &str {
    name.rsplit('/').next().unwrap_or(name)
}

fn stem(name: &str) -> String {
    let b = base_name(name);
    b.rsplit_once('.').map(|(s, _)| s).unwrap_or(b).to_string()
}

/// Symbols ordered by how well they name this model: `SYMATTR Value` first, then the model name, then the model file's
/// stem, then by name.
fn ordered_symbols(sorted: &pile::Pile, file: &PileFile, model: &str) -> Vec<PileFile> {
    let file_stem = stem(&file.name);
    let mut v = sorted.symbols.clone();
    v.sort_by_key(|s| {
        let st = stem(&s.name);
        let val = asy_value(&s.bytes).unwrap_or_default();
        let rank = if val.eq_ignore_ascii_case(model) {
            0
        } else if st.eq_ignore_ascii_case(model) {
            1
        } else if st.eq_ignore_ascii_case(&file_stem) {
            2
        } else {
            3
        };
        (rank, s.name.to_ascii_lowercase())
    });
    v
}

/// A symbol id from a name: `ltspice-<stem>`, lower case, only the id characters.
fn symbol_id(st: &str) -> String {
    let mut out = String::from("ltspice-");
    for c in st.to_ascii_lowercase().chars() {
        out.push(if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '-' });
    }
    out
}

fn dialect_word(d: &str) -> &'static str {
    match d {
        "pspice" => "pspice",
        "ltspice" => "ltspice",
        "hspice" => "hspice",
        _ => "spice3",
    }
}

/// The model file and its symbol, read into the record.
struct Read {
    rec: UserModel,
    symbol: Option<ImportedSymbol>,
    /// A MOSFET subcircuit's on-resistance estimate and body diode (`{rdsOn, bodyDiode}`), for the card.
    mos: Option<Value>,
}

/// Every file of the pile with what the import did with it: `model` (the one read), `symbol` (the `.asy` used),
/// `picture` (an image, no pins) or `ignored`; `encrypted` marks a file no tool can read.
fn pile_files(sorted: &pile::Pile, model: &PileFile, symbol: &Option<ImportedSymbol>) -> Vec<Value> {
    let sym = symbol.as_ref().map(|s| s.source.as_str());
    sorted
        .schematic
        .iter()
        .chain(sorted.models.iter())
        .chain(sorted.symbols.iter())
        .chain(sorted.other.iter())
        .map(|f| {
            let name = base_name(&f.name);
            let role = if f.name == model.name {
                "model"
            } else if sym == Some(name) {
                "symbol"
            } else if f.class == Class::Picture {
                "picture"
            } else {
                "ignored"
            };
            json!({"name": name, "bytes": f.bytes.len(), "role": role, "encrypted": f.encrypted})
        })
        .collect()
}

/// A SPICE number or `{expression}` in the subcircuit's environment (`30m`, `0.006`, `{Rd*2}`).
fn spice_num(tok: &str, env: &std::collections::HashMap<String, f64>) -> Option<f64> {
    let t = tok.trim().trim_start_matches(|c: char| c == '{').trim_end_matches(|c: char| c == '}');
    let t = t.split_once('=').map_or(t, |(k, v)| if k.eq_ignore_ascii_case("r") { v } else { t });
    bs_models::expr::eval_const(t, env).ok().filter(|v| v.is_finite())
}

/// A MOSFET subcircuit's figures for the card: the on-resistance at |Vgs| = 10 V (the resistors between the pins and
/// the inner device plus the channel of a level-1 card) and whether a diode joins the drain and source sides.
fn mos_extras(lib: &Library, rec: &UserModel) -> Option<Value> {
    if rec.device != "nmos" && rec.device != "pmos" {
        return None;
    }
    let s = lib.subckts.iter().find(|s| s.name.eq_ignore_ascii_case(&rec.model))?;
    let env: std::collections::HashMap<String, f64> = rec.environment.iter().map(|(k, v)| (k.clone(), *v)).collect();
    let pin = |role: &str| rec.pins.iter().find(|p| p.role.as_deref() == Some(role)).map(|p| p.name.to_ascii_lowercase());
    let (dpin, spin) = (pin("d")?, pin("s")?);
    let mut m: Option<Vec<String>> = None;
    let mut res: Vec<(String, String, f64)> = Vec::new();
    let mut dio: Vec<(String, String)> = Vec::new();
    for c in &s.body {
        let t: Vec<String> = c.text.split_whitespace().map(|x| x.to_ascii_lowercase()).collect();
        let Some(first) = t.first() else { continue };
        match first.chars().next() {
            Some('m') if m.is_none() && t.len() >= 5 => m = Some(t.clone()),
            Some('r') if t.len() >= 4 => {
                if let Some(v) = spice_num(&t[3], &env) {
                    res.push((t[1].clone(), t[2].clone(), v));
                }
            }
            Some('d') if t.len() >= 4 => dio.push((t[1].clone(), t[2].clone())),
            _ => {}
        }
    }
    let m = m?;
    // the resistance of the resistor path from `from` to `to` (0 when they are one node), None when there is none
    let path = |from: &str, to: &str| -> Option<f64> {
        let mut seen = vec![from.to_string()];
        let mut todo = vec![(from.to_string(), 0.0)];
        while let Some((n, r)) = todo.pop() {
            if n == to {
                return Some(r);
            }
            for (a, b, v) in &res {
                let next = if *a == n { b } else if *b == n { a } else { continue };
                if !seen.contains(next) {
                    seen.push(next.clone());
                    todo.push((next.clone(), r + v));
                }
            }
        }
        None
    };
    let side = |pinnode: &str| -> Vec<String> {
        let mut out = vec![pinnode.to_string()];
        let mut i = 0;
        while i < out.len() {
            let n = out[i].clone();
            for (a, b, _) in &res {
                let next = if *a == n { b } else if *b == n { a } else { continue };
                if !out.contains(next) {
                    out.push(next.clone());
                }
            }
            i += 1;
        }
        out
    };
    let (dside, sside) = (side(&dpin), side(&spin));
    let body = dio.iter().any(|(a, b)| (dside.contains(a) && sside.contains(b)) || (dside.contains(b) && sside.contains(a)));
    let p = rec.live.as_ref().map(|l| &l.params);
    let kp = p.and_then(|p| p.get("kp")).copied().unwrap_or(0.0);
    let vto = p.and_then(|p| p.get("vto")).copied().unwrap_or(f64::NAN).abs();
    let geo = |k: &str| m.iter().find_map(|t| t.strip_prefix(&format!("{k}=")).and_then(|v| spice_num(v, &env)));
    let wl = match (geo("w"), geo("l")) {
        (Some(w), Some(l)) if l > 0.0 => w / l,
        _ => 1.0,
    };
    let rds = match (path(&m[1], &dpin), path(&m[3], &spin)) {
        (Some(rd), Some(rs)) if kp > 0.0 && vto < 10.0 => Some(rd + rs + 1.0 / (kp * wl * (10.0 - vto))),
        _ => None,
    };
    Some(json!({"rdsOn": rds, "bodyDiode": body}))
}

fn read_model(sorted: &pile::Pile, file: &PileFile, req: &Request, diags: &mut Vec<DiagJson>) -> Result<Read, Vec<DiagJson>> {
    // the pile is materialized in a private temporary folder, so `.include` cards and the resolver read the files the
    // maker shipped next to the model; nothing outside it is written and it is gone when the import returns
    let tmp = tempfile::Builder::new()
        .prefix("bspice-model-import-")
        .tempdir()
        .map_err(|e| vec![error(E_MODEL_FILE, format!("Cannot create a temporary folder: {e}."), "Check the temp folder is writable and has space.")])?;
    let pile_files: Vec<&PileFile> = sorted.models.iter().chain(sorted.symbols.iter()).chain(sorted.other.iter().filter(|f| f.encoding != pile::Enc::Binary)).collect();
    for f in pile_files {
        let p = tmp.path().join(&f.name);
        if let Some(d) = p.parent() {
            if std::fs::create_dir_all(d).is_err() {
                return Err(vec![error(E_MODEL_FILE, format!("Cannot make the folder of {} while reading the pile.", f.name), "Check the temp folder is writable and has space.")]);
            }
        }
        if std::fs::write(&p, &f.bytes).is_err() {
            return Err(vec![error(E_MODEL_FILE, format!("Cannot write {} while reading the pile.", f.name), "Check the temp folder is writable and has space.")]);
        }
    }
    let path = tmp.path().join(&file.name);
    let mut lib = Library::with_search(bs_models::catalog::default_search_dirs());
    let Some(fid) = lib.load_file(&path) else {
        let why = lib.diags.iter().rev().find(|d| d.severity == bs_models::Severity::Error).map(|d| d.message.clone()).unwrap_or_default();
        return Err(vec![error(E_MODEL_FILE, format!("{}: {why}", file.name), "Check the file is a SPICE model text file.")]);
    };
    let choose = choose_hint(sorted, file, req.model.as_deref());
    let mut rec = usermodel::read(&mut lib, fid, choose.as_deref()).map_err(|d| d.iter().map(dj).collect::<Vec<_>>())?;
    rec.source.bytes = file.bytes.len();
    let mos = mos_extras(&lib, &rec);
    // `tmp` (the pile's files) stays until the import returns; the record's text is already extracted

    // the symbol: the first `.asy` of the pile that fits the model's pins
    let model_pins: Vec<String> = if rec.pins.is_empty() { rec.device_pins() } else { rec.pins.iter().map(|p| p.name.clone()).collect() };
    let mut symbol: Option<ImportedSymbol> = None;
    let mut reasons: Vec<(String, String)> = Vec::new();
    for s in ordered_symbols(sorted, file, &rec.model) {
        let id = symbol_id(&stem(&s.name));
        match symbol_from_asy(&s.bytes, &model_pins, &id, base_name(&s.name)) {
            Ok(found) => {
                for w in &found.warnings {
                    diags.push(warning(W_SYMBOL_EDGE, format!("{}: {w}", base_name(&s.name)), "Nothing to do."));
                }
                symbol = Some(found);
                break;
            }
            Err(e) => reasons.push((base_name(&s.name).to_string(), e.into())),
        }
    }
    if symbol.is_none() {
        if let Some((asy, why)) = reasons.first() {
            diags.push(warning(
                W_SYMBOL_UNFIT,
                format!("{asy}: the symbol could not be used ({why}). The part uses the built-in {} symbol.", rec.device),
                "Use the maker's zip with the model, or draw a symbol in the editor.",
            ));
        }
    }
    Ok(Read { rec, symbol, mos })
}

// ---------------------------------------------------------------- electrical values

fn quantity(typ: Option<f64>, max: bool, unit: &str, row: &str, derived: bool, note: Option<&str>) -> Option<Value> {
    let v = typ.filter(|v| v.is_finite())?;
    let mut q = Map::new();
    q.insert(if max { "max" } else { "typ" }.into(), json!(v));
    if !unit.is_empty() {
        q.insert("unit".into(), json!(unit));
    }
    let mut src = Map::new();
    src.insert("table".into(), json!("SPICE model card"));
    src.insert("row".into(), json!(row));
    q.insert("source".into(), Value::Object(src));
    if derived {
        q.insert("unverified".into(), json!(true));
    }
    if let Some(n) = note {
        q.insert("note".into(), json!(n));
    }
    Some(Value::Object(q))
}

/// The electrical values the part type's template requires, plus the ones the card gives. A value outside the
/// template's range is left out: a wrong number is worse than a missing one, and the part then takes the model-only
/// path with its warning. Nothing here is a datasheet reading.
fn electrical(rec: &UserModel) -> Map<String, Value> {
    let mut out = Map::new();
    // an accurate-only card has no live-view values: filling its datasheet fields would make a live part out of a model
    // the engine does not represent, so the part stays model-only and every required value is a warning (bspart 1.2)
    if rec.live.is_none() {
        return out;
    }
    let tpl = match bs_parts::template_for_kind(&rec.part_kind) {
        Some(t) => t,
        None => return out,
    };
    let live = rec.live.as_ref();
    let p = |k: &str| live.and_then(|l| l.params.get(k).copied()).or_else(|| rec.card_values.get(k).copied());
    let mut put = |key: &str, v: Option<Value>| {
        if out.contains_key(key) {
            return;
        }
        let Some(v) = v else { return };
        // only a template field, inside its range
        let Some(f) = tpl.field(key) else { return };
        let n = v.as_object().and_then(|o| o.get("typ").or_else(|| o.get("max"))).and_then(|x| x.as_f64());
        if let Some(n) = n {
            if n < f.range[0] || n > f.range[1] {
                return;
            }
        }
        out.insert(key.to_string(), v);
    };
    let unit = |k: &str| tpl.field(k).map(|f| f.unit.clone()).unwrap_or_default();
    match rec.kind.as_str() {
        "npn" | "pnp" => {
            put("hfe", quantity(p("bf"), false, &unit("hfe"), "BF", false, Some("BF of the model card")));
            put("vceo", quantity(p("vceo"), true, &unit("vceo"), "VCEO", false, None));
            put("ic_max", quantity(p("icrating"), true, &unit("ic_max"), "ICRATING", false, None));
            put("ft", quantity(rec.environment.get("ft").copied(), false, &unit("ft"), "FT", false, None));
            put("cob", quantity(p("cjc"), false, &unit("cob"), "CJC", false, Some("the card's CJC")));
            put("cib", quantity(p("cje"), false, &unit("cib"), "CJE", false, Some("the card's CJE")));
            put("vaf", quantity(p("vaf"), false, &unit("vaf"), "VAF", false, None));
        }
        "nmos" | "pmos" => {
            let vto = p("vto").map(f64::abs);
            put("vgs_th", quantity(vto, false, &unit("vgs_th"), "VTO", false, None));
            let rds = p("kp").filter(|k| *k > 0.0).zip(vto).filter(|(_, v)| *v < 10.0).map(|(k, v)| 1.0 / (k * (10.0 - v)));
            put("rds_on", quantity(rds, false, &unit("rds_on"), "KP", true, Some("1 / (KP * (10 V - |VTO|)). The card gives KP, not a measured Rds(on)")));
            put("ciss", quantity(None, false, &unit("ciss"), "CGS", false, None));
            put("crss", quantity(p("cgd"), false, &unit("crss"), "CGD", false, None));
        }
        "jfet" => {
            put("vgs_off", quantity(p("vto"), false, &unit("vgs_off"), "VTO", false, None));
            let idss = p("beta").zip(p("vto")).map(|(b, v)| b * v * v);
            put("idss", quantity(idss, false, &unit("idss"), "BETA", true, Some("BETA * VTO^2. The card gives BETA, not a measured I_DSS")));
        }
        "diode" | "schottky" | "led" => {
            let is = p("is");
            let n = p("n").unwrap_or(1.0);
            let rs = p("rs").unwrap_or(0.0);
            let vf = is.filter(|i| *i > 0.0 && n > 0.0).map(|i| n * bs_parts::VT * (0.01 / i).ln_1p() + 0.01 * rs);
            put("vf", quantity(vf, false, &unit("vf"), "IS/N/RS", true, Some("Vf at 10 mA from IS, N and RS of the card")));
            put("n_ideality", quantity(p("n"), false, &unit("n_ideality"), "N", false, None));
            put("rs", quantity(p("rs"), false, &unit("rs"), "RS", false, None));
            put("cj", quantity(p("cjo"), false, &unit("cj"), "CJO", false, None));
            put("trr", quantity(p("tt"), false, "s", "TT", false, Some("TT of the card")));
        }
        "zener" => {
            let mut vz = quantity(p("bv"), false, &unit("vz"), "BV", false, None);
            if let Some(o) = vz.as_mut().and_then(|v| v.as_object_mut()) {
                let iz = p("ibv").filter(|v| *v > 0.0).unwrap_or(0.005);
                o.insert("conditions".into(), json!({"iz": iz}));
            }
            put("vz", vz);
            put("zzt", quantity(p("rs"), false, "Ohm", "RS", false, None));
            put("cj", quantity(p("cjo"), false, &unit("cj"), "CJO", false, None));
        }
        _ => {}
    }
    out
}

// ---------------------------------------------------------------- the `.bspart` object

fn default_description(rec: &UserModel, source: &str) -> String {
    let ty = match rec.kind.as_str() {
        "npn" => "NPN bipolar transistor",
        "pnp" => "PNP bipolar transistor",
        "nmos" => "N-channel MOSFET",
        "pmos" => "P-channel MOSFET",
        "jfet" => "junction FET",
        "diode" => "diode",
        "zener" => "zener diode",
        "schottky" => "Schottky diode",
        "led" => "LED",
        _ => "subcircuit",
    };
    format!("{ty} (SPICE model from {source})")
}

fn provenance_notes(rec: &UserModel, source: &PileFile, symbol: &Option<ImportedSymbol>, maker: &Option<String>, source_hash: &str) -> String {
    let mut s = format!("Imported from {} ({} bytes, sha256 {source_hash}).", base_name(&source.name), source.bytes.len());
    if let Some(m) = maker {
        s.push_str(&format!(" Maker: {m}."));
    }
    match symbol {
        Some(sym) => s.push_str(&format!(" Symbol {} ({} pins) read from the maker's file and embedded in the part.", base_name(&sym.source), sym.sym_pins.len())),
        None => s.push_str(&format!(" No symbol in the pile. The part uses the built-in {} symbol.", rec.device)),
    }
    if !rec.converter.is_empty() {
        let rules: Vec<String> = rec.converter.iter().take(6).map(|(r, _)| r.clone()).collect();
        s.push_str(&format!(" The vendor text is LTspice syntax. Simulate converts it to ngspice ({}).", rules.join(", ")));
    }
    s
}

fn build_part(rec: &UserModel, symbol: &Option<ImportedSymbol>, mpn_override: Option<&str>, source: &PileFile, source_text: &str) -> Result<Value, Vec<DiagJson>> {
    let mpn = mpn_override.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).unwrap_or_else(|| rec.mpn());
    if mpn.trim().is_empty() {
        return Err(vec![error(E_MODEL_PART, "The part has no part number: the definition name and the file name are both empty.", "Pass --name with the part number.")]);
    }
    if bs_parts::template_for_kind(&rec.part_kind).is_none() {
        return Err(vec![error(E_MODEL_PART, format!("{} is not a .bspart kind this version knows.", rec.part_kind), "Update BetterSPICE.")]);
    }
    let maker = usermodel::manufacturer(source_text);
    let description = usermodel::description(source_text).unwrap_or_else(|| default_description(rec, base_name(&source.name)));
    let source_hash = sha256_hex(&source.bytes);
    let def_kind = rec.defs.get(rec.chosen).map(|d| d.kind.clone()).unwrap_or_else(|| if rec.device == "subckt" { "subckt".into() } else { "model".into() });

    let mut part = Map::new();
    part.insert("bspart".into(), json!("1.2"));
    part.insert("kind".into(), json!(rec.part_kind));
    let mut ident = Map::new();
    ident.insert("mpn".into(), json!(mpn));
    if let Some(m) = &maker {
        ident.insert("manufacturer".into(), json!(m));
    }
    ident.insert("description".into(), json!(description));
    let polarity = match rec.device.as_str() {
        "pnp" | "pmos" | "pjf" => Some("p"),
        "npn" | "nmos" | "njf" => Some("n"),
        _ => None,
    };
    if let Some(p) = polarity {
        ident.insert("polarity".into(), json!(p));
    }
    part.insert("identity".into(), Value::Object(ident));

    // one package pin per model node, in node order; a plain `.model` card has no nodes, so the package takes one pin
    // per engine pin (c, b, e / d, g, s / anode, cathode) with that engine pin's role
    let model_pins: Vec<(String, Option<String>)> = if rec.pins.is_empty() {
        rec.device_pins().into_iter().map(|p| (p.clone(), Some(p))).collect()
    } else {
        rec.pins.iter().map(|p| (p.name.clone(), p.role.clone())).collect()
    };
    let mut pins: Vec<Value> = Vec::new();
    for (i, (name, role)) in model_pins.iter().enumerate() {
        pins.push(json!({
            "number": (i + 1).to_string(),
            "name": name,
            "function": role.clone().unwrap_or_else(|| "other".to_string()),
        }));
    }
    let mut package = Map::new();
    if !pins.is_empty() {
        package.insert("pins".into(), Value::Array(pins));
    }
    if !package.is_empty() {
        part.insert("package".into(), Value::Object(package));
    }

    let elec = electrical(rec);
    if !elec.is_empty() {
        part.insert("electrical".into(), Value::Object(elec));
    }

    let mut model = Map::new();
    if let Some(live) = &rec.live {
        let mut p = Map::new();
        for (k, v) in &live.params {
            p.insert(k.clone(), json!(v));
        }
        let mut live_pins = Map::new();
        for (k, role) in rec.device_pins().iter().enumerate() {
            let node = rec.pinmap.get(k).copied().flatten().unwrap_or(k);
            live_pins.insert(role.clone(), json!((node + 1).to_string()));
        }
        let mut lm = Map::new();
        lm.insert("device".into(), json!(live.device));
        // only a variant whose pin count the part actually has: `vdmos` is the map's hint for the power symbol (the
        // part type picks it), and `4pin` needs a bulk pin this import maps only when the model has four nodes
        let variant_ok = |v: &str| v != "vdmos" && (v != "4pin" || live_pins.len() >= 4);
        if let Some(v) = live.variant.as_deref().filter(|v| variant_ok(v)) {
            lm.insert("variant".into(), json!(v));
        }
        lm.insert("p".into(), Value::Object(p));
        lm.insert("pins".into(), Value::Object(live_pins));
        model.insert("live".into(), Value::Object(lm));
    }
    let mut sp = Map::new();
    sp.insert("file".into(), json!(""));
    sp.insert("sha256".into(), json!(rec.text_sha256));
    sp.insert("name".into(), json!(rec.model));
    sp.insert("type".into(), json!(if def_kind == "subckt" { "subckt" } else { "model" }));
    sp.insert("dialect".into(), json!(dialect_word(&rec.source.dialect)));
    if def_kind == "subckt" && !rec.pins.is_empty() {
        sp.insert("pins".into(), json!((1..=rec.pins.len()).map(|k| k.to_string()).collect::<Vec<_>>()));
    }
    sp.insert("encrypted".into(), json!(false));
    sp.insert("text".into(), json!(rec.text));
    model.insert("spice".into(), Value::Object(sp));
    part.insert("model".into(), Value::Object(model));

    let mut prov = Map::new();
    prov.insert("tool".into(), json!(format!("bspice models import {}", env!("CARGO_PKG_VERSION"))));
    prov.insert("created".into(), json!(utc_now()));
    prov.insert("notes".into(), json!(provenance_notes(rec, source, symbol, &maker, &source_hash)));
    part.insert("provenance".into(), Value::Object(prov));

    if let Some(sym) = symbol {
        part.insert("symbol".into(), sym.symbol.clone());
    }
    Ok(Value::Object(part))
}

/// `YYYY-MM-DDTHH:MM:SSZ` from the system clock.
fn utc_now() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (secs / 86400) as i64;
    let sod = secs % 86400;
    let (hh, mm, ss) = (sod / 3600, (sod % 3600) / 60, sod % 60);
    // civil date from days since 1970-01-01 (Howard Hinnant's algorithm)
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as i64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

// ---------------------------------------------------------------- writing

/// Validate the built part; a part `bspice parts validate` would reject is an internal refusal.
fn validate_part(value: &Value) -> Result<(), Vec<DiagJson>> {
    let part: bs_parts::Part = serde_json::from_value(value.clone()).map_err(|e| vec![error(E_MODEL_PART, format!("The imported part is not a valid .bspart: {e}."), "Report the model file.")])?;
    let issues = bs_parts::validate(&part);
    if let Some(i) = issues.iter().find(|i| i.is_error()) {
        return Err(vec![error(E_MODEL_PART, format!("The imported part does not validate: {}.", i.message), "Report the model file.")]);
    }
    Ok(())
}

fn write_part_text(path: &Path, value: &Value) -> Result<(), Vec<DiagJson>> {
    let text = serde_json::to_string_pretty(value).unwrap_or_default() + "\n";
    crate::fsx::write_text(path, &text).map_err(|e| vec![error(E_MODEL_FILE, e, "Check the folder exists and is writable.")])
}

/// `--out`: a `.bspart` file, or a folder that gets `<mpn-slug>.bspart`.
fn write_out(path: &Path, value: &Value, mpn: &str, replace: bool) -> Result<String, Vec<DiagJson>> {
    let target = if path.is_dir() || path.extension().is_none() {
        std::fs::create_dir_all(path).map_err(|e| vec![error(E_MODEL_FILE, format!("Cannot create the folder {}: {e}.", path.display()), "Check the path.")])?;
        path.join(format!("{}.bspart", crate::mcp::slug(mpn)))
    } else {
        path.to_path_buf()
    };
    if target.exists() && !replace {
        return Err(vec![error(E_MODEL_PART_EXISTS, format!("{} exists.", target.display()), "Pass --replace to overwrite it, or choose another --out.")]);
    }
    write_part_text(&target, value)?;
    Ok(target.to_string_lossy().replace('\\', "/"))
}

/// `--save`: the user parts library (`%APPDATA%/BetterSPICE/parts`).
fn save_to_library(value: &Value, mpn: &str, replace: bool) -> Result<String, Vec<DiagJson>> {
    let dir = crate::hub::config_dir().join("parts");
    std::fs::create_dir_all(&dir).map_err(|e| vec![error(E_MODEL_FILE, format!("Cannot create the user parts folder {}: {e}.", dir.display()), "Check that %APPDATA% is writable.")])?;
    let target = dir.join(format!("{}.bspart", crate::mcp::slug(mpn)));
    if target.exists() && !replace {
        return Err(vec![error(E_MODEL_PART_EXISTS, format!("{} exists.", target.display()), "Pass --replace to overwrite it, or import with another --name.")]);
    }
    write_part_text(&target, value)?;
    Ok(target.to_string_lossy().replace('\\', "/"))
}

/// A free grid point right of the parts already in the circuit.
fn free_point(doc: &Value) -> [i64; 2] {
    let mut max_x = 0i64;
    let mut any = false;
    for p in doc["parts"].as_array().into_iter().flatten() {
        for pin in p["pins"].as_array().into_iter().flatten() {
            if let Some(x) = pin.get(0).and_then(|v| v.as_i64()) {
                max_x = max_x.max(x);
                any = true;
            }
        }
    }
    if any {
        [max_x + 10, 10]
    } else {
        [10, 10]
    }
}

fn parse_at(s: &str) -> Option<[i64; 2]> {
    let (x, y) = s.split_once(',')?;
    let x: i64 = x.trim().parse().ok()?;
    let y: i64 = y.trim().parse().ok()?;
    if x.abs() > crate::doc::MAX_GRID as i64 || y.abs() > crate::doc::MAX_GRID as i64 {
        return None;
    }
    Some([x, y])
}

/// `--place`: add the part (and its symbol) to a `.bsc` circuit. The circuit is read, normalized and written back
/// atomically; a refusal names the element and writes nothing.
fn place_into(circuit: &Path, value: &Value, at: Option<[i64; 2]>, id: Option<&str>, replace: bool) -> Result<Value, Vec<DiagJson>> {
    let shown = circuit.to_string_lossy().replace('\\', "/");
    let text = crate::fsx::read_text(circuit).map_err(|e| vec![error(E_MODEL_PLACE, format!("{shown}: {e}"), "Fix the circuit first. Nothing was written.")])?;
    let mut doc: Value = serde_json::from_str(&text).map_err(|e| vec![error(E_MODEL_PLACE, format!("{shown}: it is not valid JSON ({e})."), "Fix the circuit first. Nothing was written.")])?;
    crate::doc::normalize(&mut doc).map_err(|e| vec![error(E_MODEL_PLACE, format!("{shown}: {e}"), "Fix the circuit first. Nothing was written.")])?;
    let part: bs_parts::Part = serde_json::from_value(value.clone()).map_err(|e| vec![error(E_MODEL_PART, format!("The imported part is not a valid .bspart: {e}."), "Report the model file.")])?;
    let bsc = bs_parts::to_bsc_part(&part).map_err(|e| vec![error(E_MODEL_PART, format!("The part cannot be placed: {e}."), "Report the model file.")])?;

    let mut bp = Map::new();
    bp.insert("type".into(), json!(bsc.device));
    if let Some(v) = &bsc.variant {
        bp.insert("variant".into(), json!(v));
    }
    let mut p = bsc.p.clone();
    // a box without a symbol needs its pin sides and title (bs-parts has no layout dependency; the CLI does)
    if bsc.device == "subckt" && part.symbol.is_none() {
        if !p.contains_key("pinout") {
            p.insert("pinout".into(), json!(crate::placement::ic_pinout(&bsc.pin_names)));
        }
        if !p.contains_key("title") {
            p.insert("title".into(), json!(part.identity.mpn));
        }
    }
    bp.insert("p".into(), Value::Object(p));

    if let Some(sym) = &part.symbol {
        let sid = sym.id.clone().unwrap_or_else(|| crate::mcp::slug(&part.identity.mpn));
        if !doc["symbols"].is_object() {
            doc["symbols"] = json!({});
        }
        let sv = serde_json::to_value(sym).unwrap_or(Value::Null);
        if let Some(cur) = doc["symbols"].get(&sid) {
            if cur != &sv && !replace {
                return Err(vec![error(
                    E_MODEL_PLACE,
                    format!("{shown}: a different symbol \"{sid}\" is already in the circuit."),
                    "Pass --replace to use the maker's drawing, or place the part in another circuit.",
                )]);
            }
        }
        doc["symbols"][&sid] = sv;
        let mut local: Vec<[i64; 2]> = Vec::new();
        for name in &bsc.pin_names {
            let Some(num) = bsc.pin_map.get(name) else {
                return Err(vec![error(E_MODEL_PART, format!("The part's pin {name} is not on its symbol."), "Report the model file.")]);
            };
            let at_pin = sym.pins.iter().find(|p| p.number == *num).and_then(|p| p.at.first().zip(p.at.get(1)).map(|(x, y)| [*x, *y]));
            let Some(pt) = at_pin else {
                return Err(vec![error(E_MODEL_PART, format!("Symbol pin {num} of the part is missing."), "Report the model file.")]);
            };
            if pt[0].fract() != 0.0 || pt[1].fract() != 0.0 {
                return Err(vec![error(E_MODEL_PART, format!("Symbol pin {num} is off the grid."), "Report the model file.")]);
            }
            local.push([pt[0] as i64, pt[1] as i64]);
        }
        let at = at.unwrap_or_else(|| free_point(&doc));
        bp.insert("pins".into(), json!(crate::symbols::place(&local, at, 0, false)));
        bp.insert("symbol".into(), json!(sid));
        let sym_pins: Vec<String> = bsc.pin_names.iter().filter_map(|n| bsc.pin_map.get(n).cloned()).collect();
        bp.insert("symPins".into(), json!(sym_pins));
        if let Some(id) = id {
            bp.insert("id".into(), json!(id));
        }
        let op = json!({"op": "add", "part": Value::Object(bp)});
        let out = crate::doc::apply_op(&mut doc, &op).map_err(|e| vec![error(E_MODEL_PLACE, format!("{shown}: {e}"), "Fix the circuit first. Nothing was written.")])?;
        let placed_id = out.part_ids.first().cloned().unwrap_or_default();
        let placed_at = doc["parts"].as_array().into_iter().flatten().find(|q| q["id"].as_str() == Some(placed_id.as_str())).and_then(|q| q["pins"].as_array().and_then(|a| a.first()).cloned()).unwrap_or(Value::Null);
        crate::fsx::write_text(circuit, &(serde_json::to_string_pretty(&doc).unwrap_or_default() + "\n")).map_err(|e| vec![error(E_MODEL_PLACE, format!("{shown}: {e}"), "Check the circuit file is writable.")])?;
        return Ok(json!({"circuit": shown, "id": placed_id, "at": placed_at}));
    }

    // no symbol: `at` and the built-in layout of the part type
    bp.insert("at".into(), json!(at.unwrap_or_else(|| free_point(&doc))));
    if let Some(id) = id {
        bp.insert("id".into(), json!(id));
    }
    let op = json!({"op": "add", "part": Value::Object(bp)});
    let out = crate::doc::apply_op(&mut doc, &op).map_err(|e| vec![error(E_MODEL_PLACE, format!("{shown}: {e}"), "Fix the circuit first. Nothing was written.")])?;
    let placed_id = out.part_ids.first().cloned().unwrap_or_default();
    let placed_at = doc["parts"].as_array().into_iter().flatten().find(|q| q["id"].as_str() == Some(placed_id.as_str())).and_then(|q| q["pins"].as_array().and_then(|a| a.first()).cloned()).unwrap_or(Value::Null);
    crate::fsx::write_text(circuit, &(serde_json::to_string_pretty(&doc).unwrap_or_default() + "\n")).map_err(|e| vec![error(E_MODEL_PLACE, format!("{shown}: {e}"), "Check the circuit file is writable.")])?;
    Ok(json!({"circuit": shown, "id": placed_id, "at": placed_at}))
}

// ---------------------------------------------------------------- the pile from paths

fn allowed_ext(name: &str) -> bool {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    pile::MODEL_EXTS.contains(&ext.as_str()) || matches!(ext.as_str(), "asy" | "zip")
}

fn read_bytes(path: &Path) -> Result<Vec<u8>, Vec<DiagJson>> {
    let meta = std::fs::metadata(path).map_err(|e| vec![error(E_MODEL_FILE, format!("Cannot read {}: {e}.", path.display()), "Check the path.")])?;
    if meta.len() > pile::MAX_FILE_BYTES as u64 {
        return Err(vec![error(E_MODEL_FILE, format!("{} is {} MB; a model file of a pile may be {} MB.", path.display(), meta.len() >> 20, pile::MAX_FILE_BYTES >> 20), "Pass the single model file, not the whole library.")]);
    }
    std::fs::read(path).map_err(|e| vec![error(E_MODEL_FILE, format!("Cannot read {}: {e}.", path.display()), "Check the file is not locked by another program.")])
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<(String, Vec<u8>)>) -> Result<(), Vec<DiagJson>> {
    let mut items: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| vec![error(E_MODEL_FILE, format!("Cannot read the folder {}: {e}.", dir.display()), "Check the path.")])?
        .flatten()
        .map(|e| e.path())
        .collect();
    items.sort_by(|a, b| a.to_string_lossy().to_ascii_lowercase().cmp(&b.to_string_lossy().to_ascii_lowercase()));
    for p in items {
        if p.is_dir() {
            if depth < 2 {
                walk(root, &p, depth + 1, out)?;
            }
            continue;
        }
        if !allowed_ext(&p.to_string_lossy()) {
            continue;
        }
        let rel = p.strip_prefix(root).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_else(|_| p.to_string_lossy().to_string());
        out.push((rel, read_bytes(&p)?));
    }
    Ok(())
}

/// The pile of a set of paths: files as they are, folders walked to depth 2 for model/symbol/zip files only.
pub fn entries_from_paths(paths: &[String]) -> Result<Vec<(String, Vec<u8>)>, Vec<DiagJson>> {
    let mut out = Vec::new();
    for p in paths {
        let path = Path::new(p);
        let meta = std::fs::metadata(path).map_err(|e| vec![error(E_MODEL_FILE, format!("Cannot read {p}: {e}."), "Pass a model file, an .asy, a zip or a folder.")])?;
        if meta.is_dir() {
            walk(path, path, 0, &mut out)?;
        } else {
            let name = path.file_name().map(|n| n.to_string_lossy().to_string()).ok_or_else(|| vec![error(E_MODEL_FILE, format!("{p} has no file name."), "Pass the file itself.")])?;
            out.push((name, read_bytes(path)?));
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------- the entry point

/// Import one pile: returns the part, what was written and the diagnostics. A refusal is `Err` with an Error diag.
pub fn import(req: &Request) -> Result<Outcome, Vec<DiagJson>> {
    let sorted = pile::sort(req.entries.clone());
    if sorted.refused() {
        return Err(sorted.diags.iter().filter(|d| d.is_error()).map(dj_import).collect());
    }
    let mut diags: Vec<DiagJson> = sorted.diags.iter().filter(|d| !d.is_error()).map(dj_import).collect();
    let multi = sorted.models.iter().filter(|f| !f.encrypted).count();
    let Some(file) = pick_model(&sorted, req.model.as_deref()) else {
        return Err(no_model_refusal(&sorted));
    };
    if let Some(want) = req.model.as_deref().map(str::trim).filter(|w| !w.is_empty()) {
        if !file.defs.iter().any(|(_, n)| n.eq_ignore_ascii_case(want)) {
            // this refusal returns before the record is read, so the file's own capped list is never reached: name the
            // pile's definitions with the same 12-name cap and the same listing hint, or a library file makes it huge
            let names: Vec<String> = sorted.models.iter().flat_map(|f| f.defs.iter().map(|(k, n)| format!("{n} ({k})"))).collect();
            return Err(vec![error(
                usermodel::E_MODEL_NOT_FOUND,
                format!("{}: no .model or .subckt named {want}. It has: {}.", base_name(&file.name), usermodel::name_list(&names)),
                fix_for(usermodel::E_MODEL_NOT_FOUND),
            )]);
        }
    }
    if multi > 1 {
        diags.push(warning(
            W_MODEL_MULTI,
            format!("The pile holds {multi} model files. Imported {}.", base_name(&file.name)),
            "Pass the single model file, or its zip, to import another.",
        ));
    }
    for f in sorted.models.iter().filter(|f| f.encrypted && f.name != file.name) {
        diags.push(warning(W_MODEL_LEFT_OUT, format!("{} is encrypted and was left out.", base_name(&f.name)), "Ask the maker for a plain-text model."));
    }
    // A pile where the chosen file is fine but another file is a schematic? The sorter already put schematics aside.
    let read = read_model(&sorted, &file, req, &mut diags)?;
    // the record's own warnings (a generic box, a card with no live view, pin roles from the order)
    for d in &read.rec.diags {
        diags.push(dj(d));
    }
    let source_text = pile::decode(&file.bytes).0;
    let part = build_part(&read.rec, &read.symbol, req.mpn.as_deref(), &file, &source_text)?;
    validate_part(&part)?;

    let mut summary = summary(&read.rec, &read.symbol, &part, &file, &source_text);
    summary["files"] = Value::Array(pile_files(&sorted, &file, &read.symbol));
    summary["mos"] = read.mos.clone().unwrap_or(Value::Null);
    let mpn = part["identity"]["mpn"].as_str().unwrap_or("part").to_string();
    let mut written_part = None;
    let mut written_library = None;
    if let Some(p) = &req.out {
        written_part = Some(write_out(p, &part, &mpn, req.replace)?);
    }
    if req.save {
        written_library = Some(save_to_library(&part, &mpn, req.replace)?);
    }
    let placed = match &req.place {
        Some(c) => Some(place_into(c, &part, req.at, req.id.as_deref(), req.replace)?),
        None => None,
    };
    Ok(Outcome { summary, part, written_part, written_library, placed, diags })
}

fn summary(rec: &UserModel, symbol: &Option<ImportedSymbol>, part: &Value, source: &PileFile, source_text: &str) -> Value {
    let pins: Vec<Value> = if rec.pins.is_empty() {
        rec.device_pins().iter().map(|p| json!({"name": p, "role": p})).collect()
    } else {
        rec.pins.iter().map(|p| json!({"name": p.name, "role": p.role})).collect()
    };
    let maker = usermodel::manufacturer(source_text);
    let live = match &rec.live {
        Some(l) => {
            let mut params = Map::new();
            for (k, v) in &l.params {
                params.insert(k.clone(), json!(v));
            }
            json!({"class": l.class, "device": l.device, "variant": l.variant, "params": Value::Object(params), "note": l.note})
        }
        None => Value::Null,
    };
    let sym = match symbol {
        Some(s) => Some(json!({
            "id": s.symbol.get("id").cloned().unwrap_or(Value::Null),
            "source": s.source,
            "pins": s.sym_pins.len(),
            "warnings": s.warnings,
        })),
        None => None,
    };
    json!({
        "mpn": part["identity"]["mpn"],
        "manufacturer": maker,
        "description": part["identity"]["description"],
        "kind": rec.part_kind,
        "type": rec.device,
        "variant": rec.live.as_ref().and_then(|l| l.variant.clone()),
        "model": rec.model,
        "modelType": part["model"]["spice"]["type"],
        "dialect": rec.source.dialect,
        "pins": pins,
        "live": live,
        "symbol": sym,
        "text": {
            "bytes": rec.text_bytes,
            "sha256": rec.text_sha256,
            "definitions": rec.defs.iter().map(|d| d.name.clone()).collect::<Vec<_>>(),
        },
        "provenance": {
            "file": base_name(&source.name),
            "bytes": source.bytes.len(),
            "sha256": sha256_hex(&source.bytes),
            "encoding": source.encoding.word(),
            "dialect": rec.source.dialect,
        },
    })
}

/// The CLI: `bspice models import <file|folder|zip>... [options]`.
pub fn run(pos: &[String], opts: &[(String, String)], flags: &[String]) -> ExitCode {
    const USAGE: &str = "bspice models import: import a maker's SPICE model file as a part (docs/MODELS.md)
  bspice models import <file|folder|zip>... [--model NAME] [--name MPN] [--out FILE|DIR] [--place CIRCUIT.bsc]
                       [--at X,Y] [--id REF] [--save] [--replace] [--quiet]
        sorts the pile (model, .asy symbol, zip or folder), classifies the model (BJT, MOSFET, JFET, diode, zener,
        else a generic IC box), reads the card values with the model's parameters substituted,
        converts the maker's .asy when there is one, and prints the .bspart-shaped part as JSON. Writes only where
        told: --out (a .bspart or a folder), --save (the user parts library) or --place (a .bsc circuit).";
    let files: Vec<String> = pos.iter().skip(1).cloned().collect();
    if files.is_empty() {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    }
    let opt = |names: &[&str]| opts.iter().rev().find(|(k, _)| names.contains(&k.as_str())).map(|(_, v)| v.clone());
    let quiet = flags.iter().any(|f| f == "quiet" || f == "q") || opts.iter().any(|(k, v)| (k == "quiet" || k == "q") && (v == "1" || v == "true" || v.is_empty()));
    let at = match opt(&["at"]) {
        Some(s) => match parse_at(&s) {
            Some(a) => Some(a),
            None => {
                eprintln!("--at is the part's grid point as x,y (whole grid units), for example --at 20,10.");
                return ExitCode::from(2);
            }
        },
        None => None,
    };
    let entries = match entries_from_paths(&files) {
        Ok(e) => e,
        Err(diags) => {
            println!("{}", serde_json::to_string_pretty(&json!({"ok": false, "diags": diags})).unwrap_or_default());
            return ExitCode::from(1);
        }
    };
    let req = Request {
        entries,
        model: opt(&["model"]),
        mpn: opt(&["name", "mpn"]),
        out: opt(&["out", "o"]).map(PathBuf::from),
        place: opt(&["place"]).map(PathBuf::from),
        at,
        id: opt(&["id"]),
        save: flags.iter().any(|f| f == "save") || opt(&["save"]).is_some_and(|v| v == "1" || v == "true"),
        replace: flags.iter().any(|f| f == "replace") || opt(&["replace"]).is_some_and(|v| v == "1" || v == "true"),
    };
    match import(&req) {
        Ok(out) => {
            println!("{}", serde_json::to_string_pretty(&out.to_json()).unwrap_or_default());
            if !quiet {
                eprintln!("{}", out.human());
            }
            ExitCode::SUCCESS
        }
        Err(diags) => {
            println!("{}", serde_json::to_string_pretty(&json!({"ok": false, "diags": diags})).unwrap_or_default());
            for d in &diags {
                eprintln!("{}: {}", d.code, d.message);
            }
            ExitCode::from(1)
        }
    }
}

/// The part a `.bspart` file holds, for tests and the MCP tool.
pub fn read_part_json(text: &str) -> Result<(Value, bs_parts::Part), ToolError> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("not valid JSON: {e}"))?;
    let p: bs_parts::Part = serde_json::from_value(v.clone()).map_err(|e| format!("not a .bspart: {e}"))?;
    Ok((v, p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn at_and_dates_parse() {
        assert_eq!(parse_at("20,10"), Some([20, 10]));
        assert_eq!(parse_at("-4, 6"), Some([-4, 6]));
        assert_eq!(parse_at("20"), None);
        assert_eq!(parse_at("1e3,2"), None);
        let d = utc_now();
        assert_eq!(d.len(), 20, "{d}");
        assert!(d.ends_with('Z') && d.as_bytes()[4] == b'-' && d.as_bytes()[10] == b'T', "{d}");
    }

    fn fx(name: &str) -> (String, Vec<u8>) {
        let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/model-import").join(name);
        (name.to_string(), std::fs::read(p).unwrap())
    }

    #[test]
    fn the_pile_lists_every_file_with_its_role() {
        let req = Request { entries: vec![fx("subckt_nmos_rd.lib"), fx("encrypted.lib"), fx("picture.svg")], ..Default::default() };
        let o = import(&req).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
        let files: Vec<(String, String, bool)> = o.summary["files"].as_array().unwrap().iter()
            .map(|f| (f["name"].as_str().unwrap().to_string(), f["role"].as_str().unwrap().to_string(), f["encrypted"].as_bool().unwrap()))
            .collect();
        assert!(files.contains(&("subckt_nmos_rd.lib".into(), "model".into(), false)), "{files:?}");
        assert!(files.contains(&("encrypted.lib".into(), "ignored".into(), true)), "{files:?}");
        assert!(files.contains(&("picture.svg".into(), "picture".into(), false)), "{files:?}");
        assert!(o.summary["files"].as_array().unwrap().iter().all(|f| f["bytes"].as_u64().unwrap() > 0));
        // an encrypted file is named as left out, never counted as a second model to choose from
        let codes: Vec<&str> = o.diags.iter().map(|d| d.code.as_str()).collect();
        assert!(codes.contains(&W_MODEL_LEFT_OUT) && !codes.contains(&W_MODEL_MULTI), "{codes:?}");
        assert!(o.diags.iter().any(|d| d.message == "encrypted.lib is encrypted and was left out."));
    }

    #[test]
    fn an_encrypted_file_is_never_the_pick() {
        let (_, enc) = fx("encrypted.lib");
        let req = Request { entries: vec![("a_enc.lib".into(), enc), fx("subckt_nmos_rd.lib")], ..Default::default() };
        let o = import(&req).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
        assert_eq!(o.summary["provenance"]["file"], "subckt_nmos_rd.lib");
    }

    #[test]
    fn a_mosfet_subcircuit_has_its_on_resistance_and_body_diode() {
        let req = Request { entries: vec![fx("subckt_nmos_rd.lib")], ..Default::default() };
        let o = import(&req).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
        assert_eq!(o.summary["type"], "nmos");
        // 30 mΩ + 6 mΩ + 1 / (24 A/V² · (10 V - 3.1 V)) = 42.04 mΩ
        let r = o.summary["mos"]["rdsOn"].as_f64().unwrap();
        assert!((r - 0.04204).abs() < 1e-4, "{r}");
        assert_eq!(o.summary["mos"]["bodyDiode"], true);
        // a plain card has no subcircuit around it: nothing to say
        let plain = import(&Request { entries: vec![fx("plain_nmos.lib")], ..Default::default() }).unwrap();
        assert!(plain.summary["mos"].is_null());
    }

    #[test]
    fn sha_matches() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
