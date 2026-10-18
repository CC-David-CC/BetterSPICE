use std::time::Instant;
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let tran = !args.iter().any(|a| a == "--no-tran");
    for f in args.iter().filter(|a| !a.starts_with("--")) {
        let src = std::fs::read_to_string(f).unwrap();
        let j: serde_json::Value = serde_json::from_str(&src).unwrap();
        let name = std::path::Path::new(f).file_name().unwrap().to_string_lossy().to_string();
        let c = match bs_engine::load(&src) {
            Ok(c) => c,
            Err(d) => { for x in d { println!("{name}: LOAD {} {} | {}", x.code, x.message, x.fix); } continue; }
        };
        let mut nerr = 0;
        for x in bs_engine::validate(&c) {
            println!("{name}: VALIDATE {:?} {} {}", x.severity, x.code, x.message);
            nerr += 1;
        }
        if !tran { if nerr == 0 { println!("{name}: ok"); } continue; }
        let stop = j["sim"]["simulate"]["stop"].as_f64().unwrap_or(0.01);
        let ms = j["sim"]["simulate"]["maxStep"].as_f64().unwrap_or(stop / 2000.0).max(stop / 200000.0);
        let t0 = Instant::now();
        match bs_engine::analysis::tran(&c, stop, ms) {
            Err(d) => { for x in d { println!("{name}: TRAN {} {} | {}", x.code, x.message, x.fix); } }
            Ok(w) => {
                let n = w.t.len();
                let from = n * 4 / 5;
                let mut parts = vec![];
                for s in &w.series {
                    if !s.name.starts_with("V(") || s.name.starts_with("V(N") { continue; }
                    let tail = &s.values[from..];
                    let mn = tail.iter().cloned().fold(f64::INFINITY, f64::min);
                    let mx = tail.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                    parts.push(format!("{} {:.3}..{:.3}", s.name, mn, mx));
                }
                for x in &w.diags { println!("{name}: WARN {} {}", x.code, x.message); }
                println!("{name}: tran {} pts {:.1}s | {}", n, t0.elapsed().as_secs_f64(), parts.join(" | "));
            }
        }
    }
}
