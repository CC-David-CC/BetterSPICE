// The live view at Simulate's step gives Simulate's numbers to the last bit (the live accuracy figure, section 3.1).
// The live engine runs with the document's `sim.dt` and `set_dt` both at Simulate's max step, a scope row on every
// step; every Simulate time point the live run also has is compared bit for bit, every node voltage and every pin
// current of a two-pin part. Simulate ends on its stop breakpoint (the last two points: the gap before it split in
// two, then the stop itself) and the live run has no stop, so points within 3 max steps of the stop are not compared,
// as in the figure.
// The diode and LED examples differed (V(RECTIFIER) 6.6e-8 of its range): their max step is 1 / 25 of the stop time,
// Simulate's first step min(stop / 100, max step) / 100 = 0.5 us and the live view's max step / 100 = 2 us; Newton then
// ended at other last digits at the first shared point (2 us) and every point after it differed.
use bs_engine::*;

struct Run {
    t: Vec<f64>,
    s: Vec<(String, Vec<f64>)>,
}

fn doc(path: &str, dt: Option<f64>) -> Circuit {
    let p = if path.contains(':') || path.starts_with('/') { path.to_string() } else { format!("{}/../../examples/{}", env!("CARGO_MANIFEST_DIR"), path) };
    let txt = std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{p}: {e}"));
    let mut v: serde_json::Value = serde_json::from_str(&txt).unwrap();
    if let Some(dt) = dt {
        v["sim"]["dt"] = serde_json::json!(dt);
    }
    load(&v.to_string()).unwrap_or_else(|d| panic!("{path}: {d:#?}"))
}

fn times(c: &Circuit) -> (f64, f64) {
    let s = c.file.sim.simulate.as_ref();
    let stop = s.and_then(|s| s.stop).unwrap_or(5e-3);
    let ms = s.and_then(|s| s.max_step).unwrap_or(stop / 1000.0);
    (stop, ms)
}

fn live(c: &Circuit, dt: f64, stop: f64, names: &[String]) -> Run {
    let nets: Vec<i32> = names.iter().filter_map(|n| n.strip_prefix("V(").and_then(|n| n.strip_suffix(')'))).map(|n| c.nets.iter().position(|x| x.name == n).unwrap() as i32).collect();
    let parts: Vec<u32> = names.iter().filter_map(|n| n.strip_prefix("I(").and_then(|n| n.strip_suffix(')'))).map(|n| c.parts.iter().position(|p| p.id == n).unwrap() as u32).collect();
    let mut l = Live::new(c).unwrap_or_else(|d| panic!("{d:#?}"));
    l.set_dt(dt);
    l.set_steps_per_ms(1.0);
    l.set_sampler(&nets, &parts, 1e-300);
    let w = 1 + nets.len() + parts.len();
    let f = l.frame();
    let mut rows = vec![f.t];
    rows.extend(nets.iter().map(|&k| f.node_v[k as usize]));
    rows.extend(parts.iter().map(|&k| f.pin_i[k as usize][0]));
    let mut t = 0.0;
    while t < stop {
        let r = l.advance(stop / 200.0, 1e9);
        assert!(!r.stopped, "{:#?}", r.diags);
        t = r.t;
        let mut b = vec![0.0; l.sampled_len()];
        l.take_samples(&mut b);
        rows.extend(b);
    }
    let n = rows.len() / w;
    let col = |j: usize| (0..n).map(|k| rows[k * w + j]).collect::<Vec<f64>>();
    Run { t: col(0), s: names.iter().enumerate().map(|(j, nm)| (nm.clone(), col(1 + j))).collect() }
}

struct Cmp {
    signals: usize,
    differ: usize,
    matched: usize,
    unmatched: usize,
}

/// Live at Simulate's max step against Simulate on Simulate's points up to 3 max steps before the stop; prints each
/// difference and each Simulate point the live run does not have.
fn compare(path: &str) -> Cmp {
    let c0 = doc(path, None);
    let (stop, ms) = times(&c0);
    let c = doc(path, Some(ms));
    let sim = analysis::tran(&c0, stop, ms).unwrap_or_else(|d| panic!("{path}: {d:#?}"));
    let two: Vec<String> = c0.parts.iter().filter(|p| p.pins.len() == 2 && p.kind != "gnd").map(|p| format!("I({})", p.id)).collect();
    let names: Vec<String> = sim.series.iter().map(|s| s.name.clone()).filter(|n| (n.starts_with("V(") && !n.starts_with("V(N@")) || two.contains(n)).collect();
    let lv = live(&c, ms, stop, &names);
    let (mut bad, mut matched, mut unmatched) = (0, 0, 0);
    let mut first = true;
    for (nm, lvv) in &lv.s {
        let sv = &sim.series.iter().find(|s| &s.name == nm).unwrap().values;
        let mut j = 0;
        let mut worst: Option<(f64, f64, f64)> = None;
        for (k, &t) in sim.t.iter().enumerate() {
            if t > stop - 3.0 * ms {
                break;
            }
            while j + 1 < lv.t.len() && lv.t[j] < t {
                j += 1;
            }
            if lv.t[j] != t {
                if first {
                    unmatched += 1;
                    eprintln!("{path}: Simulate point {k} t = {t:e} has no live point (live {:e})", lv.t[j]);
                }
                continue;
            }
            if first {
                matched += 1;
            }
            if lvv[j].to_bits() != sv[k].to_bits() && worst.is_none() {
                worst = Some((t, sv[k], lvv[j]));
            }
        }
        first = false;
        if let Some((t, a, b)) = worst {
            bad += 1;
            eprintln!("{path}: {nm} first differs at t = {t:e}: Simulate {a:e}, live {b:e}");
        }
    }
    Cmp { signals: lv.s.len(), differ: bad, matched, unmatched }
}


/// Wide sweep, driven by the environment (HU2_FILES = a text file with one path under examples/ per line, or absolute
/// path of a .bsc). Prints one line per circuit: OK / DIFF / SKIP. Ignored by default.
#[test]
#[ignore]
fn hu2_sweep() {
    let list = std::env::var("HU2_FILES").expect("HU2_FILES");
    let txt = std::fs::read_to_string(list).unwrap();
    for path in txt.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let p = path.to_string();
        let r = std::panic::catch_unwind(|| compare(&p));
        match r {
            Ok(c) => println!("HU2 {} {path} signals={} differ={} matched={} unmatched={}", if c.differ == 0 && c.unmatched == 0 { "OK" } else { "DIFF" }, c.signals, c.differ, c.matched, c.unmatched),
            Err(_) => println!("HU2 SKIP {path}"),
        }
    }
}

#[test]
#[ignore]
fn hu2_times() {
    let path = std::env::var("HU2_FILE").unwrap();
    let c0 = doc(&path, None);
    let (stop, ms) = times(&c0);
    let c = doc(&path, Some(ms));
    let sim = analysis::tran(&c0, stop, ms).unwrap();
    let names: Vec<String> = sim.series.iter().map(|s| s.name.clone()).filter(|n| n.starts_with("V(") && !n.starts_with("V(N@")).take(1).collect();
    let lv = live(&c, ms, stop, &names);
    let from: f64 = std::env::var("HU2_FROM").ok().and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let n: usize = std::env::var("HU2_N").ok().and_then(|v| v.parse().ok()).unwrap_or(15);
    println!("stop {stop:e} max step {ms:e}");
    let si = sim.t.iter().position(|&t| t >= from).unwrap_or(0);
    let li = lv.t.iter().position(|&t| t >= from).unwrap_or(0);
    for k in 0..n {
        let a = sim.t.get(si + k).copied().unwrap_or(f64::NAN);
        let b = lv.t.get(li + k).copied().unwrap_or(f64::NAN);
        println!("sim {:.12e}  live {:.12e}  {}", a, b, if a == b { "" } else { "<--" });
    }
}
