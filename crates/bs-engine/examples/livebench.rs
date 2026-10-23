//! Dev helper: live speed of every circuit under a folder (or given files), native.
//! usage: livebench <dir|file.bsc>... [--secs 0.5]
//! Per circuit: Live::new time, then advance in 16 ms slices toward the circuit's sim.speed (sim seconds per
//! wall second) for `secs` of wall time, flat out; prints the fraction of real time reached (slowest first),
//! steps, us/step, unknowns and the share of rejected steps.
use std::time::Instant;

fn collect(p: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    if p.is_dir() {
        if p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('_')) {
            return;
        }
        let mut v: Vec<_> = std::fs::read_dir(p).unwrap().flatten().map(|e| e.path()).collect();
        v.sort();
        for e in v {
            collect(&e, out);
        }
    } else if p.extension().is_some_and(|x| x == "bsc") {
        out.push(p.to_path_buf());
    }
}

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut secs = 0.5;
    if let Some(i) = args.iter().position(|a| a == "--secs") {
        secs = args[i + 1].parse().unwrap();
        args.drain(i..i + 2);
    }
    let mut files = Vec::new();
    for a in &args {
        collect(std::path::Path::new(a), &mut files);
    }
    let mut rows = Vec::new();
    for f in &files {
        let Ok(txt) = std::fs::read_to_string(f) else { continue };
        let Ok(c) = bs_engine::load_path(f).or_else(|_| bs_engine::load(&txt)) else { continue };
        let speed = c.file.sim.speed.unwrap_or(1e-3);
        let t0 = Instant::now();
        let Ok(mut l) = bs_engine::Live::new(&c) else { continue };
        let t_new = t0.elapsed().as_secs_f64();
        let w0 = Instant::now();
        let (mut steps, mut rej) = (0u64, 0u64);
        let mut stopped = String::new();
        while w0.elapsed().as_secs_f64() < secs {
            let r = l.advance(speed * 0.016, 16.0);
            steps += r.steps as u64;
            rej += r.rejected as u64;
            if r.stopped {
                stopped = r.diags.iter().map(|d| d.code.clone()).collect::<Vec<_>>().join(",");
                break;
            }
        }
        let wall = w0.elapsed().as_secs_f64();
        let t = l.frame().t;
        let ratio = t / (speed * wall);
        rows.push((ratio, format!(
            "{:7.1} %  {:>9} steps {:7.2} us/step  rej {:4.1} %  new {:6.1} ms  nodes {:4}  {}{}",
            100.0 * ratio,
            steps,
            wall * 1e6 / steps.max(1) as f64,
            100.0 * rej as f64 / (steps + rej).max(1) as f64,
            t_new * 1e3,
            l.frame().node_v.len(),
            f.display(),
            if stopped.is_empty() { String::new() } else { format!("  STOPPED {stopped}") }
        )));
    }
    rows.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    for (_, r) in &rows {
        println!("{r}");
    }
}
