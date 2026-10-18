//! Geometry sanity of a read: wire endpoints touching nothing, pins touching nothing.
use bs_import::*;
use std::collections::HashMap;
fn main() {
    for a in std::env::args().skip(1) {
        let p = std::path::PathBuf::from(&a);
        let bytes = std::fs::read(&p).unwrap();
        let files = DirFiles { root: p.parent().unwrap().to_path_buf() };
        let ir = match read_ir(&p.file_name().unwrap().to_string_lossy(), &bytes, &files) { Ok(i) => i, Err(d) => { println!("ERR {:?}", d[0].message); continue } };
        let mut cnt: HashMap<(usize, ir::Pt), (usize, usize)> = HashMap::new(); // (wire ends, pins)
        for w in &ir.wires { if w.a == w.b { continue; } cnt.entry((w.sheet, w.a)).or_default().0 += 1; cnt.entry((w.sheet, w.b)).or_default().0 += 1; }
        for s in &ir.syms { for pn in &s.pins { cnt.entry((s.sheet, pn.at)).or_default().1 += 1; } }
        let wire_ends = cnt.values().map(|c| c.0).sum::<usize>();
        let dangling = cnt.values().filter(|c| c.0 == 1 && c.1 == 0).count();
        let pin_on_wire = cnt.values().filter(|c| c.0 > 0 && c.1 > 0).map(|c| c.1).sum::<usize>();
        let pins: usize = ir.syms.iter().map(|s| s.pins.len()).sum();
        let nl = netlist::build(&ir);
        // nets with conflicting explicit names
        let mut conflicts = 0;
        for n in &nl.nets { let named: std::collections::BTreeSet<_> = n.aliases.iter().collect(); if named.len() > 1 { conflicts += 1; } }
        // dangling wire ends: distance to the nearest pin
        let pins_all: Vec<(usize, ir::Pt, String)> = ir.syms.iter().flat_map(|s| s.pins.iter().map(move |pn| (s.sheet, pn.at, format!("{}.{}", s.reference, pn.number)))).collect();
        let mut near = 0;
        let mut samples = Vec::new();
        for (&(sh, q), c) in &cnt {
            if c.0 == 1 && c.1 == 0 {
                let on_int = ir.wires.iter().any(|w| w.sheet == sh && w.a != q && w.b != q && ((w.a.0 == w.b.0 && w.a.0 == q.0 && q.1 > w.a.1.min(w.b.1) && q.1 < w.a.1.max(w.b.1)) || (w.a.1 == w.b.1 && w.a.1 == q.1 && q.0 > w.a.0.min(w.b.0) && q.0 < w.a.0.max(w.b.0))));
                if on_int { continue; }
                let best = pins_all.iter().filter(|p| p.0 == sh).map(|p| ((p.1 .0 - q.0).abs() + (p.1 .1 - q.1).abs(), p.2.clone())).min();
                if let Some((d, n)) = best { if d < 3000 { near += 1; if samples.len() < 12 { let rf = n.split('.').next().unwrap_or("").to_string(); let sy = ir.syms.iter().find(|s| s.reference == rf).unwrap(); samples.push(format!("{n}@{d} rot{} m{} end{:?} pins{:?}", sy.rot, sy.mirror_y, q, sy.pins.iter().map(|p| p.at).collect::<Vec<_>>())); } } }
            }
        }
        let isolated = nl.nets.iter().filter(|n| n.pins.len() == 1 && n.aliases.is_empty()).count();
        println!("   isolated pins (net of one pin, no name): {isolated} of {pins}");
        println!("   dangling (not T) near a pin: {near} {:?}", samples);
        println!("{} syms={} pins={} pins_on_wire_end={} wire_ends={} dangling_ends={} nets={} nets_with_2+_names={}", p.display(), ir.syms.len(), pins, pin_on_wire, wire_ends, dangling, nl.nets.len(), conflicts);
    }
}
