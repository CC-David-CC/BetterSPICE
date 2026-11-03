//! Debug helper: accepted steps of the bs-engine transient near a time window, with the device that
//! limited the step (LTE) and the rejection count. usage: steps <file.bsc> <stop> <max_step> <t0> <t1> [reltol] [abstol]
use bs_engine::engine::Engine;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let c = bs_engine::load_path(std::path::Path::new(&a[1])).unwrap_or_else(|d| panic!("{d:#?}"));
    let f = |i: usize, d: f64| a.get(i).map(|s| s.parse::<f64>().unwrap()).unwrap_or(d);
    let (stop, ms, t0, t1, rt) = (f(2, 0.0), f(3, 0.0), f(4, 0.0), f(5, 0.0), f(6, 1e-6));
    // optional 7th argument: abstol (A)
    let at = f(7, 1e-12);
    let mut e = Engine::new(&c).unwrap();
    e.opts.reltol = rt;
    e.opts.abstol = at;
    e.op().unwrap();
    e.start_tran(ms.min(stop / 10.0));
    e.max_step = ms;
    e.stop_bp = stop;
    let mut rej = 0;
    while e.t < stop {
        let r = e.step();
        let who = e.lte_dev.map(|i| e.parts[i].id.clone()).unwrap_or_default();
        if e.t >= t0 && e.t <= t1 || r.is_err() {
            if std::env::var("STEPS_V").is_ok() {
                let v: Vec<String> = e.net_names.iter().zip(e.x.iter()).map(|(n, x)| format!("{n}={x:.10e}")).collect();
                let i: Vec<String> = e.unk.iter().zip(e.x.iter()).filter(|(u, _)| u.is_current).map(|(u, x)| format!("I({})={x:.10e}", u.name)).collect();
                println!("  x: {} {}", v.join(" "), i.join(" "));
            }
            println!("t={:.9e} h_last={:.3e} next h={:.3e} rejected+={} lte={who} iters={} fail_devs={:?} {}", e.t, e.h_last, e.h, e.rejected - rej, e.iters, e.last_fail_devs.iter().map(|&i| e.parts[i].id.clone()).collect::<Vec<_>>(), r.as_ref().err().map(|d| d.message.clone()).unwrap_or_default());
        }
        rej = e.rejected;
        if r.is_err() {
            break;
        }
    }
}
