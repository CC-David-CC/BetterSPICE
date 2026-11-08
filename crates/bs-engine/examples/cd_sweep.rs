//! Dev helper (convergence doctor): run the op and the circuit's own transient of every .bsc under the given folders and
//! print one JSON line per circuit: the errors, and the convergence and stress warnings (W_CONVERGENCE_AIDS, W_OVER_*,
//! W_DIODE_ACROSS_SOURCE). With `--no-rescue` the doctor is off, which finds the circuits that need it.
//! usage: cd_sweep [--no-rescue] [--reltol x] [--itl dc tran] [--timeout 30] <folder|file>...
use bs_engine::analysis::{op_with, tran_with, SimOptions};
use std::sync::mpsc;
use std::time::Duration;

fn files(p: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    if p.is_dir() {
        let mut v: Vec<_> = std::fs::read_dir(p).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        v.sort();
        for q in v {
            files(&q, out);
        }
    } else if p.extension().is_some_and(|e| e == "bsc") {
        out.push(p.to_path_buf());
    }
}

fn main() {
    let mut rescue = true;
    let mut timeout = 30u64;
    let mut reltol: Option<f64> = None;
    let mut itl: Option<(u32, u32)> = None;
    let mut paths = vec![];
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        match a.as_str() {
            "--no-rescue" => rescue = false,
            "--itl" => {
                let a = it.next().and_then(|v| v.parse().ok()).unwrap_or(100);
                let b = it.next().and_then(|v| v.parse().ok()).unwrap_or(20);
                itl = Some((a, b));
            }
            "--reltol" => reltol = it.next().and_then(|v| v.parse().ok()),
            "--timeout" => timeout = it.next().and_then(|v| v.parse().ok()).unwrap_or(30),
            _ => paths.push(std::path::PathBuf::from(a)),
        }
    }
    let mut all = vec![];
    for p in &paths {
        files(p, &mut all);
    }
    for f in all {
        let (tx, rx) = mpsc::channel();
        let f2 = f.clone();
        let reltol = reltol;
        let itl = itl;
        std::thread::Builder::new()
            .stack_size(64 << 20)
            .spawn(move || {
                let r = (|| -> serde_json::Value {
                    let c = match bs_engine::load_path(&f2) {
                        Ok(c) => c,
                        Err(d) => return serde_json::json!({ "load": d.iter().map(|x| x.code.clone()).collect::<Vec<_>>() }),
                    };
                    let mut o = SimOptions::for_circuit(&c);
                    o.rescue = rescue;
                    if let Some((a, b)) = itl {
                        o.itl_dc = a;
                        o.itl_tran = b;
                    }
                    if let Some(r) = reltol {
                        o.reltol = r;
                    }
                    let pick = |ds: &[bs_engine::Diag]| -> Vec<serde_json::Value> {
                        ds.iter()
                            .filter(|d| d.is_error() || d.code.starts_with("W_OVER") || d.code == "W_DIODE_ACROSS_SOURCE" || d.code == "W_CONVERGENCE_AIDS")
                            .map(|d| serde_json::json!({ "code": d.code, "msg": d.message, "parts": d.parts }))
                            .collect()
                    };
                    let mut out = serde_json::Map::new();
                    match op_with(&c, &o) {
                        Ok(r) => out.insert("op".into(), pick(&r.diags).into()),
                        Err(d) => out.insert("op_err".into(), pick(&d).into()),
                    };
                    let sim = c.file.sim.simulate.clone();
                    let stop = sim.as_ref().and_then(|s| s.stop).unwrap_or(0.0);
                    if stop > 0.0 {
                        let ms = sim.as_ref().and_then(|s| s.max_step).filter(|m| *m > 0.0).unwrap_or(stop / 1000.0);
                        match tran_with(&c, stop, ms, &o) {
                            Ok(w) => out.insert("tran".into(), pick(&w.diags).into()),
                            Err(d) => out.insert("tran_err".into(), pick(&d).into()),
                        };
                    }
                    out.into()
                })();
                let _ = tx.send(r);
            })
            .unwrap();
        let name = f.to_string_lossy().replace('\\', "/");
        match rx.recv_timeout(Duration::from_secs(timeout)) {
            Ok(r) => println!("{}", serde_json::json!({ "file": name, "r": r })),
            Err(_) => {
                println!("{}", serde_json::json!({ "file": name, "timeout": timeout }));
                // a run that does not finish keeps its thread: end the sweep rather than pile them up
                eprintln!("timeout on {name}");
            }
        }
    }
    std::process::exit(0);
}
