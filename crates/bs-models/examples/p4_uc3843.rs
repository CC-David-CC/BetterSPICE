//! P4 diagnostic: run Simulate (accurate) on a .bsc file, print the time, the diags and the final netlist tail.
//! usage: p4_uc3843 <file.bsc> [out.json]
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let json = std::fs::read_to_string(&a[1]).unwrap();
    let base = std::path::Path::new(&a[1]).parent().unwrap().to_path_buf();
    let t = std::time::Instant::now();
    let r = bs_models::accurate::simulate_accurate(&json, "tran", &serde_json::json!({}), &base);
    let el = t.elapsed().as_secs_f64();
    match r {
        Ok(v) => {
            println!("OK in {el:.1} s");
            for d in v["diags"].as_array().into_iter().flatten() {
                println!("  diag {} {}", d["code"], d["message"].as_str().unwrap_or("").chars().take(160).collect::<String>());
            }
            let net = v["netlist"].as_str().unwrap_or("");
            let lines: Vec<&str> = net.lines().collect();
            println!("  netlist tail: {:?}", &lines[lines.len().saturating_sub(4)..]);
            if let Some(p) = a.get(2) {
                let w: bs_ngspice::NgWaves = serde_json::from_value(v["waves"].clone()).unwrap();
                let mut s = String::new();
                s.push_str("x");
                for se in &w.series { s.push(','); s.push_str(&se.name); }
                s.push('\n');
                for i in 0..w.x.len() {
                    s.push_str(&format!("{:e}", w.x[i]));
                    for se in &w.series { s.push_str(&format!(",{:e}", se.values.get(i).copied().unwrap_or(f64::NAN))); }
                    s.push('\n');
                }
                std::fs::write(p, s).unwrap();
            }
        }
        Err(e) => println!("ERR in {el:.1} s: {}", e.iter().map(|d| d.message.chars().take(200).collect::<String>()).collect::<Vec<_>>().join(" || ")),
    }
}
