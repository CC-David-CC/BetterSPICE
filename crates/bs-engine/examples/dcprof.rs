//! Dev helper: DC sweep cost per point (Newton iterations, method, time).
//! usage: dcprof <file.bsc> <source> <start> <stop> <step> [--points]
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let c = bs_engine::load_path(std::path::Path::new(&a[1])).unwrap();
    let f = |i: usize| a[i].parse::<f64>().unwrap();
    let (start, stop, step) = (f(3), f(4), f(5));
    let si = c.part_index(&a[2]).expect("source");
    let mut e = bs_engine::engine::Engine::new(&c).unwrap();
    let n = ((stop - start) / step + 1e-9).floor() as usize + 1;
    let t0 = std::time::Instant::now();
    let mut worst = (0u64, 0.0f64, "");
    for k in 0..n {
        let v = start + step * k as f64;
        e.devs[si].set_dc(v);
        let i0 = e.total_iters;
        let tp = std::time::Instant::now();
        let r = if k == 0 { e.op() } else { e.op_from(true) };
        let it = e.total_iters - i0;
        let m = match &r {
            Ok(m) => *m,
            Err(_) => "FAIL",
        };
        if a.iter().any(|x| x == "--points") {
            println!("{v:.4} {m} iters {it} {:.2} ms", tp.elapsed().as_secs_f64() * 1e3);
        }
        if it > worst.0 {
            worst = (it, v, m);
        }
        if let Err(d) = r {
            println!("point {v}: {} {}", d.code, d.message);
            break;
        }
    }
    let el = t0.elapsed().as_secs_f64();
    let t1 = std::time::Instant::now();
    match bs_engine::analysis::dc_sweep(&c, &a[2], start, stop, step) {
        Ok(w) => println!("analysis::dc_sweep: {} points in {:.3} s, diags {:?}", w.t.len(), t1.elapsed().as_secs_f64(), w.diags.iter().map(|d| d.code.as_str()).collect::<Vec<_>>()),
        Err(d) => println!("analysis::dc_sweep failed in {:.3} s: {} {}", t1.elapsed().as_secs_f64(), d[0].code, d[0].message),
    }
    println!("plain loop: {n} points in {el:.3} s ({:.2} ms/point), {} Newton iterations, worst point {} ({} iters, {})", el * 1e3 / n as f64, e.total_iters, worst.1, worst.0, worst.2);
}
