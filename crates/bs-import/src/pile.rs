//! Pile sorter: what a user drops or passes - a maker's zip, a model file, its `.asy`, a folder of
//! files - sorted into the classes the import doors need: a model, a symbol, a schematic, a netlist, a picture, a
//! datasheet or something else. The sorter answers one question before any parser runs: is this pile a circuit (the
//! schematic importer), a model (the model import), or neither?
//!
//! It never touches the disk and never reads outside the entries it is given: the caller reads paths/archives and
//! hands the bytes in, so the crate stays WASM-safe. Every entry name is normalised and checked (no absolute path, no
//! drive, no `..`) before it classifies; an archive is unpacked one level, its entry count is checked from the central
//! directory first and it is read with the pile's own per-file limit, so a zip bomb is refused before it fills the
//! memory.

use crate::diag::{codes, Diag};

/// What one file of the pile is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    /// A SPICE model file: it holds a `.subckt`/`.model` card.
    Model,
    /// An LTspice `.asy` symbol (`Version 4`, `SymbolType`, `PIN` lines).
    Symbol,
    /// A schematic (KiCad, EasyEDA, LTspice `.asc`, Altium, Multisim).
    Schematic,
    /// A SPICE netlist: elements, no `.model`/`.subckt` card.
    Netlist,
    /// A picture (`.svg`); no pin data, so never a symbol.
    Picture,
    /// A datasheet (`.pdf`).
    Datasheet,
    /// Anything else: an encrypted or binary file, a saved web page, a nested archive.
    Other,
}

impl Class {
    /// The word the import messages use.
    pub fn word(self) -> &'static str {
        match self {
            Class::Model => "model",
            Class::Symbol => "symbol",
            Class::Schematic => "schematic",
            Class::Netlist => "netlist",
            Class::Picture => "picture",
            Class::Datasheet => "datasheet",
            Class::Other => "file",
        }
    }
}

/// How a text file was decoded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Enc {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Latin1,
    /// Binary: a NUL byte in the first 4096 bytes (and not UTF-16).
    Binary,
}

impl Enc {
    pub fn word(self) -> &'static str {
        match self {
            Enc::Utf8 => "utf-8",
            Enc::Utf8Bom => "utf-8-bom",
            Enc::Utf16Le => "utf-16le",
            Enc::Utf16Be => "utf-16be",
            Enc::Latin1 => "latin-1",
            Enc::Binary => "binary",
        }
    }
}

/// One file of the sorted pile. `name` is archive-relative with forward slashes: never absolute, never holds `..`.
#[derive(Clone, Debug)]
pub struct PileFile {
    pub name: String,
    pub bytes: Vec<u8>,
    pub class: Class,
    pub encoding: Enc,
    /// Hint for the caller: `ltspice` / `pspice` / `hspice` / `generic` / `unknown`. The model record takes the
    /// `bs-models` parser's vote; this is only what the cheap card scan sees.
    pub dialect: String,
    /// `(kind "subckt"|"model", name)` found by the cheap card scan, in file order.
    pub defs: Vec<(String, String)>,
    pub encrypted: bool,
    /// A short plain note (a hierarchical-block symbol, a picture with no pins, a nested archive).
    pub note: Option<String>,
}

/// The sorted pile: the first schematic (the schematic importer's root), the model files, the symbols and the rest.
#[derive(Clone, Debug, Default)]
pub struct Pile {
    pub schematic: Option<PileFile>,
    pub models: Vec<PileFile>,
    pub symbols: Vec<PileFile>,
    pub other: Vec<PileFile>,
    pub diags: Vec<Diag>,
}

impl Pile {
    /// True when a diag is an error: the pile is refused.
    pub fn refused(&self) -> bool {
        self.diags.iter().any(|d| d.is_error())
    }
    /// True when the pile carries nothing an import door can use.
    pub fn is_empty(&self) -> bool {
        self.schematic.is_none() && self.models.is_empty() && self.symbols.is_empty() && self.other.is_empty()
    }
}

/// Most model files one pile may hold.
pub const MAX_MODELS: usize = 64;
/// Most symbol files one pile may hold.
pub const MAX_SYMBOLS: usize = 32;
/// Most files one pile may hold (after an archive is unpacked).
pub const MAX_FILES: usize = 200;
/// Largest one file of a pile.
pub const MAX_FILE_BYTES: usize = 64 << 20;
/// Largest pile after unpacking.
pub const MAX_TOTAL_BYTES: usize = 256 << 20;

/// File extensions a SPICE model file is delivered with. Content decides first; the extension only names the file in
/// messages and picks the class of an encrypted file.
pub const MODEL_EXTS: [&str; 12] = ["lib", "mod", "sub", "subckt", "cir", "inc", "sp", "spi", "spice", "ckt", "model", "txt"];

fn ext_of(name: &str) -> String {
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default()
}

/// Why a file of the pile, or its symbol, was refused: one plain message for the person. A small type (not a bare `String`), as `FmeaError` in bs-cli: it shows
/// as the message itself, and reads as text (`e.contains(..)`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportError(String);

impl std::fmt::Display for ImportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ImportError {}

impl std::ops::Deref for ImportError {
    type Target = str;
    fn deref(&self) -> &str {
        &self.0
    }
}

impl From<String> for ImportError {
    fn from(message: String) -> ImportError {
        ImportError(message)
    }
}

impl From<&str> for ImportError {
    fn from(message: &str) -> ImportError {
        ImportError(message.to_string())
    }
}

impl From<ImportError> for String {
    fn from(e: ImportError) -> String {
        e.0
    }
}

/// Normalise an entry name and check it stays inside the pile. `Err` names what is wrong (one plain sentence).
pub fn safe_name(name: &str) -> Result<String, ImportError> {
    let n = name.replace('\\', "/");
    if n.chars().any(|c| c == '\0' || c.is_control()) {
        return Err(format!("{name:?} holds a control character").into());
    }
    if n.starts_with('/') || n.starts_with('~') {
        return Err(format!("{name} is an absolute path").into());
    }
    if n.as_bytes().get(1) == Some(&b':') || n.split('/').next().is_some_and(|c| c.len() == 2 && c.ends_with(':')) {
        return Err(format!("{name} names a drive").into());
    }
    if n.split('/').any(|c| c == "..") {
        return Err(format!("{name} climbs out of the folder with ..").into());
    }
    if n.trim().is_empty() {
        return Err("an entry has an empty name".into());
    }
    Ok(n)
}

/// Decode a file with [`crate::ltspice::decode`] (UTF-16LE/BE with or without BOM, UTF-8 BOM, UTF-8, Latin-1) and
/// say which encoding it was. A NUL byte in the first 4096 bytes (and no UTF-16 shape) is binary.
pub fn decode(bytes: &[u8]) -> (String, Enc) {
    let head = &bytes[..bytes.len().min(4096)];
    let be_utf16 = bytes.starts_with(&[0xFE, 0xFF]) || (bytes.len() >= 4 && bytes[0] == 0 && bytes[2] == 0 && bytes[1] != 0 && bytes[3] != 0);
    let le_utf16 = bytes.starts_with(&[0xFF, 0xFE]) || (bytes.len() >= 4 && bytes[1] == 0 && bytes[3] == 0 && bytes[0] != 0);
    if be_utf16 {
        return (crate::ltspice::decode(bytes), Enc::Utf16Be);
    }
    if le_utf16 {
        return (crate::ltspice::decode(bytes), Enc::Utf16Le);
    }
    if head.contains(&0) {
        return (String::new(), Enc::Binary);
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return (crate::ltspice::decode(bytes), Enc::Utf8Bom);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => (s.to_string(), Enc::Utf8),
        Err(_) => (crate::ltspice::decode(bytes), Enc::Latin1),
    }
}

/// Logical cards of a text: comments (`*` whole lines, `;` / `$` tails) dropped, `+` continuations joined. Enough for
/// the classification and the card definition list; the SPICE parser in `bs-models` does the real work.
pub fn cards(text: &str) -> Vec<(usize, String)> {
    let mut out: Vec<(usize, String)> = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        let t = raw.trim_start_matches('\u{feff}').trim();
        if t.is_empty() || t.starts_with('*') {
            continue;
        }
        let l = t.split([';', '$']).next().unwrap_or("").trim_end();
        if l.is_empty() {
            continue;
        }
        if let Some(rest) = l.strip_prefix('+') {
            if let Some(last) = out.last_mut() {
                last.1.push(' ');
                last.1.push_str(rest.trim());
            }
            continue;
        }
        out.push((i + 1, l.to_string()));
    }
    out
}

/// Definitions the cheap scan sees: `(kind, name)` for every top-level-looking `.subckt`/`.subcircuit`/`.model` card,
/// in file order. Nested definitions are not told apart here (the model record does that).
pub fn definitions(cards: &[(usize, String)]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for (_, c) in cards {
        let mut it = c.split_whitespace();
        let Some(first) = it.next() else { continue };
        let w = first.to_ascii_lowercase();
        let kind = match w.as_str() {
            ".subckt" | ".subcircuit" => "subckt",
            ".model" => "model",
            _ => continue,
        };
        let Some(name) = it.next() else { continue };
        let name = name.split('(').next().unwrap_or(name).to_string();
        if !name.is_empty() && !out.iter().any(|(k, n): &(String, String)| k == kind && n.eq_ignore_ascii_case(&name)) {
            out.push((kind.to_string(), name));
        }
    }
    out
}

fn encrypted_marker(text: &str) -> Option<String> {
    let low = text.to_ascii_lowercase();
    for (needle, marker) in [("ltspice encrypted file", "LTspice Encrypted File"), ("$cdnencstart", "$CDNENCSTART"), ("begin encrypted", "BEGIN ENCRYPTED")] {
        if low.contains(needle) {
            return Some(marker.to_string());
        }
    }
    // `.PROTECT` is HSPICE encryption; `.PROT` alone is not (a title or a word)
    if low.lines().any(|l| l.trim_start().to_ascii_lowercase().starts_with(".protect")) {
        return Some(".PROTECT".to_string());
    }
    None
}

fn is_symbol(cards: &[(usize, String)]) -> bool {
    let version = cards.first().is_some_and(|(_, c)| c.trim_start().starts_with("Version 4") || c.trim_start().starts_with("Version 3"));
    let block = cards.iter().any(|(_, c)| c.trim_start().to_ascii_lowercase().starts_with("symboltype"));
    let pin = cards.iter().any(|(_, c)| c.trim_start().starts_with("PIN ") || c.trim_start() == "PIN");
    version && block && pin
}

fn is_schematic(name: &str, text: &str, cards: &[(usize, String)]) -> bool {
    let ext = ext_of(name);
    let head: String = text.chars().skip_while(|c| c.is_whitespace()).take(64).collect();
    if head.to_ascii_lowercase().starts_with("(kicad_sch") {
        return true;
    }
    let has_symbol_line = cards.iter().any(|(_, c)| c.trim_start().starts_with("SYMBOL "));
    let has_symbol_type = cards.iter().any(|(_, c)| c.trim_start().to_ascii_lowercase().starts_with("symboltype"));
    if has_symbol_line && !has_symbol_type {
        // LTspice .asc; a plain SPICE netlist never writes `SYMBOL `
        return true;
    }
    // a sheet with wires and labels but no placed symbol is still a schematic; a simulation netlist has no such card
    let has_wiring = cards.iter().any(|(_, c)| c.starts_with("WIRE ") || c.starts_with("FLAG "));
    if has_wiring && !has_symbol_type {
        return true;
    }
    matches!(ext.as_str(), "kicad_sch" | "kicad_pro" | "asc" | "epro" | "epro2" | "eprj" | "eprj2" | "schdoc" | "prjpcb" | "epru")
        || (ext.len() > 2 && ext.starts_with("ms") && ext[2..].chars().all(|c| c.is_ascii_digit()))
}

fn is_netlist(cards: &[(usize, String)]) -> bool {
    // an element card starts with its element letter (Q1, R1, M1, X1, ...); `.op`, `.tran`, comments and continuations
    // do not. Content decides, not the extension: a netlist saved as `.txt` is still a netlist.
    cards.iter().any(|(_, c)| {
        let first = c.trim_start().chars().next().unwrap_or(' ');
        first.is_ascii_alphabetic() && "RCLVIDQMJEFGHBXTUKSWA".contains(first.to_ascii_uppercase())
    })
}

/// Classify one file: content first, extension second.
fn classify(name: &str, bytes: &[u8]) -> PileFile {
    let ext = ext_of(name);
    let (text, encoding) = decode(bytes);
    let cards = cards(&text);
    let defs = definitions(&cards);
    let lower = text.to_ascii_lowercase();
    let dialect = if lower.contains("params:") {
        "pspice".to_string()
    } else if lower.contains('{') || lower.contains('^') {
        "ltspice".to_string()
    } else if lower.contains("hspice") {
        "hspice".to_string()
    } else {
        "unknown".to_string()
    };
    let mut note = None;
    if let Some(marker) = encrypted_marker(&text) {
        let model = MODEL_EXTS.contains(&ext.as_str());
        note = Some(format!("encrypted ({marker})"));
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: if model { Class::Model } else { Class::Other }, encoding, dialect, defs, encrypted: true, note };
    }
    if encoding == Enc::Binary {
        // binary files: known containers by extension, everything else is `other`
        let class = if matches!(ext.as_str(), "pdf") {
            note = Some("a datasheet, no pins".to_string());
            Class::Datasheet
        } else if matches!(ext.as_str(), "epro" | "epro2" | "eprj" | "eprj2" | "schdoc" | "prjpcb" | "kicad_sch" | "kicad_pro" | "epru") || (ext.starts_with("ms") && ext.len() > 2 && ext[2..].chars().all(|c| c.is_ascii_digit())) {
            Class::Schematic
        } else {
            note = Some("a binary file, not text".to_string());
            Class::Other
        };
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class, encoding, dialect, defs, encrypted: false, note };
    }
    if bytes.is_empty() {
        note = Some("empty".to_string());
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Other, encoding, dialect, defs, encrypted: false, note };
    }
    if is_symbol(&cards) {
        if cards.iter().any(|(_, c)| c.to_ascii_lowercase().contains("symboltype block")) {
            note = Some("an LTspice hierarchical-block symbol".to_string());
        }
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Symbol, encoding, dialect, defs, encrypted: false, note };
    }
    if !defs.is_empty() {
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Model, encoding, dialect, defs, encrypted: false, note };
    }
    if is_schematic(name, &text, &cards) {
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Schematic, encoding, dialect, defs, encrypted: false, note };
    }
    let head = text.trim_start().to_ascii_lowercase();
    if head.starts_with("<svg") || ext == "svg" {
        note = Some("a picture, no pins".to_string());
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Picture, encoding, dialect, defs, encrypted: false, note };
    }
    if head.starts_with("%pdf") || ext == "pdf" {
        note = Some("a datasheet, no pins".to_string());
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Datasheet, encoding, dialect, defs, encrypted: false, note };
    }
    if is_netlist(&cards) {
        return PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Netlist, encoding, dialect, defs, encrypted: false, note };
    }
    if matches!(ext.as_str(), "html" | "htm") {
        note = Some("a saved web page".to_string());
    }
    PileFile { name: name.to_string(), bytes: bytes.to_vec(), class: Class::Other, encoding, dialect, defs, encrypted: false, note }
}

/// Sort a pile: the first schematic, the models, the symbols, the rest. Archive entries are unpacked one level in
/// memory; names are checked; over a cap the pile is refused with an error diag (never silently cut).
pub fn sort(entries: Vec<(String, Vec<u8>)>) -> Pile {
    let mut p = Pile::default();
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    for (name, bytes) in entries {
        let safe = match safe_name(&name) {
            Ok(n) => n,
            Err(why) => {
                p.diags.push(Diag::error(
                    codes::E_IMPORT_FORMAT,
                    format!("{name}: {why}, so it is left out of the pile."),
                    "Pass the files of the maker's zip again, or unzip it yourself and pass the files.",
                ));
                continue;
            }
        };
        if bytes.starts_with(b"PK") {
            // the central directory's entry count first: a pile of too many files is refused without inflating any of
            // them (the zip reader's own caps would allow many small entries before the pile sees them)
            let listed = crate::zip::names(&bytes);
            if files.len() + listed.len() > MAX_FILES {
                p.diags.push(Diag::error(
                    codes::E_IMPORT_FORMAT,
                    format!("The pile holds more than {MAX_FILES} files."),
                    "Pass the model, its symbol and the zip they came in, not a whole library folder.",
                ));
                return p;
            }
            // the pile's per-file cap is the reader's limit, so an entry that unpacks past it is stopped while it
            // inflates instead of after the whole archive is in memory
            match crate::zip::read_with_limit(&bytes, MAX_FILE_BYTES) {
                Ok(list) => {
                    for (en, eb) in list {
                        match safe_name(&en) {
                            Ok(n) => files.push((n, eb)),
                            Err(why) => p.diags.push(Diag::warning(
                                codes::W_MODEL,
                                format!("{safe}: the entry {en}: {why}, so it is left out of the pile."),
                                "Unzip the archive yourself and pass the files.",
                            )),
                        }
                    }
                }
                Err(e) => p.diags.push(Diag::error(
                    codes::E_IMPORT_FORMAT,
                    format!("{safe}: {e}."),
                    "Re-create the archive (zip, deflate or store) and import again.",
                )),
            }
            continue;
        }
        files.push((safe, bytes));
    }
    if files.len() > MAX_FILES {
        p.diags.push(Diag::error(
            codes::E_IMPORT_FORMAT,
            format!("The pile holds {} files. A pile may hold {MAX_FILES}.", files.len()),
            "Pass the model, its symbol and the zip they came in, not a whole library folder.",
        ));
        return p;
    }
    let mut total = 0usize;
    let mut models = 0usize;
    let mut symbols = 0usize;
    for (name, bytes) in files {
        total = total.saturating_add(bytes.len());
        if bytes.len() > MAX_FILE_BYTES {
            p.diags.push(Diag::error(
                codes::E_IMPORT_FORMAT,
                format!("{name} is {} MB; one file of a pile may be {} MB.", bytes.len() >> 20, MAX_FILE_BYTES >> 20),
                "Pass the single model file, not the whole library.",
            ));
            return p;
        }
        if bytes.starts_with(b"PK") {
            p.other.push(PileFile {
                name: name.clone(),
                bytes,
                class: Class::Other,
                encoding: Enc::Binary,
                dialect: "unknown".into(),
                defs: vec![],
                encrypted: false,
                note: Some("a nested archive".into()),
            });
            p.diags.push(Diag::warning(codes::W_MODEL, format!("{name} is an archive inside the archive. Only one level is unpacked."), "Unzip it yourself and pass its files."));
            continue;
        }
        let f = classify(&name, &bytes);
        match f.class {
            Class::Model => {
                models += 1;
                if models > MAX_MODELS {
                    p.diags.push(Diag::error(
                        codes::E_IMPORT_FORMAT,
                        format!("The pile holds more than {MAX_MODELS} model files."),
                        "Pass the model, its symbol and the zip they came in, not a whole library folder.",
                    ));
                    return p;
                }
                p.models.push(f);
            }
            Class::Symbol => {
                symbols += 1;
                if symbols > MAX_SYMBOLS {
                    p.diags.push(Diag::error(
                        codes::E_IMPORT_FORMAT,
                        format!("The pile holds more than {MAX_SYMBOLS} symbol files."),
                        "Pass the model and its own symbol, not a whole symbol folder.",
                    ));
                    return p;
                }
                p.symbols.push(f);
            }
            Class::Schematic => {
                if p.schematic.is_none() {
                    p.schematic = Some(f);
                } else {
                    p.diags.push(Diag::warning(
                        codes::W_MODEL,
                        format!("The pile holds more than one schematic. Imported {}. Others: {}.", p.schematic.as_ref().map(|s| s.name.clone()).unwrap_or_default(), f.name),
                        "Pass one schematic with `bspice import --schematic <name>`.",
                    ));
                    p.other.push(f);
                }
            }
            _ => p.other.push(f),
        }
    }
    if total > MAX_TOTAL_BYTES {
        p.diags.push(Diag::error(
            codes::E_IMPORT_FORMAT,
            format!("The pile unpacks to more than {} MB.", MAX_TOTAL_BYTES >> 20),
            "Pass the model, its symbol and the zip they came in, not a whole library folder.",
        ));
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    fn deflated_zip(name: &str, data: &[u8]) -> Vec<u8> {
        let c = miniz_oxide::deflate::compress_to_vec(data, 6);
        let mut out = vec![0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        out.extend((c.len() as u32).to_le_bytes());
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((name.len() as u16).to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out.extend(name.as_bytes());
        out.extend(&c);
        let cd_off = out.len() as u32;
        let mut cd = vec![0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        cd.extend((c.len() as u32).to_le_bytes());
        cd.extend((data.len() as u32).to_le_bytes());
        cd.extend((name.len() as u16).to_le_bytes());
        cd.extend([0u8; 12]);
        cd.extend(0u32.to_le_bytes());
        cd.extend(name.as_bytes());
        out.extend(&cd);
        out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 1, 0, 1, 0]);
        out.extend((cd.len() as u32).to_le_bytes());
        out.extend(cd_off.to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out
    }

    const LIB: &str = "* SPICE model NPN bipolar transistor ***QDEMO***\n*\n.subckt QDEMO C B E params: hfe=630\nQ1 C B E QMOD\n.model QMOD NPN(Is=1n Bf={hfe})\n.ends\n";
    const ASY: &str = "Version 4\nSymbolType BLOCK\nLINE Normal 0 0 16 16\nSYMATTR Value QDEMO\nPIN 32 -48 LEFT 8\nPINATTR PinName C\nPINATTR SpiceOrder 1\nPIN -32 0 RIGHT 8\nPINATTR PinName B\nPINATTR SpiceOrder 2\nPIN 32 48 LEFT 8\nPINATTR PinName E\nPINATTR SpiceOrder 3\n";

    #[test]
    fn a_vendor_zip_sorts_into_a_model_and_a_symbol() {
        // one archive with two entries: a deflated_zip per entry is not a valid multi-entry archive, so build it from
        // two deflated entries the way the zip reader expects (two central records)
        let z = {
            let mut out = Vec::new();
            let mut cd = Vec::new();
            for (name, data) in [("QDEMO.asy", ASY.as_bytes()), ("QDEMO.lib", LIB.as_bytes())] {
                let c = miniz_oxide::deflate::compress_to_vec(data, 6);
                let local = out.len() as u32;
                out.extend([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
                out.extend((c.len() as u32).to_le_bytes());
                out.extend((data.len() as u32).to_le_bytes());
                out.extend((name.len() as u16).to_le_bytes());
                out.extend(0u16.to_le_bytes());
                out.extend(name.as_bytes());
                out.extend(&c);
                cd.extend([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
                cd.extend((c.len() as u32).to_le_bytes());
                cd.extend((data.len() as u32).to_le_bytes());
                cd.extend((name.len() as u16).to_le_bytes());
                cd.extend([0u8; 12]);
                cd.extend(local.to_le_bytes());
                cd.extend(name.as_bytes());
            }
            let cd_off = out.len() as u32;
            out.extend(&cd);
            out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 2, 0, 2, 0]);
            out.extend((cd.len() as u32).to_le_bytes());
            out.extend(cd_off.to_le_bytes());
            out.extend(0u16.to_le_bytes());
            out
        };
        let p = sort(vec![("vendor.zip".into(), z)]);
        assert!(!p.refused(), "{:?}", p.diags);
        assert_eq!(p.models.len(), 1);
        assert_eq!(p.models[0].name, "QDEMO.lib");
        assert_eq!(p.models[0].defs[0], ("subckt".to_string(), "QDEMO".to_string()));
        assert_eq!(p.symbols.len(), 1);
        assert_eq!(p.symbols[0].name, "QDEMO.asy");
        assert!(p.schematic.is_none());
        assert!(p.other.is_empty(), "{:?}", p.other);
    }

    #[test]
    fn content_beats_extension() {
        // a text file with a subckt card is a model, whatever its extension
        let p = sort(vec![("model.txt".into(), LIB.as_bytes().to_vec())]);
        assert_eq!(p.models.len(), 1);
        // a .lib holding an LTspice schematic is a schematic
        let asc = "Version 4\nSHEET 1 880 680\nSYMBOL res 100 100 R0\nSYMATTR InstName R1\n";
        let p = sort(vec![("renamed.lib".into(), asc.as_bytes().to_vec())]);
        assert_eq!(p.models.len(), 0);
        assert_eq!(p.schematic.as_ref().map(|s| s.class), Some(Class::Schematic));
        // an .asy renamed .txt is still a symbol
        let p = sort(vec![("symbol.txt".into(), ASY.as_bytes().to_vec())]);
        assert_eq!(p.symbols.len(), 1);
    }

    #[test]
    fn a_netlist_is_not_a_model() {
        let p = sort(vec![("divider.cir".into(), b"* divider\nV1 in 0 5\nR1 in out 1k\nR2 out 0 1k\n.op\n.end\n".to_vec())]);
        assert_eq!(p.models.len(), 0);
        assert!(p.schematic.is_none());
        assert_eq!(p.other.len(), 1);
        assert_eq!(p.other[0].class, Class::Netlist);
    }

    #[test]
    fn a_kicad_schematic_is_a_schematic() {
        let p = sort(vec![("board.kicad_sch".into(), b"(kicad_sch (version 20231120) (generator eeschema))".to_vec())]);
        assert_eq!(p.schematic.as_ref().map(|s| s.class), Some(Class::Schematic));
        assert_eq!(p.models.len(), 0);
    }

    #[test]
    fn utf16_and_latin1_models_are_read() {
        let utf16: Vec<u8> = std::iter::once(0xFF).chain(std::iter::once(0xFE)).chain(LIB.encode_utf16().flat_map(|u| u.to_le_bytes())).collect();
        let p = sort(vec![("u16.lib".into(), utf16)]);
        assert_eq!(p.models.len(), 1, "{:?}", p.diags);
        assert_eq!(p.models[0].encoding, Enc::Utf16Le);
        let latin: Vec<u8> = LIB.replace("transistor", "transist\u{00b5}r").chars().map(|c| if c == '\u{00b5}' { 0xB5u8 } else { c as u8 }).collect();
        let p = sort(vec![("l1.lib".into(), latin)]);
        assert_eq!(p.models.len(), 1);
        assert_eq!(p.models[0].encoding, Enc::Latin1);
    }

    #[test]
    fn encrypted_is_flagged() {
        let text = "* LTspice Encrypted File\n* Encrypted File\nsome hex\n";
        let p = sort(vec![("enc.lib".into(), text.as_bytes().to_vec())]);
        assert_eq!(p.models.len(), 1);
        assert!(p.models[0].encrypted);
        assert_eq!(p.models[0].class, Class::Model);
        let p = sort(vec![("enc.bin".into(), b"$CDNENCSTART abc\n$CDNENCFINISH\n".to_vec())]);
        assert_eq!(p.other.len(), 1);
        assert!(p.other[0].encrypted);
    }

    #[test]
    fn svg_and_pdf_are_other() {
        let p = sort(vec![
            ("picture.svg".into(), b"<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"5\"/></svg>".to_vec()),
            ("ds.pdf".into(), b"%PDF-1.7\n...".to_vec()),
        ]);
        assert!(p.models.is_empty() && p.symbols.is_empty() && p.schematic.is_none());
        assert_eq!(p.other[0].class, Class::Picture);
        assert_eq!(p.other[1].class, Class::Datasheet);
    }

    #[test]
    fn zip_bomb_entry_is_refused() {
        // the archive reader's own limits are tested in zip.rs; the pile cap stops a pile of many files
        let entries: Vec<(String, Vec<u8>)> = (0..201).map(|i| (format!("m{i}.lib"), LIB.as_bytes().to_vec())).collect();
        let p = sort(entries);
        assert!(p.refused());
        assert!(p.diags.iter().any(|d| d.message.contains("files")), "{:?}", p.diags);
        // and more model files than the cap allows is refused by the model count
        let entries: Vec<(String, Vec<u8>)> = (0..65).map(|i| (format!("m{i}.lib"), LIB.as_bytes().to_vec())).collect();
        let p = sort(entries);
        assert!(p.refused());
        assert!(p.diags.iter().any(|d| d.message.contains("model files")), "{:?}", p.diags);
    }

    #[test]
    fn unsafe_entry_names_are_refused() {
        // the same check runs for archive entries and plain files
        let p = sort(vec![
            ("../x.lib".into(), LIB.as_bytes().to_vec()),
            ("C:/x.lib".into(), LIB.as_bytes().to_vec()),
            ("/x.lib".into(), LIB.as_bytes().to_vec()),
            ("a/../b.lib".into(), LIB.as_bytes().to_vec()),
        ]);
        assert!(p.models.is_empty());
        assert_eq!(p.diags.len(), 4, "{:?}", p.diags);
    }

    #[test]
    fn a_nested_archive_is_other() {
        // an archive inside the archive: the outer one is unpacked one level, the inner one is named and refused
        let inner = deflated_zip("inner.lib", LIB.as_bytes());
        let outer = deflated_zip("inner.zip", &inner);
        let p = sort(vec![("outer.zip".into(), outer)]);
        assert!(p.models.is_empty(), "{:?}", p.models.iter().map(|f| f.name.clone()).collect::<Vec<_>>());
        assert_eq!(p.other.len(), 1);
        assert!(p.other[0].note.as_deref().unwrap_or("").contains("nested"));
    }

    #[test]
    fn several_schematics_warn_and_keep_the_first() {
        let asc = "Version 4\nSYMBOL res 100 100 R0\n";
        let p = sort(vec![("b.asc".into(), asc.as_bytes().to_vec()), ("a.asc".into(), asc.as_bytes().to_vec())]);
        assert_eq!(p.schematic.as_ref().map(|s| s.name.clone()), Some("b.asc".to_string()));
        assert!(p.diags.iter().any(|d| d.message.contains("more than one schematic")));
    }

    #[test]
    fn a_wire_only_asc_is_a_schematic() {
        // a sheet with wires and labels but no placed symbol: no `SYMBOL ` line to go by, still an LTspice schematic
        let p = sort(vec![("only_wires.asc".into(), b"Version 4\nWIRE 0 0 16 0\nFLAG 0 0 0\n".to_vec())]);
        assert!(p.models.is_empty() && p.other.is_empty(), "{:?}", p.diags);
        assert_eq!(p.schematic.as_ref().map(|s| s.name.as_str()), Some("only_wires.asc"));
    }

    #[test]
    fn a_netlist_is_classified_by_its_content() {
        // no extension and a .txt extension: elements and no definition make it a netlist, as the design says
        for name in ["circuit.txt", "netlist"] {
            let p = sort(vec![(name.into(), b"V1 in 0 5\nR1 in out 1k\nR2 out 0 1k\n".to_vec())]);
            assert_eq!(p.other.len(), 1, "{name}");
            assert_eq!(p.other[0].class, Class::Netlist, "{name}");
        }
        // an X card (a subcircuit call) is an element too
        let p = sort(vec![("calls.cir".into(), b"X1 a b amp\nX2 b 0 amp\n".to_vec())]);
        assert_eq!(p.other.len(), 1);
        assert_eq!(p.other[0].class, Class::Netlist);
    }

    #[test]
    fn an_archive_entry_over_the_pile_cap_is_refused_before_it_inflates() {
        // the directory declares an unpacked size past the pile's 64 MB per-file cap: the reader refuses it there, no
        // entry is inflated (the archive reader's own 256 MB cap would have let this one through)
        let mut z = deflated_zip("big.lib", LIB.as_bytes());
        let eocd = z.len() - 22;
        let cd_off = u32::from_le_bytes(z[eocd + 16..eocd + 20].try_into().unwrap()) as usize;
        z[cd_off + 24..cd_off + 28].copy_from_slice(&((MAX_FILE_BYTES as u32) + 1).to_le_bytes());
        let p = sort(vec![("bomb.zip".into(), z)]);
        assert!(p.refused(), "{:?}", p.diags);
        let e = p.diags.iter().find(|d| d.is_error()).expect("a refusal");
        assert!(e.message.contains("unpacks to more than 64 MB"), "{}", e.message);
        assert!(p.models.is_empty() && p.other.is_empty());
    }

    #[test]
    fn an_archive_with_too_many_entries_is_refused_before_unpacking() {
        // one stored entry whose central directory lists it 201 times, every record claiming a 300 MB size: the entry
        // count is over the pile cap, so the pile refuses it without reading an entry (the record size would take the
        // archive reader's 256 MB limit instead)
        let one = deflated_zip("a.lib", LIB.as_bytes());
        let eocd = one.len() - 22;
        let cd_off = u32::from_le_bytes(one[eocd + 16..eocd + 20].try_into().unwrap()) as usize;
        let mut rec = one[cd_off..eocd].to_vec();
        rec[24..28].copy_from_slice(&(300u32 << 20).to_le_bytes());
        let n: u16 = (MAX_FILES as u16) + 1;
        let mut z = one[..cd_off].to_vec();
        let mut cd = Vec::new();
        for _ in 0..n {
            cd.extend(&rec);
        }
        z.extend(&cd);
        z.extend([0x50, 0x4b, 5, 6, 0, 0, 0, 0]);
        z.extend(n.to_le_bytes());
        z.extend(n.to_le_bytes());
        z.extend((cd.len() as u32).to_le_bytes());
        z.extend((cd_off as u32).to_le_bytes());
        z.extend([0, 0]);
        let p = sort(vec![("many.zip".into(), z)]);
        assert!(p.refused(), "{:?}", p.diags);
        let e = p.diags.iter().find(|d| d.is_error()).expect("a refusal");
        assert!(e.message.contains("more than 200 files"), "{}", e.message);
        assert!(p.models.is_empty() && p.other.is_empty());
    }
}
