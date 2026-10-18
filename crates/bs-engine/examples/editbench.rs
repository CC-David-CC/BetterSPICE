//! Live::edit cost on a big sheet: usage editbench [n_parts]
use std::time::Instant;
fn main() {
    let n: usize = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(5000);
    let mk = |rval: f64| {
        let mut parts = vec![r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}}"#.to_string(), r#"{"id":"G","type":"gnd","pins":[[0,4]]}"#.to_string()];
        let mut wires = vec![];
        // ladder: R from node k to k+1 along y=0, C from node k to ground rail y=4
        for k in 0..n / 2 {
            let x = (k as i32) * 4;
            let r = if k == 7 { rval } else { 1000.0 };
            parts.push(format!(r#"{{"id":"R{k}","type":"res","pins":[[{x},0],[{},0]],"p":{{"r":{r}}}}}"#, x + 4));
            parts.push(format!(r#"{{"id":"C{k}","type":"cap","pins":[[{},0],[{},4]],"p":{{"c":1e-9}}}}"#, x + 4, x + 4));
            wires.push(format!("[{x},4,{},4]", x + 4));
        }
        format!(r#"{{"bsc":1,"parts":[{}],"wires":[{}]}}"#, parts.join(","), wires.join(","))
    };
    let (a, b) = match std::env::args().nth(2) {
        Some(path) => {
            let a = std::fs::read_to_string(&path).unwrap();
            let mut v: serde_json::Value = serde_json::from_str(&a).unwrap();
            if let Some(ps) = v["parts"].as_array_mut() {
                if let Some(r) = ps.iter_mut().find(|p| p["type"] == "res") {
                    r["p"]["r"] = serde_json::json!(4321.0);
                }
            }
            (a, v.to_string())
        }
        None => (mk(1000.0), mk(2200.0)),
    };
    for _ in 0..3 {
        let t = Instant::now();
        let f = bs_engine::circuit::parse_file(&a).unwrap();
        let t1 = t.elapsed().as_secs_f64() * 1e3;
        let t = Instant::now();
        let _c = bs_engine::circuit::netlist(f);
        println!("parse_file {:.1} ms, netlist {:.1} ms", t1, t.elapsed().as_secs_f64() * 1e3);
    }
    let t = Instant::now();
    let pc = bs_engine::parse(&a).unwrap();
    println!("parse+netlist {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
    let t = Instant::now();
    let _ = bs_engine::validate(&pc);
    println!("validate {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
    let t = Instant::now();
    let c = bs_engine::load(&a).unwrap_or_else(|d| panic!("{:?}", d.first()));
    println!("{} parts, {} nets", c.parts.len(), c.nets.len());
    println!("load {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
    let t = Instant::now();
    let mut l = bs_engine::Live::new(&c).unwrap();
    println!("Live::new {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
    l.advance(1e-6, 100.0);
    let t = Instant::now();
    let c2 = bs_engine::load(&b).unwrap();
    println!("load (edit) {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
    let t = Instant::now();
    l.edit(&c2).unwrap();
    println!("Live::edit {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
    let t = Instant::now();
    let _ = bs_engine::validate(&c2);
    println!("checks {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
    let t = Instant::now();
    let _ = bs_engine::engine::Engine::new(&c2).unwrap();
    println!("Engine::new {:.1} ms", t.elapsed().as_secs_f64() * 1e3);
}
