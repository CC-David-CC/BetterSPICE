use bs_import::*;
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let bytes = std::fs::read(&a[0]).unwrap();
    let ir = read_ir(&a[0], &bytes, &DirFiles { root: std::path::PathBuf::from(".") }).map_err(|d| d[0].message.clone()).unwrap();
    let nl = netlist::build(&ir);
    for q in &a[1..] {
        let (r, pn) = q.split_once('.').unwrap();
        for (si, s) in ir.syms.iter().enumerate() {
            if s.reference == r {
                for (pi, p) in s.pins.iter().enumerate() {
                    if p.number == pn {
                        let n = &nl.nets[nl.pin_net[si][pi]];
                        println!("{q} '{}' sym {} at {:?} rot {} -> net {} aliases {:?} pins {}", p.name, s.lib_id, p.at, s.rot, n.name, n.aliases, n.pins.len());
                    }
                }
            }
        }
    }
}
