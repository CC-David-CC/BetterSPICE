//! Dev helper: run a .bsc through bs-engine and print the result plus the
//! ngspice deck as JSON (used by a local ngspice comparison script).
//! usage: verify <file.bsc> op | tran <stop> <max_step> | ac <src> <f0> <f1> <ppd> [reltol]
use bs_engine::analysis::{self, SimOptions};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let json = std::fs::read_to_string(&a[1]).expect("read");
    let c = bs_engine::load(&json).unwrap_or_else(|d| panic!("{d:#?}"));
    let f = |i: usize| a[i].parse::<f64>().unwrap();
    let mode = a[2].as_str();
    let reltol = match mode {
        "op" => a.get(3),
        "tran" => a.get(5),
        _ => a.get(7),
    }
    .map(|s| s.parse().unwrap())
    .unwrap_or(1e-3);
    let o = SimOptions { reltol, ..SimOptions::default() };
    let opt = format!(".options reltol={reltol}");
    let (deck, res) = match mode {
        "op" => (bs_engine::export::to_spice_deck(&c, &[&opt, ".op"]), serde_json::to_value(analysis::op_with(&c, &o).unwrap()).unwrap()),
        "tran" => {
            let (stop, ms) = (f(3), f(4));
            let line = format!(".tran {} {} 0 {}", ms, stop, ms);
            (bs_engine::export::to_spice_deck(&c, &[&opt, &line]), serde_json::to_value(analysis::tran_with(&c, stop, ms, &o).unwrap()).unwrap())
        }
        "ac" => {
            let src = &a[3];
            let (f0, f1, ppd) = (f(4), f(5), f(6) as u32);
            let mut d = bs_engine::export::to_spice_ac(&c, Some(src));
            d.push_str(&format!("{opt}\n.ac dec {ppd} {f0} {f1}\n.end\n"));
            (d, serde_json::to_value(analysis::ac_with(&c, src, f0, f1, ppd, &o).unwrap()).unwrap())
        }
        _ => panic!("mode"),
    };
    println!("{}", serde_json::json!({ "deck": deck, "result": res }));
}
