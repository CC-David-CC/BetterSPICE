//! Altium import against an independent reference: the pad nets of the board each schematic was laid out on
//! (`*.pads.txt`, read from the project's `.PcbDoc` with `bs_import::altium::pcbdoc_pad_nets`). Fixtures: two boards of
//! the Queen's Formula SAE `pcb` repository (MIT licence, tests/fixtures/altium/LICENSE-qfsae.txt): a buck converter
//! (one sheet) and a debugger (four sheets, hierarchical).
//!
//! `BS_ALTIUM_SAMPLES=<folder>` (default D:/BetterSPICE-temp/agents/al1/samples) adds the downloaded open-hardware
//! projects next to their boards; skipped when the folder is absent.

mod loud_skip;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use bs_import::*;

fn fixture(n: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("altium").join(n)
}

/// (merges, splits, pins compared, board pads with no schematic pin) of a schematic against board pad nets.
fn compare(ir: &ir::Ir, board: &BTreeMap<(String, String), String>) -> (Vec<String>, Vec<String>, usize, usize) {
    let nl = netlist::build(ir);
    let mut sch: BTreeMap<(String, String), usize> = BTreeMap::new();
    for (si, s) in ir.syms.iter().enumerate() {
        if s.power.is_some() {
            continue;
        }
        for (pi, p) in s.pins.iter().enumerate() {
            let k = (s.reference.clone(), p.number.clone());
            if board.contains_key(&k) {
                sch.insert(k, nl.pin_net[si][pi]);
            }
        }
    }
    let mut by_sch: BTreeMap<usize, BTreeSet<&str>> = BTreeMap::new();
    let mut by_board: BTreeMap<&str, BTreeSet<usize>> = BTreeMap::new();
    for (k, n) in &sch {
        by_sch.entry(*n).or_default().insert(board[k].as_str());
        by_board.entry(board[k].as_str()).or_default().insert(*n);
    }
    let merges: Vec<String> = by_sch.iter().filter(|(_, b)| b.len() > 1).map(|(n, b)| format!("{} = {:?}", nl.nets[*n].name, b)).collect();
    let splits: Vec<String> = by_board.iter().filter(|(_, s)| s.len() > 1).map(|(b, s)| format!("{b} -> {:?}", s.iter().map(|n| nl.nets[*n].name.clone()).collect::<Vec<_>>())).collect();
    let missing = board.keys().filter(|k| !sch.contains_key(*k)).count();
    (merges, splits, sch.len(), missing)
}

fn pads_file(p: &Path) -> BTreeMap<(String, String), String> {
    let text = std::fs::read_to_string(p).unwrap();
    let mut m = BTreeMap::new();
    for l in text.lines().filter(|l| !l.trim().is_empty()) {
        let (pin, net) = l.split_once(' ').unwrap();
        let (r, n) = pin.split_once('.').unwrap();
        m.insert((r.to_string(), n.to_string()), net.trim().to_string());
    }
    m
}

fn import_file(p: &Path) -> (ir::Ir, ImportResult) {
    let bytes = std::fs::read(p).unwrap();
    let files = DirFiles { root: p.parent().unwrap().to_path_buf() };
    let name = p.file_name().unwrap().to_string_lossy().to_string();
    let ir = read_ir(&name, &bytes, &files).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let r = import(&name, &bytes, &files, &Options::default()).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    (ir, r)
}

#[test]
fn buck_matches_its_board() {
    let (ir, r) = import_file(&fixture("buck/Buck.SchDoc"));
    let (merges, splits, n, missing) = compare(&ir, &pads_file(&fixture("buck/Buck.pads.txt")));
    assert!(merges.is_empty() && splits.is_empty(), "merges {merges:?} splits {splits:?}");
    assert_eq!(missing, 0, "every pad of the board has its schematic pin");
    assert!(n >= 34, "{n} pins compared");
    assert!(r.diags.iter().all(|d| !d.is_error()), "{:?}", r.diags.iter().filter(|d| d.is_error()).map(|d| d.message.clone()).collect::<Vec<_>>());
    assert_eq!(r.report["nets"]["merged"], 0);
    // passives by value, the regulator a box (no model), every part in the report
    let m = r.report["matched"].as_array().unwrap();
    let get = |id: &str| m.iter().find(|x| x["ref"] == id).cloned().unwrap_or_default();
    assert_eq!(get("R2")["type"], "res");
    assert_eq!(get("L1")["type"], "ind");
    assert_eq!(get("C5")["type"], "cap");
    // "22 uF": number and unit written apart, read as 22 µF
    let c5 = r.doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == "C5").unwrap();
    assert!((c5["p"]["c"].as_f64().unwrap() - 22e-6).abs() < 1e-12, "{}", c5["p"]);
    let u = r.report["unmatched"].as_array().unwrap();
    assert!(u.iter().any(|x| x["ref"] == "U1"), "TPS56339 has no model: a box, listed");
    // the .bsc opens in the engine
    bs_engine::load(&r.doc.to_string()).unwrap_or_else(|d| panic!("engine load failed: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    // the drawing is wires, not label ties: every source wire segment is kept
    assert!(r.doc["wires"].as_array().unwrap().len() >= 18);
}

#[test]
fn debugger_project_matches_its_board() {
    let (ir, r) = import_file(&fixture("debugger/Debugger.PrjPcb"));
    assert_eq!(ir.sheets.len(), 4, "TOP and its three sheets");
    let (merges, splits, n, missing) = compare(&ir, &pads_file(&fixture("debugger/Debugger.pads.txt")));
    assert!(merges.is_empty() && splits.is_empty(), "merges {merges:?} splits {splits:?}");
    assert_eq!(missing, 0);
    assert!(n >= 110, "{n} pins compared");
    assert!(r.diags.iter().all(|d| !d.is_error()), "{:?}", r.diags.iter().filter(|d| d.is_error()).map(|d| d.message.clone()).collect::<Vec<_>>());
    assert_eq!(r.report["nets"]["merged"], 0);
    // hierarchy: the top sheet holds the three sheet symbols with their entries
    let sheets = r.doc["sheets"].as_array().unwrap();
    assert_eq!(sheets.len(), 3);
    // 16 sheet entries on the top sheet (the power sheet has none: it connects through power ports)
    assert_eq!(sheets.iter().map(|s| s["pins"].as_array().unwrap().len()).sum::<usize>(), 16);
    bs_engine::load(&r.doc.to_string()).unwrap_or_else(|d| panic!("engine load failed: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    // the flat form too
    let bytes = std::fs::read(fixture("debugger/Debugger.PrjPcb")).unwrap();
    let files = DirFiles { root: fixture("debugger") };
    let f = import("Debugger.PrjPcb", &bytes, &files, &Options { flat: true, ..Options::default() }).unwrap();
    assert!(f.diags.iter().all(|d| !d.is_error()));
}

#[test]
fn zip_of_a_project_folder() {
    // a .zip holding the project file and its sheets imports like the .PrjPcb
    let mut w = Vec::new();
    let mut cd = Vec::new();
    let names = ["Debugger.PrjPcb", "TOP.SchDoc", "MCU.SchDoc", "Power.SchDoc", "Connectors.SchDoc"];
    for n in names {
        let data = std::fs::read(fixture(&format!("debugger/{n}"))).unwrap();
        let off = w.len() as u32;
        let name = format!("Debugger/{n}");
        let crc = crc32(&data);
        let local = |sig: u32, w: &mut Vec<u8>| {
            w.extend_from_slice(&sig.to_le_bytes());
        };
        local(0x04034b50, &mut w);
        w.extend_from_slice(&[20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        w.extend_from_slice(&crc.to_le_bytes());
        w.extend_from_slice(&(data.len() as u32).to_le_bytes());
        w.extend_from_slice(&(data.len() as u32).to_le_bytes());
        w.extend_from_slice(&(name.len() as u16).to_le_bytes());
        w.extend_from_slice(&0u16.to_le_bytes());
        w.extend_from_slice(name.as_bytes());
        w.extend_from_slice(&data);
        cd.extend_from_slice(&0x02014b50u32.to_le_bytes());
        cd.extend_from_slice(&[20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        cd.extend_from_slice(&crc.to_le_bytes());
        cd.extend_from_slice(&(data.len() as u32).to_le_bytes());
        cd.extend_from_slice(&(data.len() as u32).to_le_bytes());
        cd.extend_from_slice(&(name.len() as u16).to_le_bytes());
        cd.extend_from_slice(&[0u8; 12]);
        cd.extend_from_slice(&off.to_le_bytes());
        cd.extend_from_slice(name.as_bytes());
    }
    let cd_off = w.len() as u32;
    w.extend_from_slice(&cd);
    w.extend_from_slice(&0x06054b50u32.to_le_bytes());
    w.extend_from_slice(&[0, 0, 0, 0]);
    w.extend_from_slice(&(names.len() as u16).to_le_bytes());
    w.extend_from_slice(&(names.len() as u16).to_le_bytes());
    w.extend_from_slice(&(cd.len() as u32).to_le_bytes());
    w.extend_from_slice(&cd_off.to_le_bytes());
    w.extend_from_slice(&0u16.to_le_bytes());
    let r = import("Debugger.zip", &w, &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    assert_eq!(r.doc["import"]["format"], "altium");
    assert_eq!(r.doc["sheets"].as_array().map(|a| a.len()), Some(3));
}

fn crc32(d: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &b in d {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { (c >> 1) ^ 0xEDB8_8320 } else { c >> 1 };
        }
    }
    !c
}

/// Downloaded open-hardware projects (MIT / Apache), each against the board it was laid out on. Projects whose board
/// is out of step with the schematic, or that use repeated channels or harnesses, are listed with the counts they give
/// today, so a change shows up.
#[test]
fn open_hardware_projects_match_their_boards() {
    let root = PathBuf::from(std::env::var("BS_ALTIUM_SAMPLES").unwrap_or_else(|_| "D:/BetterSPICE-temp/agents/al1/samples".into()));
    if !root.exists() {
        loud_skip::skip(&format!("Altium sample folder {} not found (BS_ALTIUM_SAMPLES)", root.display()));
        return;
    }
    // (project, board, exact)
    let cases = [
        ("qfsae/reference/Buck/Buck.PrjPcb", "qfsae/reference/Buck/Buck.PcbDoc", true),
        ("qfsae/Debugger/Debugger.PrjPcb", "qfsae/Debugger/Debugger.PcbDoc", true),
        ("qfsae/Steering/Steering.PrjPcb", "qfsae/Steering/PCB.pcbdoc", true),
        ("qfsae/Transceiver/Transceiver.PrjPcb", "qfsae/Transceiver/Transceiver.PcbDoc", true),
        ("qfsae/DevKit/DevKit.PrjPcb", "qfsae/DevKit/DevKit.PcbDoc", true),
        ("qfsae/bspd/001/BSPD_V2.PrjPcb", "qfsae/bspd/001/BSPD_V2.1.PcbDoc", true),
        ("qfsae/bspd/002/BSPD_002.PrjPcb", "qfsae/bspd/002/BSPD_002.PcbDoc", true),
        ("qfsae/Analog to CAN/Rev2/A2Crev2.PrjPcb", "qfsae/Analog to CAN/Rev2/PCB.PcbDoc", true),
        ("qfsae/Q23_BRAKE_LIGHT/Q23_BRAKE_LIGHT.PrjPcb", "qfsae/Q23_BRAKE_LIGHT/Q23_BRAKE_LIGHT.PcbDoc", true),
        ("otii/Qoitech-DebugSwitch.PrjPCB", "otii/DebugSwitch.PcbDoc", true),
        ("lan7800/1-Draw/USB-ETH.PrjPcb", "lan7800/1-Draw/PCB-LAYOUT.PcbDoc", true),
        ("usbhub/Hardware/Altium/USB3.2_Hub_4Port.PrjPcb", "usbhub/Hardware/Altium/USB3.2_Hub_4Port.PcbDoc", true),
        ("bms/BMS-Board.PrjPCB", "bms/PCB.PcbDoc", true),
    ];
    let mut total = 0;
    for (prj, pcb, exact) in cases {
        let p = root.join(prj);
        if !p.exists() {
            loud_skip::skip(&format!("Altium sample {prj} not downloaded"));
            continue;
        }
        let t = std::time::Instant::now();
        let (ir, r) = import_file(&p);
        let ms = t.elapsed().as_millis();
        let board: BTreeMap<(String, String), String> = altium::pcbdoc_pad_nets(&std::fs::read(root.join(pcb)).unwrap()).unwrap().into_iter().map(|(d, p, n)| ((d, p), n)).collect();
        let (merges, splits, n, _) = compare(&ir, &board);
        eprintln!("{prj}: {n} pins, {} merges, {} splits, {ms} ms; {}", merges.len(), splits.len(), r.report["summary"].as_str().unwrap_or(""));
        total += n;
        if exact {
            assert!(merges.is_empty() && splits.is_empty(), "{prj}: merges {merges:?} splits {splits:?}");
        }
        assert!(r.diags.iter().all(|d| !d.is_error()), "{prj}: {:?}", r.diags.iter().filter(|d| d.is_error()).map(|d| d.message.clone()).collect::<Vec<_>>());
        assert!(ms < 20_000, "{prj} took {ms} ms");
    }
    eprintln!("{total} pins compared");
}
