//! LTspice import without LTspice (owner decision, HX3 round 3): ordinary .asc files use LTspice's standard symbols,
//! which the browser (and a desktop without LTspice) does not have: every res / cap / ind / voltage part was refused with
//! E_IMPORT_MISSING. Our own table of the standard symbols (src/ltspice_std_table.rs) is the fallback.
//! - `table_matches_the_installed_library`: every table entry equals the installed LTspice symbol (pins, SPICE order,
//!   pin names, prefix and default values); skipped when LTspice is not installed.
//! - `asc_files_import_the_same_without_the_library`: the synthetic RLC fixture and every .asc of the local corpus
//!   (D:/BetterSPICE-temp/ltimport/ex, skipped when absent) whose symbols are all standard import with the same parts,
//!   values, pin maps and nets with BSPICE_LTSPICE_LIB=none (no library) as with the installed library; a custom symbol
//!   is still reported as not found.
//! Run: cargo test -p bs-import --test ltspice_std_hx3 -- --nocapture
mod loud_skip;
use bs_import::ltspice::{parse_asy, decode};
use bs_import::{netlist, oracle, read_ir, DirFiles, MemFiles};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

fn lib_dir() -> Option<PathBuf> {
    let d = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("LTspice").join("lib").join("sym");
    d.is_dir().then_some(d)
}

#[test]
fn table_matches_the_installed_library() {
    let Some(dir) = lib_dir() else {
        loud_skip::skip("LTspice is not installed");
        return;
    };
    let names = bs_import::ltspice_std::names();
    assert!(names.len() >= 100, "{} symbols", names.len());
    for n in names {
        let real = parse_asy(&decode(&std::fs::read(dir.join(format!("{n}.asy"))).unwrap()));
        let ours = bs_import::ltspice_std::builtin(n).unwrap();
        assert_eq!(ours.pins, real.pins, "{n}: pins");
        assert_eq!(ours.block, real.block, "{n}: block");
        for k in ["Prefix", "Value", "Value2", "SpiceModel", "ModelFile"] {
            assert_eq!(ours.attrs.get(k), real.attrs.get(k), "{n}: {k}");
        }
    }
}

/// What the comparison looks at per part: symbol, value and the simulation fields that come from the symbol (not the
/// model cards, which only an installed library has).
fn parts(ir: &bs_import::ir::Ir) -> BTreeMap<String, String> {
    ir.syms
        .iter()
        .map(|s| {
            let f = |k: &str| s.fields.get(k).cloned().unwrap_or_default();
            let pins: Vec<String> = s.pins.iter().map(|p| format!("{}@{},{}", p.number, p.at.0, p.at.1)).collect();
            (s.reference.clone(), format!("{} | {} | {} {} {} {} {} | {}", s.lib_id, s.value, f("Sim.Device"), f("Spice_Primitive"), f("Sim.Pins"), f("Sim.Name"), f("Sim.Params"), pins.join(" ")))
        })
        .collect()
}

fn symbols_of(text: &str) -> Vec<String> {
    text.lines().filter_map(|l| l.trim().strip_prefix("SYMBOL ")).filter_map(|r| r.split_whitespace().next()).map(|s| s.to_string()).collect()
}

const RLC: &str = "Version 4\nSHEET 1 880 680\nWIRE 96 96 32 96\nWIRE 224 96 176 96\nWIRE 320 96 288 96\nWIRE 32 128 32 96\nWIRE 320 128 320 96\nWIRE 32 224 32 208\nWIRE 320 224 320 208\nFLAG 32 224 0\nFLAG 320 224 0\nFLAG 320 96 out\nSYMBOL voltage 32 112 R0\nSYMATTR InstName V1\nSYMATTR Value SINE(0 1 1k)\nSYMBOL res 192 80 R90\nSYMATTR InstName R1\nSYMATTR Value 100\nSYMBOL ind 192 80 R90\nSYMATTR InstName L1\nSYMATTR Value 10m\nSYMBOL cap 304 144 R0\nSYMATTR InstName C1\nSYMATTR Value 1u\nTEXT 32 264 Left 2 !.tran 5m\n";

fn compare(name: &str, text: &[u8], files: &dyn bs_import::Files) -> Result<(), String> {
    std::env::remove_var("BSPICE_LTSPICE_LIB");
    let with = read_ir(name, text, files).map_err(|d| format!("{name} with the library: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()))?;
    std::env::set_var("BSPICE_LTSPICE_LIB", "none");
    let without = read_ir(name, text, files).map_err(|d| format!("{name} without the library: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()))?;
    std::env::remove_var("BSPICE_LTSPICE_LIB");
    let missing: Vec<String> = without.notes.iter().filter(|d| d.code == "E_IMPORT_MISSING").map(|d| d.message.clone()).collect();
    if !missing.is_empty() {
        return Err(format!("{name}: {missing:?}"));
    }
    let (a, b) = (parts(&with), parts(&without));
    if a != b {
        let diff: Vec<String> = a.iter().filter(|(k, v)| b.get(*k) != Some(*v)).map(|(k, v)| format!("{k}: {v}  /  {:?}", b.get(k))).take(4).collect();
        return Err(format!("{name}: parts differ: {diff:?}"));
    }
    let (na, nb) = (oracle::ours(&with, &netlist::build(&with)), oracle::ours(&without, &netlist::build(&without)));
    let c = oracle::compare(&na, &nb);
    if c.mismatched != 0 || c.nets_theirs != c.nets_ours {
        return Err(format!("{name}: nets differ: {} of {} pins, {:?}", c.mismatched, c.pins, c.examples));
    }
    Ok(())
}

#[test]
fn asc_files_import_the_same_without_the_library() {
    // without any library: the synthetic RLC imports with all four parts
    std::env::set_var("BSPICE_LTSPICE_LIB", "none");
    let ir = read_ir("rlc.asc", RLC.as_bytes(), &MemFiles::default()).unwrap();
    assert!(ir.notes.iter().all(|d| d.code != "E_IMPORT_MISSING"), "{:?}", ir.notes);
    assert_eq!(ir.syms.iter().filter(|s| !s.reference.starts_with('#')).count(), 4, "{:?}", ir.syms.iter().map(|s| s.reference.clone()).collect::<Vec<_>>());
    // a custom symbol is still "not found", with the message that says so
    let custom = RLC.replace("SYMBOL cap 304 144 R0", "SYMBOL MyOwnPart 304 144 R0");
    let ir = read_ir("custom.asc", custom.as_bytes(), &MemFiles::default()).unwrap();
    let m: Vec<String> = ir.notes.iter().filter(|d| d.code == "E_IMPORT_MISSING").map(|d| d.message.clone()).collect();
    assert!(m.len() == 1 && m[0].contains("MyOwnPart.asy") && m[0].contains("not one of LTspice's standard symbols"), "{m:?}");
    std::env::remove_var("BSPICE_LTSPICE_LIB");
    if lib_dir().is_none() {
        loud_skip::skip("LTspice is not installed: the comparison with the library cannot run");
        return;
    }
    compare("rlc.asc", RLC.as_bytes(), &MemFiles::default()).unwrap();
    // the local corpus of LTspice example schematics
    let corpus = Path::new("D:/BetterSPICE-temp/ltimport/ex");
    let Ok(rd) = std::fs::read_dir(corpus) else {
        loud_skip::skip("no local .asc corpus (D:/BetterSPICE-temp/ltimport/ex)");
        return;
    };
    let mut files: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("asc"))).collect();
    files.sort();
    let (mut checked, mut skipped, mut bad) = (0, 0, Vec::new());
    for f in &files {
        let bytes = std::fs::read(f).unwrap();
        let text = decode(&bytes);
        let syms = symbols_of(&text);
        let dir = f.parent().unwrap();
        // only standard symbols, none of them next to the schematic
        if syms.iter().any(|s| bs_import::ltspice_std::builtin(s).is_none() || dir.join(format!("{}.asy", s.replace('\\', "/").rsplit('/').next().unwrap())).exists()) {
            skipped += 1;
            continue;
        }
        let name = f.file_name().unwrap().to_string_lossy().into_owned();
        match compare(&name, &bytes, &DirFiles { root: dir.to_path_buf() }) {
            Ok(()) => checked += 1,
            Err(e) => bad.push(e),
        }
    }
    eprintln!("{checked} of {} .asc files use only standard symbols and import the same without the library ({skipped} use others)", files.len());
    assert!(bad.is_empty(), "{bad:#?}");
    assert!(checked >= 5, "only {checked} files compared");
}
