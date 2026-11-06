//! Dev helper (agent CH): is a W_TRAP_RINGING flag a real ring? Runs the example's own transient with the trapezoidal
//! rule and with Euler, at the example's max step and at max step / 4, and prints for the flagged node the longest run
//! of point-to-point reversals, its time span and its mean step, the peak-to-peak size of the run's alternation, and
//! the node's final-segment mean.  A numerical (trapezoidal) ring has a time span that shrinks with the step and
//! goes away with Euler; a real oscillation keeps its period in time.
//! usage: ch_ring <file.bsc> <node>
use bs_engine::analysis::{tran_with, Method, SimOptions};

fn runs(t: &[f64], v: &[f64]) -> (usize, f64, f64, f64) {
    let (lo, hi) = v.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &x| (a.min(x), b.max(x)));
    let floor = ((hi - lo) * 1e-3).max(1e-3);
    let (mut run, mut best, mut best_end) = (0usize, 0usize, 0usize);
    for k in 1..v.len() - 1 {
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
    if best == 0 {
        return (0, 0.0, 0.0, hi - lo);
    }
    let s = best_end + 1 - best;
    let span = t[best_end] - t[s];
    let pp = v[s..=best_end].iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &x| (a.min(x), b.max(x)));
    (best, span, pp.1 - pp.0, hi - lo)
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let c = bs_engine::load(&std::fs::read_to_string(&a[1]).unwrap()).unwrap_or_else(|_| panic!("load"));
    let s = c.file.sim.simulate.clone().expect("no simulate settings");
    let (stop, ms) = (s.stop.unwrap(), s.max_step.unwrap_or(0.0));
    for (label, method, div) in [("trap", Method::Trap, 1.0), ("trap/4", Method::Trap, 4.0), ("euler", Method::Euler, 1.0)] {
        let o = SimOptions { method, ..SimOptions::default() };
        let w = match tran_with(&c, stop, if ms > 0.0 { ms / div } else { 0.0 }, &o) {
            Ok(w) => w,
            Err(d) => {
                println!("{label}: FAIL {}", d[0].message);
                continue;
            }
        };
        let ser = w.get(&a[2]).unwrap_or_else(|| panic!("no signal {}", a[2]));
        let (n, span, pp, range) = runs(&w.t, &ser.values);
        let flagged = bs_engine::analysis::trap_ringing(&w).map(|(nm, n)| format!("{nm}:{n}")).unwrap_or_else(|| "none".into());
        println!(
            "{label:7} points {:6}  longest run {n:4}  span {:.3e} s ({:.2e} per point)  alternation p-p {:.3e} V of range {:.3e} V  flagged {flagged}",
            w.t.len(),
            span,
            if n > 0 { span / n as f64 } else { 0.0 },
            pp,
            range
        );
    }
}
