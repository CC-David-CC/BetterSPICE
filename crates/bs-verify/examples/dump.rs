//! Debug helper: raw points of one signal from bs-engine and ngspice in a time window, at the
//! suite tolerances. usage: dump <file.bsc> <stop> <max_step> <signal> [t0] [t1] [reltol]
use bs_engine::analysis::{self, SimOptions};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let json = std::fs::read_to_string(&a[1]).expect("read");
    let c = bs_engine::load(&json).unwrap_or_else(|d| panic!("{d:#?}"));
    let f = |i: usize, d: f64| a.get(i).map(|s| s.parse::<f64>().unwrap()).unwrap_or(d);
    let (stop, ms) = (f(2, 0.0), f(3, 0.0));
    let sig = &a[4];
    let (t0, t1, rt) = (f(5, 0.0), f(6, stop), f(7, 1e-6));
    let o = SimOptions { reltol: rt, ..SimOptions::default() };
    let w = analysis::tran_with(&c, stop, ms, &o).unwrap_or_else(|d| panic!("{d:#?}"));
    let deck = bs_engine::export::to_spice_deck(&c, &[&format!(".options reltol={rt:e}"), &format!(".tran {ms:e} {stop:e} 0 {ms:e}")]);
    let ng = bs_ngspice::run_ngspice(&deck, None).unwrap();
    let nn = bs_verify::ng_name(&c, sig).expect("ngspice name");
    let os = w.get(sig).expect("our signal");
    let ns = ng.get(&nn).expect("ngspice signal");
    println!("ours: {} points, ngspice: {} points", w.t.len(), ng.x.len());
    let mut i = 0;
    let mut j = 0;
    while i < w.t.len() || j < ng.x.len() {
        let to = w.t.get(i).copied().unwrap_or(f64::INFINITY);
        let tn = ng.x.get(j).copied().unwrap_or(f64::INFINITY);
        if to <= tn {
            if to >= t0 && to <= t1 {
                println!("ours    t={:<14.6e} {:.9e}   (ngspice interp {:.9e})", to, os.values[i], bs_verify::compare::interp(&ng.x, &ns.values, to));
            }
            i += 1;
        } else {
            if tn >= t0 && tn <= t1 {
                println!("ngspice t={:<14.6e} {:.9e}   (ours interp {:.9e})", tn, ns.values[j], bs_verify::compare::interp(&w.t, &os.values, tn));
            }
            j += 1;
        }
    }
}
