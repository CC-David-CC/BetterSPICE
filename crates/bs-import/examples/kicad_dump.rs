use bs_import::*;
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let p = std::path::PathBuf::from(&a[0]);
    let text = std::fs::read_to_string(&p).unwrap();
    let files = DirFiles { root: p.parent().unwrap().to_path_buf() };
    let ir = kicad::read(&p.file_name().unwrap().to_string_lossy(), &text, &files).map_err(|d| format!("{:?}", d)).unwrap();
    let nl = netlist::build(&ir);
    for r in &a[1..] {
        for (si, s) in ir.syms.iter().enumerate() {
            if &s.reference == r {
                println!("{} {} at {:?} rot {} mx {} my {} unit {}", s.reference, s.lib_id, s.at, s.rot, s.mirror_x, s.mirror_y, s.unit);
                for (pi, pn) in s.pins.iter().enumerate() {
                    let n = &nl.nets[nl.pin_net[si][pi]];
                    println!("  pin {} '{}' {:?} {} hidden={} side={} -> {} aliases {:?} ({} pins)", pn.number, pn.name, pn.at, pn.etype, pn.hidden, pn.side, n.name, n.aliases, n.pins.len());
                }
            }
        }
    }
}
