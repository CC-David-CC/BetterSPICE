//! Compare an Altium schematic import with the board's own netlist (the pad nets of the `.PcbDoc`):
//! `cargo run -p bs-import --example altium_oracle -- <x.SchDoc|x.PrjPcb> <board.PcbDoc> [--full]`
//!
//! Pin-to-net membership is compared both ways on every pin the two share: a schematic net whose pins sit on two board
//! nets is a merge, a board net whose pins sit on two schematic nets is a split. With `--full` the whole import runs too
//! (matching, emission, the import check) and its summary is printed.

use std::collections::{BTreeMap, BTreeSet};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        eprintln!("usage: altium_oracle <x.SchDoc|x.PrjPcb> <board.PcbDoc> [--full]");
        std::process::exit(2);
    }
    let src = std::path::Path::new(&args[0]);
    let bytes = std::fs::read(src).expect("read source");
    let files = bs_import::DirFiles { root: src.parent().unwrap_or(std::path::Path::new(".")).to_path_buf() };
    let name = src.file_name().unwrap().to_string_lossy().to_string();
    let t0 = std::time::Instant::now();
    let ir = match bs_import::read_ir(&name, &bytes, &files) {
        Ok(ir) => ir,
        Err(d) => {
            for x in d {
                eprintln!("{}: {}", x.code, x.message);
            }
            std::process::exit(1);
        }
    };
    let nl = bs_import::netlist::build(&ir);
    // --net NAME: every pin and label of the nets whose name contains NAME
    if let Some(i) = args.iter().position(|a| a == "--net") {
        let want = &args[i + 1];
        for (ni, n) in nl.nets.iter().enumerate() {
            if !n.name.contains(want.as_str()) {
                continue;
            }
            let pins: Vec<String> = n.pins.iter().map(|&(s, p)| format!("{}:{}.{}", ir.sheets[ir.syms[s].sheet].name, ir.syms[s].reference, ir.syms[s].pins[p].number)).collect();
            println!("NET {} aliases {:?}: {}", n.name, n.aliases, pins.join(" "));
            for l in &ir.labels {
                if nl.point_net.get(&(l.sheet, l.at)) == Some(&ni) {
                    println!("   label {:?} '{}' on {} at {:?}", l.kind, l.name, ir.sheets[l.sheet].name, l.at);
                }
            }
        }
    }
    let pcb = bs_import::altium::pcbdoc_pad_nets(&std::fs::read(&args[1]).expect("read board")).expect("board");
    let mut board: BTreeMap<(String, String), String> = BTreeMap::new();
    for (d, p, n) in pcb {
        board.insert((d, p), n);
    }
    let mut sch: BTreeMap<(String, String), usize> = BTreeMap::new();
    let mut sch_only = 0;
    for (si, s) in ir.syms.iter().enumerate() {
        if s.power.is_some() {
            continue;
        }
        for (pi, p) in s.pins.iter().enumerate() {
            let k = (s.reference.clone(), p.number.clone());
            if board.contains_key(&k) {
                sch.insert(k, nl.pin_net[si][pi]);
            } else {
                sch_only += 1;
            }
        }
    }
    let shared: BTreeSet<(String, String)> = sch.keys().cloned().collect();
    let mut by_sch: BTreeMap<usize, BTreeSet<String>> = BTreeMap::new();
    let mut by_board: BTreeMap<String, BTreeSet<usize>> = BTreeMap::new();
    for k in &shared {
        by_sch.entry(sch[k]).or_default().insert(board[k].clone());
        by_board.entry(board[k].clone()).or_default().insert(sch[k]);
    }
    let merges: Vec<_> = by_sch.iter().filter(|(_, b)| b.len() > 1).collect();
    let splits: Vec<_> = by_board.iter().filter(|(_, s)| s.len() > 1).collect();
    let board_only = board.keys().filter(|k| !shared.contains(*k)).count();
    println!(
        "{name}: {} parts, {} pins compared, {} schematic-only pins, {} board-only pads; merges {}, splits {} ({:.0} ms)",
        ir.syms.iter().filter(|s| s.power.is_none()).count(),
        shared.len(),
        sch_only,
        board_only,
        merges.len(),
        splits.len(),
        t0.elapsed().as_secs_f64() * 1000.0
    );
    for (n, b) in merges.iter().take(15) {
        let pins: Vec<String> = shared.iter().filter(|k| sch[*k] == **n).map(|k| format!("{}.{}={}", k.0, k.1, board[k])).take(8).collect();
        println!("  MERGE {} -> {:?}: {}", nl.nets[**n].name, b, pins.join(" "));
    }
    for (b, s) in splits.iter().take(15) {
        let pins: Vec<String> = shared.iter().filter(|k| &board[*k] == *b).map(|k| format!("{}.{}={}", k.0, k.1, nl.nets[sch[k]].name)).take(8).collect();
        println!("  SPLIT board {b} -> {} schematic nets: {}", s.len(), pins.join(" "));
    }
    if args.iter().any(|a| a == "--full") {
        let t1 = std::time::Instant::now();
        let r = bs_import::import_ir(&ir, &bs_import::Options::default());
        println!("  import: {} ({:.0} ms)", r.report["summary"].as_str().unwrap_or(""), t1.elapsed().as_secs_f64() * 1000.0);
        for d in r.diags.iter().filter(|d| d.is_error()) {
            println!("  ERROR {}: {}", d.code, d.message);
        }
        if args.iter().any(|a| a == "--parts") {
            for u in r.report["unmatched"].as_array().cloned().unwrap_or_default() {
                println!("  BOX {} '{}' {} : {}", u["ref"].as_str().unwrap_or(""), u["value"].as_str().unwrap_or(""), u["symbol"].as_str().unwrap_or(""), u["reason"].as_str().unwrap_or(""));
            }
            for m in r.report["matched"].as_array().cloned().unwrap_or_default() {
                println!("  OK {} '{}' {} -> {} {} ({}) {}", m["ref"].as_str().unwrap_or(""), m["value"].as_str().unwrap_or(""), m["symbol"].as_str().unwrap_or(""), m["type"].as_str().unwrap_or(""), m["variant"].as_str().unwrap_or(""), m["confidence"], m["rule"].as_str().unwrap_or(""));
            }
            for w in r.diags.iter().filter(|d| !d.is_error()) {
                println!("  WARN {}: {}", w.code, w.message);
            }
        }
    }
}
