//! LTspice `.asc` import against LTspice's own example schematics (needs LTspice installed; skipped otherwise):
//! every part found and matched to a device, every net of LTspice's netlist reproduced (`ltspice_netlist`).
//! Run: cargo test -p bs-import --test ltspice -- --nocapture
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
        eprintln!("LTspice not installed: skipped");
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
        eprintln!("no LTspice netlists: skipped");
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
