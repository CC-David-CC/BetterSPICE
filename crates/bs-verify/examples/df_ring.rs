//! Dev helper (agent DF): classify a W_TRAP_RINGING flag. For one circuit file it runs the circuit's own transient
//!   A  trapezoidal at the file's max step        (what the user sees)
//!   B  trapezoidal at max step / 4
//!   C  trapezoidal at max step / 8                (finer, same rule; skipped above 3 M points)
//!   D  Euler at max step
//!   E  Euler at max step / 4                      (reference: damped rule, no alternation)
//!   G  ngspice with Gear integration at max step  (needs `--gear`; the engine itself has no Gear)
//! and prints one tab-separated row per file: the flagged node, the longest run of point-to-point reversals in A
//! (length, time period of the alternation, peak-to-peak), the same for B, C, D, E and G, then the effect on what a
//! user reads: for the flagged node and for the worst of all voltage signals, the difference of the time mean and
//! of the peaks (max, min) between A and the fine reference E, as a fraction of the reference range.
//! usage: df_ring [--gear] <file.bsc>...   (an argument ending in .txt is a list of paths, one per line, text after
//! the first `:` ignored)
use bs_engine::analysis::{tran_with, Method, SimOptions};
use bs_engine::types::{Series, Waves};

struct Sig {
    t: Vec<f64>,
    v: Vec<f64>,
}

/// Longest run of reversals as `trap_ringing` counts them: (length, start index, end index).
fn longest_run(v: &[f64]) -> (usize, usize, usize) {
    let (lo, hi) = v.iter().filter(|x| x.is_finite()).fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &x| (a.min(x), b.max(x)));
    let floor = ((hi - lo) * 1e-3).max(1e-3);
    let (mut run, mut best, mut best_end) = (0usize, 0usize, 0usize);
    for k in 1..v.len().saturating_sub(1) {
        let (d1, d2) = (v[k] - v[k - 1], v[k + 1] - v[k]);
        if d1 * d2 < 0.0 && d1.abs() > floor && d2.abs() > floor {
            run += 1;
            if run > best {
                best = run;
                best_end = k;
            }
        } else {
            run = 0;
        }
    }
    (best, (best_end + 1).saturating_sub(best), best_end)
}

fn mean_peak(s: &Sig) -> (f64, f64, f64) {
    let (mut acc, mut mx, mut mn) = (0.0, f64::NEG_INFINITY, f64::INFINITY);
    for k in 1..s.t.len() {
        acc += 0.5 * (s.v[k] + s.v[k - 1]) * (s.t[k] - s.t[k - 1]);
    }
    for &x in &s.v {
        mx = mx.max(x);
        mn = mn.min(x);
    }
    let span = s.t.last().unwrap() - s.t[0];
    (acc / span.max(1e-300), mx, mn)
}

/// Local extrema with a swing above `thr` between neighbours (a crude cycle count) inside a time window.
fn extrema_in(s: &Sig, t0: f64, t1: f64, thr: f64) -> (usize, f64) {
    let idx: Vec<usize> = (0..s.t.len()).filter(|&k| s.t[k] >= t0 && s.t[k] <= t1).collect();
    let mut ex: Vec<f64> = vec![];
    let mut last = f64::NAN;
    let mut dir = 0i32;
    for &k in &idx {
        let x = s.v[k];
        if last.is_nan() {
            last = x;
            continue;
        }
        let d = x - last;
        if d.abs() > thr {
            let nd = if d > 0.0 { 1 } else { -1 };
            if dir != 0 && nd != dir {
                ex.push(s.t[k]);
            }
            dir = nd;
            last = x;
        } else if (dir > 0 && x > last) || (dir < 0 && x < last) {
            last = x;
        }
    }
    let half = if ex.len() >= 2 {
        let mut d: Vec<f64> = ex.windows(2).map(|w| w[1] - w[0]).collect();
        d.sort_by(|a, b| a.partial_cmp(b).unwrap());
        d[d.len() / 2]
    } else {
        0.0
    };
    (ex.len(), half)
}

fn sig_of(w: &Waves, name: &str) -> Option<Sig> {
    w.get(name).map(|s| Sig { t: w.t.clone(), v: s.values.clone() })
}

fn run_engine(c: &bs_engine::Circuit, stop: f64, ms: f64, method: Method) -> Result<Waves, String> {
    let o = SimOptions { method, ..SimOptions::default() };
    tran_with(c, stop, ms, &o).map_err(|d| d[0].message.clone())
}

fn ng_gear(c: &bs_engine::Circuit, stop: f64, ms: f64) -> Result<Waves, String> {
    let uic = if c.parts.iter().any(|p| matches!(p.kind.as_str(), "cap" | "ind") && p.has("ic")) { " uic" } else { "" };
    let mut d = bs_engine::export::to_spice(c);
    d.push_str(&format!(".options reltol=1e-3 method=gear\n.tran {:e} {:e} 0 {:e}{}\n.end\n", ms, stop, ms, uic));
    let r = bs_ngspice::run_ngspice(&d, None).map_err(|e| e.message)?;
    let mut w = Waves { x_name: "time".into(), t: r.x.clone(), ..Waves::default() };
    for s in r.series {
        w.series.push(Series { name: s.name, unit: s.unit, values: s.values });
    }
    Ok(w)
}

fn fmt_run(w: &Result<Waves, String>, node: &str) -> String {
    match w {
        Err(e) => format!("FAIL({})\t-\t-\t-", e.chars().take(30).collect::<String>().replace('\t', " ")),
        Ok(w) => match sig_of(w, node) {
            None => "nosig\t-\t-\t-".into(),
            Some(s) => {
                let (n, a, b) = longest_run(&s.v);
                if n == 0 {
                    return format!("{}\t0\t-\t-", w.t.len());
                }
                let pp = s.v[a..=b].iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(x, y), &z| (x.min(z), y.max(z)));
                // alternation period = two points
                let per = 2.0 * (s.t[b] - s.t[a]) / n as f64;
                format!("{}\t{}\t{:.3e}\t{:.3e}", w.t.len(), n, per, pp.1 - pp.0)
            }
        },
    }
}

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(|a| a == "--effect").unwrap_or(false) {
        args.remove(0);
        effect_main(args);
        return;
    }
    let gear = args.iter().any(|a| a == "--gear");
    args.retain(|a| a != "--gear");
    let mut files = vec![];
    for a in args {
        if a.ends_with(".txt") {
            for l in std::fs::read_to_string(&a).unwrap().lines() {
                if let Some((p, _)) = l.split_once(": ") {
                    if p.ends_with(".bsc") {
                        files.push(p.trim().to_string());
                    }
                }
            }
        } else {
            files.push(a);
        }
    }
    println!("file\tnode\tA_pts\tA_run\tA_period\tA_pp\tB_pts\tB_run\tB_period\tB_pp\tC_pts\tC_run\tC_period\tC_pp\tD_pts\tD_run\tD_period\tD_pp\tE_pts\tE_run\tE_period\tE_pp\tG_pts\tG_run\tG_period\tG_pp\tC_extrema_in_A_window\tC_median_half_period\tE_extrema_in_A_window\tE_median_half_period\tnode_dmean_A_E\tnode_dmax_A_E\tnode_dmin_A_E\tworst_dmean\tworst_dmean_sig\tworst_dpeak\tworst_dpeak_sig\tworst_dmean_D_E\tworst_dpeak_D_E");
    for f in files {
        let text = match std::fs::read_to_string(&f) {
            Ok(t) => t,
            Err(e) => {
                println!("{f}\tERR {e}");
                continue;
            }
        };
        let c = match bs_engine::load(&text) {
            Ok(c) => c,
            Err(_) => {
                println!("{f}\tLOAD FAILED");
                continue;
            }
        };
        let s = c.file.sim.simulate.clone().unwrap_or_default();
        let stop = s.stop.unwrap_or(1e-3);
        let ms = s.max_step.filter(|m| *m > 0.0).unwrap_or(stop / 1000.0);
        let a = run_engine(&c, stop, ms, Method::Trap);
        let aw = match &a {
            Ok(w) => w,
            Err(e) => {
                println!("{f}\tA FAILED {e}");
                continue;
            }
        };
        let node = match bs_engine::analysis::trap_ringing(aw) {
            Some((n, _)) => n,
            None => {
                println!("{f}\t(not flagged)");
                continue;
            }
        };
        let b = run_engine(&c, stop, ms / 4.0, Method::Trap);
        let cc = if aw.t.len() * 8 > 3_000_000 { Err("skipped (large)".to_string()) } else { run_engine(&c, stop, ms / 8.0, Method::Trap) };
        let d = run_engine(&c, stop, ms, Method::Euler);
        let e = run_engine(&c, stop, ms / 4.0, Method::Euler);
        let g = if gear { ng_gear(&c, stop, ms) } else { Err("skipped".into()) };
        let mut row = format!("{f}\t{node}\t{}\t{}\t{}\t{}\t{}\t{}", fmt_run(&a, &node), fmt_run(&b, &node), fmt_run(&cc, &node), fmt_run(&d, &node), fmt_run(&e, &node), fmt_run(&g, &node));
        // real oscillation in the finer runs inside the window of A's run
        let sa = sig_of(aw, &node).unwrap();
        let (n, i0, i1) = longest_run(&sa.v);
        let (t0, t1) = (sa.t[i0], sa.t[i1.min(sa.t.len() - 1)]);
        let (lo, hi) = sa.v.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(x, y), &z| (x.min(z), y.max(z)));
        let thr = (hi - lo) * 5e-3;
        for r in [&cc, &e] {
            match r.as_ref().ok().and_then(|w| sig_of(w, &node)) {
                Some(s) if n > 0 => {
                    let (k, h) = extrema_in(&s, t0, t1, thr);
                    row += &format!("\t{k}\t{h:.3e}");
                }
                _ => row += "\t-\t-",
            }
        }
        // what a user reads: mean and peaks against the fine Euler reference
        if let (Ok(ew), Ok(dw)) = (&e, &d) {
            let range = |s: &Sig| {
                let (m, x, n) = mean_peak(s);
                (m, x, n, (x - n).max(1e-9))
            };
            let mut worst = (0.0f64, String::new(), 0.0f64, String::new());
            let mut worst_d = (0.0f64, 0.0f64);
            for ser in ew.series.iter().filter(|s| s.unit == "V") {
                let sr = Sig { t: ew.t.clone(), v: ser.values.clone() };
                let (mr, xr, nr, rg) = range(&sr);
                if let Some(sx) = sig_of(aw, &ser.name) {
                    let (m, x, nn) = mean_peak(&sx);
                    let dm = (m - mr).abs() / rg;
                    let dp = ((x - xr).abs()).max((nn - nr).abs()) / rg;
                    if dm > worst.0 {
                        worst.0 = dm;
                        worst.1 = ser.name.clone();
                    }
                    if dp > worst.2 {
                        worst.2 = dp;
                        worst.3 = ser.name.clone();
                    }
                    if ser.name == node {
                        row += &format!("\t{:.3e}\t{:.3e}\t{:.3e}", (m - mr) / rg, (x - xr) / rg, (nn - nr) / rg);
                    }
                }
                if let Some(sx) = sig_of(dw, &ser.name) {
                    let (m, x, nn) = mean_peak(&sx);
                    worst_d.0 = worst_d.0.max((m - mr).abs() / rg);
                    worst_d.1 = worst_d.1.max(((x - xr).abs()).max((nn - nr).abs()) / rg);
                }
            }
            row += &format!("\t{:.3e}\t{}\t{:.3e}\t{}\t{:.3e}\t{:.3e}", worst.0, worst.1, worst.2, worst.3, worst_d.0, worst_d.1);
        }
        println!("{row}");
    }
}

/// `df_ring --effect <files>`: what the alternation does to a result a user reads. For each flagged circuit: the flagged node's
/// range and ring amplitude, and the difference of A (trapezoidal at the file's step) from B (trapezoidal at step / 4,
/// a different alternation period) in time mean and in max / min, over the node and over the worst signal of the whole circuit,
/// as a fraction of that signal's range. Run through `effect_main()` from `main` when the first argument is `--effect`.
pub fn effect_main(files: Vec<String>) {
    println!("file\tnode\tnode_range\tring_pp\tring_pp_over_range\tnode_dmean\tnode_dmax\tnode_dmin\tworst_dmean\tworst_dmean_sig\tworst_dpeak\tworst_dpeak_sig\tn_signals");
    for f in files {
        let Ok(text) = std::fs::read_to_string(&f) else { continue };
        let Ok(c) = bs_engine::load(&text) else { continue };
        let s = c.file.sim.simulate.clone().unwrap_or_default();
        let stop = s.stop.unwrap_or(1e-3);
        let ms = s.max_step.filter(|m| *m > 0.0).unwrap_or(stop / 1000.0);
        let Ok(a) = run_engine(&c, stop, ms, Method::Trap) else { println!("{f}\tA failed"); continue };
        let Some(ring) = bs_engine::analysis::trap_ringing_at(&a) else {
            println!("{f}\t(not flagged)");
            continue;
        };
        let Ok(b) = run_engine(&c, stop, ms / 4.0, Method::Trap) else { println!("{f}\tB failed"); continue };
        let mut worst = (0.0f64, String::new(), 0.0f64, String::new());
        let mut nd = (f64::NAN, f64::NAN, f64::NAN);
        let mut node_range = 0.0;
        let mut n = 0;
        for ser in b.series.iter() {
            let sb = Sig { t: b.t.clone(), v: ser.values.clone() };
            let Some(sa) = sig_of(&a, &ser.name) else { continue };
            let (mb, xb, nb) = mean_peak(&sb);
            let rg = (xb - nb).max(if ser.unit == "V" { 1e-6 } else { 1e-9 });
            let (m, x, nn) = mean_peak(&sa);
            n += 1;
            let dm = (m - mb).abs() / rg;
            let dp = (x - xb).abs().max((nn - nb).abs()) / rg;
            if dm > worst.0 {
                worst.0 = dm;
                worst.1 = ser.name.clone();
            }
            if dp > worst.2 {
                worst.2 = dp;
                worst.3 = ser.name.clone();
            }
            if ser.name == ring.name {
                nd = ((m - mb) / rg, (x - xb) / rg, (nn - nb) / rg);
                node_range = rg;
            }
        }
        println!("{f}\t{}\t{:.4e}\t{:.4e}\t{:.4e}\t{:.3e}\t{:.3e}\t{:.3e}\t{:.3e}\t{}\t{:.3e}\t{}\t{n}", ring.name, node_range, ring.pp, ring.pp / node_range.max(1e-12), nd.0, nd.1, nd.2, worst.0, worst.1, worst.2, worst.3);
    }
}
