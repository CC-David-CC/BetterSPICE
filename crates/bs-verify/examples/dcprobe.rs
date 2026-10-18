//! Debug helper: which side of a DC sweep mismatch is less converged.
//! usage: dcprobe <file.bsc> <source> <start> <stop> <step> <signal>
use bs_engine::analysis::{self, SimOptions};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let c = bs_engine::load(&std::fs::read_to_string(&a[1]).unwrap()).unwrap();
    let src = &a[2];
    let f = |i: usize| a[i].parse::<f64>().unwrap();
    let (s0, s1, st) = (f(3), f(4), f(5));
    let sig = &a[6];
    let nn = bs_verify::ng_name(&c, sig).unwrap();
    let ours = |rt: f64| analysis::dc_sweep_with(&c, src, s0, s1, st, &SimOptions { reltol: rt, ..SimOptions::default() }).unwrap().get(sig).unwrap().values.clone();
    let ng = |rt: f64| {
        let deck = bs_engine::export::to_spice_deck(&c, &[&format!(".options reltol={rt:e}"), &format!(".dc {} {s0:e} {s1:e} {st:e}", bs_verify::spice_elem(src, 'V'))]);
        bs_ngspice::run_ngspice(&deck, None).unwrap().get(&nn).unwrap().values.clone()
    };
    let truth = ng(1e-10);
    let truth_ours = ours(1e-10);
    let maxd = |x: &[f64], y: &[f64]| x.iter().zip(y).map(|(p, q)| (p - q).abs()).fold(0.0, f64::max);
    println!("ngspice(1e-10) vs ours(1e-10): {:.3e}", maxd(&truth, &truth_ours));
    for rt in [1e-3, 1e-6, 1e-8] {
        println!("reltol {rt:e}: ours vs truth {:.3e}, ngspice vs truth {:.3e}, ours vs ngspice {:.3e}", maxd(&ours(rt), &truth), maxd(&ng(rt), &truth), maxd(&ours(rt), &ng(rt)));
    }
}
