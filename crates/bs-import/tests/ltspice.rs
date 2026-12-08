//! LTspice `.asc` import against LTspice's own example schematics (needs LTspice installed; skipped otherwise):
//! every part found and matched to a device, every net of LTspice's netlist reproduced (`ltspice_netlist`).
//! Run: cargo test -p bs-import --test ltspice -- --nocapture
mod loud_skip;
use bs_import::{import, ltspice, netlist, oracle, DirFiles, Options};
use std::path::PathBuf;

fn examples() -> Option<PathBuf> {
    let d = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("LTspice").join("examples").join("Educational");
    d.is_dir().then_some(d)
}

fn run(file: &str) -> Option<(serde_json::Value, serde_json::Value, Vec<String>)> {
    let dir = examples()?;
    let p = dir.join(file);
    let bytes = std::fs::read(&p).ok()?;
    let r = import(file, &bytes, &DirFiles { root: dir }, &Options { add_supplies: false, flat: true, schematic: None }).map_err(|d| format!("{d:?}")).unwrap();
    let diags = r.diags.iter().map(|d| format!("{} {}", d.code, d.message)).collect();
    Some((r.doc, r.report, diags))
}

#[test]
fn ltspice_examples_import_with_models() {
    let Some(_) = examples() else {
        loud_skip::skip("LTspice not installed (example schematics)");
        return;
    };
    let mut total = 0;
    for f in ["astable.asc", "colpits.asc", "LM78XX.asc", "Howland.asc", "BandGaps.asc", "DCopPnt.asc", "Clapp.asc", "IGBT.asc", "Royer.asc", "LM308.asc", "Electrometer.asc"] {
        let Some((doc, _rep, diags)) = run(f) else { continue };
        let parts = doc["parts"].as_array().cloned().unwrap_or_default();
        println!("== {f}: {} parts", parts.len());
        for p in &parts {
            let pp = &p["p"];
            println!("   {:<6} {:<8} model={} lib={} text={}", p["id"].as_str().unwrap_or(""), p["type"].as_str().unwrap_or(""), pp["model"].as_str().unwrap_or("-"), pp["lib"].as_str().unwrap_or("-"), pp.get("modelText").is_some());
        }
        for d in &diags {
            println!("   ! {d}");
        }
        let errors: Vec<&String> = diags.iter().filter(|d| d.starts_with("E_")).collect();
        assert!(errors.is_empty(), "{f}: {errors:?}");
        assert!(!parts.is_empty(), "{f}: no parts");
        total += parts.len();
    }
    assert!(total > 30, "only {total} parts");
}

/// Our nets against LTspice's own netlist of the same schematic (LTspice -netlist, made beforehand in
/// D:/BetterSPICE-temp/ltimport/ex or BSPICE_LTSPICE_NETS).
#[test]
fn ltspice_examples_match_ltspice_netlists() {
    let dir = PathBuf::from(std::env::var("BSPICE_LTSPICE_NETS").unwrap_or_else(|_| "D:/BetterSPICE-temp/ltimport/ex".into()));
    let Ok(rd) = std::fs::read_dir(&dir) else {
        loud_skip::skip(&format!("no LTspice netlists in {} (BSPICE_LTSPICE_NETS)", dir.display()));
        return;
    };
    let mut checked = 0;
    let mut bad: Vec<String> = Vec::new();
    for e in rd.flatten() {
        let p = e.path();
        if !p.extension().is_some_and(|x| x == "asc") {
            continue;
        }
        let net = p.with_extension("net");
        let Ok(nb) = std::fs::read(&net) else { continue };
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        let ir = ltspice::read(&name, &std::fs::read(&p).unwrap(), &DirFiles { root: dir.clone() }).unwrap();
        let nl = netlist::build(&ir);
        let (theirs, _) = oracle::parse_ltspice_netlist(&ltspice::decode(&nb), &ir);
        // LTspice's digital A-devices tie their unconnected pins to ground; they import as boxes (no physics): left out
        let digital: std::collections::HashSet<String> = ir.syms.iter().filter(|s| s.fields.get("LTspice.Prefix").is_some_and(|p| p.to_ascii_uppercase().starts_with('A'))).map(|s| s.reference.clone()).collect();
        let theirs: oracle::Membership = theirs.into_iter().filter(|((r, _), _)| !digital.contains(r)).collect();
        let ours: oracle::Membership = oracle::ours(&ir, &nl).into_iter().filter(|((r, _), _)| !digital.contains(r)).collect();
        let c = oracle::compare(&theirs, &ours);
        println!("{name}: {} pins, {} mismatched {:?}", c.pins, c.mismatched, c.examples.iter().take(3).collect::<Vec<_>>());
        if c.mismatched > 0 || c.pins == 0 {
            bad.push(format!("{name}: {} of {} pins", c.mismatched, c.pins));
        }
        checked += 1;
    }
    println!("{checked} schematics, {} differ: {bad:?}", bad.len());
    assert!(checked >= 5, "only {checked} schematics checked");
    assert!(bad.is_empty(), "{bad:?}");
}

/// Debug: BSPICE_LT_DEBUG="file.asc:REF,REF" prints the pins the reader found and LTspice's netlist line.
#[test]
fn ltspice_debug_parts() {
    let Ok(spec) = std::env::var("BSPICE_LT_DEBUG") else { return };
    let (file, refs) = spec.split_once(':').unwrap();
    let dir = PathBuf::from("D:/BetterSPICE-temp/ltimport/ex");
    let p = dir.join(file);
    let ir = ltspice::read(file, &std::fs::read(&p).unwrap(), &DirFiles { root: dir.clone() }).unwrap();
    let net = ltspice::decode(&std::fs::read(p.with_extension("net")).unwrap());
    for r in refs.split(',') {
        if let Some(s) = ir.syms.iter().find(|s| s.reference == r) {
            println!("{r} {} at {:?} fields {:?}", s.lib_id, s.at, s.fields.iter().filter(|(k, _)| k.starts_with("LTspice")).collect::<Vec<_>>());
            for pn in &s.pins {
                println!("   pin {} {} at {:?}", pn.number, pn.name, pn.at);
            }
        }
        for l in net.lines().filter(|l| l.split_whitespace().next().is_some_and(|x| x.eq_ignore_ascii_case(r) || x[1..].eq_ignore_ascii_case(r))) {
            println!("   net: {l}");
        }
    }
    for w in ir.wires.iter().take(0) {
        println!("{w:?}");
    }
}

/// Every transistor, MOSFET, JFET and diode terminal lands on the pin LTspice gives that terminal (SPICE order:
/// C B E, D G S, A K): a terminal swap keeps the nets but breaks the circuit.
#[test]
fn ltspice_terminals_in_spice_order() {
    let dir = PathBuf::from(std::env::var("BSPICE_LTSPICE_NETS").unwrap_or_else(|_| "D:/BetterSPICE-temp/ltimport/ex".into()));
    let Ok(rd) = std::fs::read_dir(&dir) else { return };
    let want: &[(&str, &[(&str, &str)])] = &[
        ("npn", &[("c", "1"), ("b", "2"), ("e", "3")]),
        ("pnp", &[("c", "1"), ("b", "2"), ("e", "3")]),
        ("nmos", &[("d", "1"), ("g", "2"), ("s", "3")]),
        ("pmos", &[("d", "1"), ("g", "2"), ("s", "3")]),
        ("njf", &[("d", "1"), ("g", "2"), ("s", "3")]),
        ("pjf", &[("d", "1"), ("g", "2"), ("s", "3")]),
        ("diode", &[("anode", "1"), ("cathode", "2")]),
    ];
    let (mut checked, mut bad) = (0, Vec::new());
    for e in rd.flatten() {
        let p = e.path();
        if !p.extension().is_some_and(|x| x == "asc") {
            continue;
        }
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        let Ok(r) = import(&name, &std::fs::read(&p).unwrap(), &DirFiles { root: dir.clone() }, &Options { add_supplies: false, flat: true, schematic: None }) else { continue };
        for part in r.doc["parts"].as_array().cloned().unwrap_or_default() {
            let ty = part["type"].as_str().unwrap_or("");
            let Some((_, terms)) = want.iter().find(|(t, _)| *t == ty) else { continue };
            for (term, num) in *terms {
                let got = part["src"]["pins"][*term].as_str().unwrap_or("?");
                if got != *num {
                    bad.push(format!("{name} {} {ty}: {term} on pin {got}, LTspice has it on {num}", part["id"]));
                }
            }
            checked += 1;
        }
    }
    println!("{checked} parts checked, {} wrong", bad.len());
    assert!(checked > 100, "only {checked}");
    assert!(bad.is_empty(), "{:?}", &bad[..bad.len().min(10)]);
}

/// The model LTspice's own netlist names for each D, Q, M, J, S, Z and X element is the model of the imported part
/// (`p.model`), whatever the symbol looks like: an LT1001 or a UniversalOpAmp level is a subcircuit part, `N  10` is
/// the model `N` with area 10, `6.3V` is a name, an MRF901 `X` on an npn symbol is a subcircuit. LTspice's built-in
/// IGBT (Z) keeps its model name and the report says it cannot run outside LTspice.
#[test]
fn ltspice_models_match_ltspice_netlists() {
    let dir = PathBuf::from(std::env::var("BSPICE_LTSPICE_NETS").unwrap_or_else(|_| "D:/BetterSPICE-temp/ltimport/ex".into()));
    let Ok(rd) = std::fs::read_dir(&dir) else {
        loud_skip::skip(&format!("no LTspice netlists in {} (BSPICE_LTSPICE_NETS)", dir.display()));
        return;
    };
    if ltspice::ltspice_sym_dirs().is_empty() {
        loud_skip::skip("LTspice library not installed");
        return;
    }
    let (mut checked, mut bad, mut z_reported) = (0, Vec::new(), false);
    let mut paths: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "asc")).collect();
    paths.sort();
    for p in paths {
        let Ok(nb) = std::fs::read(p.with_extension("net")) else { continue };
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        let Ok(r) = import(&name, &std::fs::read(&p).unwrap(), &DirFiles { root: dir.clone() }, &Options { add_supplies: false, flat: true, schematic: None }) else { continue };
        let parts: std::collections::HashMap<String, &serde_json::Value> = r.doc["parts"].as_array().into_iter().flatten().map(|p| (p["id"].as_str().unwrap_or("").to_ascii_uppercase(), p)).collect();
        let mut depth = 0;
        for line in ltspice::decode(&nb).lines() {
            let l = line.split(';').next().unwrap_or("").trim().replace('\u{c2}', "");
            if l.is_empty() || l.starts_with(['*', '+', '.']) && !l.to_ascii_lowercase().starts_with(".subckt") && !l.to_ascii_lowercase().starts_with(".ends") {
                continue;
            }
            let low = l.to_ascii_lowercase();
            if low.starts_with(".subckt") {
                depth += 1;
                continue;
            }
            if low.starts_with(".ends") {
                depth = (depth as i32 - 1).max(0) as usize;
                continue;
            }
            let pre = l.chars().next().unwrap().to_ascii_uppercase();
            if depth > 0 || !"DQMJXZS".contains(pre) {
                continue;
            }
            let toks: Vec<&str> = l.split_whitespace().filter(|t| !t.contains('=')).collect();
            let inst = toks[0].rsplit('\u{a7}').next().unwrap().to_ascii_uppercase();
            // the model sits after the nodes (LTspice always writes the substrate of Q and M)
            let k = match pre {
                'X' => toks.len().saturating_sub(1),
                'D' => 3,
                'J' | 'Z' => 4,
                'S' | 'M' => 5,
                _ => if toks.len() <= 5 { 4 } else { 5 },
            };
            let Some(want) = toks.get(k) else { continue };
            checked += 1;
            match parts.get(&inst) {
                None => bad.push(format!("{name}: {inst} ({want}) not imported")),
                Some(part) => {
                    let got = part["p"]["model"].as_str().unwrap_or("");
                    if !got.eq_ignore_ascii_case(want) {
                        bad.push(format!("{name}: {inst} LTspice {want}, ours '{got}' ({})", part["type"].as_str().unwrap_or("")));
                    }
                    if pre == 'Z' {
                        z_reported |= r.diags.iter().any(|d| d.message.contains(&inst) && d.message.contains("cannot be simulated outside LTspice"));
                    }
                }
            }
        }
    }
    println!("{checked} model-bearing elements, {} differ: {bad:?}", bad.len());
    assert!(checked >= 100, "only {checked} elements checked");
    assert!(bad.is_empty(), "{:?}", &bad[..bad.len().min(10)]);
    assert!(z_reported || !dir.join("IGBT.asc").exists(), "the Z device (IGBT.asc) is not reported as unsimulatable");
}

// ---- I1 / I2: a .zip of an LTspice project, and model files carried into the circuit -------------------------------

fn proj_files() -> Vec<(&'static str, Vec<u8>)> {
    let d = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ltspice-proj");
    ["top.asc", "myamp.asy", "mymodels.lib"].iter().map(|f| (*f, std::fs::read(d.join(f)).unwrap())).collect()
}

fn crc32(b: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &x in b {
        c ^= x as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { (c >> 1) ^ 0xEDB8_8320 } else { c >> 1 };
        }
    }
    !c
}

/// A stored (uncompressed) zip archive.
fn make_zip(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut cd = Vec::new();
    for (n, b) in entries {
        let off = out.len() as u32;
        let crc = crc32(b);
        let mut h = vec![0x50, 0x4b, 3, 4, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        h.extend(crc.to_le_bytes());
        h.extend((b.len() as u32).to_le_bytes());
        h.extend((b.len() as u32).to_le_bytes());
        h.extend((n.len() as u16).to_le_bytes());
        h.extend([0, 0]);
        out.extend(h);
        out.extend(n.as_bytes());
        out.extend(b);
        let mut c = vec![0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        c.extend(crc.to_le_bytes());
        c.extend((b.len() as u32).to_le_bytes());
        c.extend((b.len() as u32).to_le_bytes());
        c.extend((n.len() as u16).to_le_bytes());
        c.extend([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        c.extend(off.to_le_bytes());
        c.extend(n.as_bytes());
        cd.extend(c);
    }
    let cd_off = out.len() as u32;
    out.extend(&cd);
    out.extend([0x50, 0x4b, 5, 6, 0, 0, 0, 0]);
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((cd.len() as u32).to_le_bytes());
    out.extend(cd_off.to_le_bytes());
    out.extend([0, 0]);
    out
}

fn import_zip(prefix: &str) -> serde_json::Value {
    let entries: Vec<(String, Vec<u8>)> = proj_files().into_iter().map(|(n, b)| (format!("{prefix}{n}"), b)).collect();
    let zip = make_zip(&entries);
    let r = import("proj.zip", &zip, &bs_import::MemFiles::default(), &Options { add_supplies: false, flat: true, schematic: None }).map_err(|d| format!("{d:?}")).unwrap();
    assert!(!r.diags.iter().any(|d| d.code.starts_with("E_")), "{:?}", r.diags.iter().map(|d| d.message.clone()).collect::<Vec<_>>());
    r.doc
}

#[test]
fn ltspice_zip_flat_and_in_a_folder_import_like_the_folder() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ltspice-proj");
    let bytes = std::fs::read(dir.join("top.asc")).unwrap();
    let r = import("top.asc", &bytes, &DirFiles { root: dir }, &Options { add_supplies: false, flat: true, schematic: None }).map_err(|d| format!("{d:?}")).unwrap();
    let ids = |d: &serde_json::Value| {
        let mut v: Vec<String> = d["parts"].as_array().unwrap().iter().filter(|p| !p["id"].as_str().unwrap().starts_with('#')).map(|p| format!("{}:{}", p["id"].as_str().unwrap(), p["type"].as_str().unwrap())).collect();
        v.sort();
        v
    };
    let want = ids(&r.doc);
    assert_eq!(want.len(), 3, "{want:?}");
    assert_eq!(ids(&import_zip("")), want);
    assert_eq!(ids(&import_zip("proj/")), want);
}

#[test]
fn ltspice_include_definitions_travel_in_the_parts() {
    let doc = import_zip("");
    let part = |id: &str| doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == id).unwrap().clone();
    let d1 = part("D1");
    assert!(d1["p"]["modelText"].as_str().unwrap_or("").contains(".model MYD"), "{d1}");
    let x1 = part("X1");
    let t = x1["p"]["modelText"].as_str().unwrap_or("");
    assert!(t.contains(".subckt MYBUF"), "{x1}");
    assert!(!t.contains(".model MYD"), "an unrelated model is not copied: {t}");
}

#[test]
fn ltspice_subckt_text_holds_the_subckts_it_uses() {
    let mut files = proj_files();
    let lib = ".model MYD D(Is=1e-14 N=1.5)\n.subckt MYSTAGE a b\nR1 a b 1k\n.ends MYSTAGE\n.subckt MYBUF in out\nX1 in out MYSTAGE\nE1 out 0 in 0 1\n.ends MYBUF\n.subckt UNUSED a b\nR1 a b 5\n.ends UNUSED\n";
    files.iter_mut().find(|f| f.0 == "mymodels.lib").unwrap().1 = lib.as_bytes().to_vec();
    let mut mem = bs_import::MemFiles::default();
    for (n, b) in &files {
        mem.insert(n, b.clone());
    }
    let top = files.iter().find(|f| f.0 == "top.asc").unwrap().1.clone();
    let r = import("top.asc", &top, &mem, &Options { add_supplies: false, flat: true, schematic: None }).map_err(|d| format!("{d:?}")).unwrap();
    let x1 = r.doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == "X1").unwrap().clone();
    let t = x1["p"]["modelText"].as_str().unwrap();
    assert!(t.contains(".subckt MYBUF") && t.contains(".subckt MYSTAGE"), "{t}");
    assert!(!t.contains("UNUSED"), "{t}");
}

// ---- I4: hierarchical blocks (a BLOCK .asy with its own .asc) import as sub-sheets ----------------------------------

const HIER: [&str; 5] = ["top.asc", "stage.asc", "stage.asy", "leaf.asc", "leaf.asy"];

fn hier_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ltspice-hier")
}

/// The reference netlist of tests/fixtures/ltspice-hier, written by hand from the three schematics (LTspice is never
/// run here). As LTspice would netlist it: `V1 IN 0 10`, `X1 IN OUT stage`, `R1 OUT 0 2k`, `R3 MID 0 1k`;
/// `.subckt stage IN OUT`: `R1 IN MID 1k`, `X5 MID OUT leaf`, `R2 OUT 0 1k`; `.subckt leaf A B`: `R1 A B 2k`.
/// Flattened, a part inside block X1 is `<ref>_X1`, inside X5 of X1 `<ref>_X1_X5`. The sheet's MID is local to the
/// block: the top's own MID (R3) is another net.
fn hier_reference() -> oracle::Membership {
    let nets: [&[(&str, &str)]; 5] = [
        &[("V1", "1"), ("R1_X1", "1")],                                // IN
        &[("R1", "1"), ("R2_X1", "1"), ("R1_X1_X5", "2")],             // OUT (stage OUT, leaf B)
        &[("R1_X1", "2"), ("R1_X1_X5", "1")],                          // X1.MID (leaf A)
        &[("V1", "2"), ("R1", "2"), ("R2_X1", "2"), ("R3", "2")],      // 0
        &[("R3", "1")],                                                // MID of the top sheet
    ];
    let mut m = oracle::Membership::new();
    for (k, pins) in nets.iter().enumerate() {
        for (r, p) in pins.iter() {
            m.insert((r.to_string(), p.to_string()), k);
        }
    }
    m
}

fn hier_check(ir: &bs_import::ir::Ir, what: &str) {
    let nl = netlist::build(ir);
    let ours = oracle::ours(ir, &nl);
    let c = oracle::compare(&hier_reference(), &ours);
    println!("{what}: {} pins, {} mismatched, only reference {}, only ours {} {:?}", c.pins, c.mismatched, c.only_theirs, c.only_ours, c.examples);
    let notes: Vec<String> = ir.notes.iter().map(|d| d.message.clone()).collect();
    assert!(!notes.iter().any(|n| n.contains("hierarchical block")), "{what}: {notes:?}");
    assert_eq!((c.pins, c.mismatched, c.only_theirs, c.only_ours), (12, 0, 0, 0), "{what}: {:?} ours {ours:?}", c.examples);
    assert_eq!(ir.sheets.iter().map(|s| s.path.as_str()).collect::<Vec<_>>(), ["/", "/X1/", "/X1/X5/"], "{what}");
}

#[test]
fn ltspice_hierarchical_blocks_import_as_sheets_with_the_reference_nets() {
    let dir = hier_dir();
    let top = std::fs::read(dir.join("top.asc")).unwrap();
    hier_check(&ltspice::read("top.asc", &top, &DirFiles { root: dir.clone() }).map_err(|d| format!("{d:?}")).unwrap(), "folder");
    // the whole import: sheets embedded, the check passes, no box, every part a resistor or the source
    for flat in [false, true] {
        let r = import("top.asc", &top, &DirFiles { root: dir.clone() }, &Options { add_supplies: false, flat, schematic: None }).map_err(|d| format!("{d:?}")).unwrap();
        let bad: Vec<String> = r.diags.iter().filter(|d| d.code.starts_with("E_") || d.code.contains("UNMATCHED")).map(|d| format!("{} {}", d.code, d.message)).collect();
        assert!(bad.is_empty(), "flat={flat}: {bad:?}");
        if !flat {
            let s = &r.doc["sheets"][0];
            assert_eq!(s["name"], "X1", "{s}");
            let pins: Vec<&str> = s["pins"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
            assert_eq!(pins, ["IN", "OUT"], "{s}");
            assert_eq!(s["doc"]["sheets"][0]["name"], "X5");
        } else {
            let mut ids: Vec<String> = r.doc["parts"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap().to_string()).filter(|i| !i.contains('#')).collect();
            ids.sort();
            assert_eq!(ids, ["R1", "R3", "S1/R1_X1", "S1/R2_X1", "S1/S2/R1_X1_X5", "V1"], "{ids:?}");
        }
    }
}

#[test]
fn ltspice_hierarchical_blocks_from_a_flat_zip() {
    let dir = hier_dir();
    for prefix in ["", "design/"] {
        let entries: Vec<(String, Vec<u8>)> = HIER.iter().map(|f| (format!("{prefix}{f}"), std::fs::read(dir.join(f)).unwrap())).collect();
        let zip = make_zip(&entries);
        let ir = bs_import::read_ir("design.zip", &zip, &bs_import::MemFiles::default()).map_err(|d| format!("{d:?}")).unwrap();
        assert_eq!(ir.file, format!("{prefix}top.asc"));
        hier_check(&ir, &format!("zip '{prefix}'"));
    }
}

#[test]
fn ltspice_block_that_uses_itself_or_has_no_sheet_stays_a_box() {
    // leaf.asc places the leaf block again: imported once, the inner use is a box with a warning, no endless loop
    let dir = hier_dir();
    let mut mem = bs_import::MemFiles::default();
    for f in HIER {
        mem.insert(f, std::fs::read(dir.join(f)).unwrap());
    }
    let looped = "Version 4\nSHEET 1 880 680\nFLAG 0 0 A\nIOPIN 0 0 BiDir\nFLAG 0 80 B\nIOPIN 0 80 BiDir\nFLAG 400 0 $G_VDD\nSYMBOL res -16 -16 R0\nSYMATTR InstName R1\nSYMATTR Value 2k\nSYMBOL leaf 160 0 R0\nSYMATTR InstName X9\n";
    mem.insert("leaf.asc", looped.as_bytes().to_vec());
    let top = std::fs::read(dir.join("top.asc")).unwrap();
    let ir = ltspice::read("top.asc", &top, &mem).map_err(|d| format!("{d:?}")).unwrap();
    assert_eq!(ir.sheets.len(), 3);
    assert!(ir.notes.iter().any(|d| d.message.contains("X9") && d.message.contains("uses its own sheet")), "{:?}", ir.notes);
    assert!(ir.syms.iter().any(|s| s.reference == "X9_X1_X5"), "the inner use is a box");
    // $G_ names are global in LTspice; other flag names of a block sheet are local to it
    assert!(ir.labels.iter().any(|l| l.name == "$G_VDD" && l.kind == bs_import::ir::LabelKind::Global));
    assert!(ir.labels.iter().any(|l| l.name == "MID" && l.sheet == 1 && l.kind == bs_import::ir::LabelKind::Local));
    // the block's sheet is missing: a box, and the warning names the file
    let mut mem2 = bs_import::MemFiles::default();
    for f in ["top.asc", "stage.asy"] {
        mem2.insert(f, std::fs::read(dir.join(f)).unwrap());
    }
    let ir = ltspice::read("top.asc", &top, &mem2).map_err(|d| format!("{d:?}")).unwrap();
    assert_eq!(ir.sheets.len(), 1);
    assert!(ir.notes.iter().any(|d| d.message.contains("X1") && d.message.contains("stage.asc")), "{:?}", ir.notes);
    assert!(ir.syms.iter().any(|s| s.reference == "X1"));
}
