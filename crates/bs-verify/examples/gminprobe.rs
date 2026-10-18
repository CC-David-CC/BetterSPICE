//! Debug helper: op-point node voltages vs gmin in both simulators.
//! usage: gminprobe <file.bsc> <signal> [gmin...]
use bs_engine::analysis::{self, SimOptions};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let c = bs_engine::load(&std::fs::read_to_string(&a[1]).unwrap()).unwrap();
    let sig = &a[2];
    let nn = bs_verify::ng_name(&c, sig).unwrap();
    let net = c.nets.iter().position(|n| format!("V({})", n.name) == *sig).unwrap();
    for g in a[3..].iter().map(|s| s.parse::<f64>().unwrap()) {
        let o = SimOptions { reltol: 1e-9, vntol: 1e-12, abstol: 1e-15, gmin: g, ..SimOptions::default() };
        let ours = analysis::op_with(&c, &o).unwrap().node_v[net];
        let deck = bs_engine::export::to_spice_deck(&c, &[&format!(".options reltol=1e-9 vntol=1e-12 abstol=1e-15 gmin={g:e}"), ".op"]);
        let ng = bs_ngspice::run_ngspice(&deck, None).unwrap().get(&nn).unwrap().values[0];
        println!("gmin {g:e}: ours {ours:.12} ngspice {ng:.12} diff {:+.4e}", ours - ng);
    }
}
