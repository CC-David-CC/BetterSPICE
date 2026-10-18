//! Dev helper: load every .bsc under a directory, run OP and a short live run.
//! usage: smoke <dir> [sim_seconds]
use std::path::Path;

fn walk(p: &Path, out: &mut Vec<std::path::PathBuf>) {
    if let Ok(rd) = std::fs::read_dir(p) {
        for e in rd.flatten() {
            let q = e.path();
            if q.is_dir() {
                walk(&q, out);
            } else if q.extension().is_some_and(|x| x == "bsc") {
                out.push(q);
            }
        }
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut files = Vec::new();
    walk(Path::new(&a[1]), &mut files);
    files.sort();
    let (mut ok, mut bad) = (0, 0);
    for f in &files {
        let name = f.display().to_string();
        let json = std::fs::read_to_string(f).unwrap();
        let c = match bs_engine::load(&json) {
            Ok(c) => c,
            Err(d) => {
                bad += 1;
                let e = d.iter().find(|x| x.is_error()).unwrap();
                println!("LOAD  {name}: {} {}", e.code, e.message);
                continue;
            }
        };
        let t0 = std::time::Instant::now();
        let mut live = match bs_engine::Live::new(&c) {
            Ok(l) => l,
            Err(d) => {
                bad += 1;
                println!("OP    {name}: {} {}", d[0].code, d[0].message);
                continue;
            }
        };
        let stop = c.file.sim.simulate.as_ref().and_then(|s| s.stop).unwrap_or(0.0);
        let dur = a.get(2).and_then(|s| s.parse().ok()).unwrap_or(if stop > 0.0 { stop } else { 0.01 });
        let mut steps = 0u64;
        let mut fail = None;
        while live.frame().t < dur && t0.elapsed().as_secs_f64() < 20.0 {
            let r = live.advance(dur / 50.0, 1e9);
            steps += r.steps as u64;
            if let Some(d) = r.diags.iter().find(|d| d.is_error()) {
                fail = Some(format!("{} {}", d.code, d.message));
                break;
            }
        }
        let el = t0.elapsed().as_secs_f64();
        match fail {
            Some(m) => {
                bad += 1;
                println!("TRAN  {name}: {m}");
            }
            None if live.frame().t < dur => {
                bad += 1;
                println!("SLOW  {name}: reached {:.3e} of {:.3e} s in {el:.1} s ({steps} steps)", live.frame().t, dur);
            }
            None => {
                ok += 1;
                println!("ok    {name}: {steps} steps, {:.2} us/step, {el:.2} s", el * 1e6 / steps.max(1) as f64);
            }
        }
    }
    println!("{ok} ok, {bad} failed");
}
