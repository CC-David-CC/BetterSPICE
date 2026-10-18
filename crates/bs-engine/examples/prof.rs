//! Dev helper: time engine phases on a circuit. usage: prof <file.bsc> <stop> <max_step>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let c = bs_engine::load(&std::fs::read_to_string(&a[1]).unwrap()).unwrap();
    let stop: f64 = a[2].parse().unwrap();
    let ms: f64 = a[3].parse().unwrap();
    let mut e = bs_engine::engine::Engine::new(&c).unwrap();
    e.op().unwrap();
    e.start_tran(ms);
    let t0 = std::time::Instant::now();
    let mut n = 0;
    while e.t < stop {
        e.step().unwrap();
        n += 1;
    }
    let us = t0.elapsed().as_secs_f64() * 1e6;
    let t1 = std::time::Instant::now();
    let (r, nnz) = e.bench_lu(1000);
    println!("lu factor+solve: {:.2} us (nnz {nnz}, reorders {r})", t1.elapsed().as_secs_f64() * 1e3);
    println!("unknowns {} steps {} rejected {} iters {} reorders {} -> {:.2} us/step", e.n_unknowns(), n, e.rejected, e.total_iters, e.lu_reorders(), us / n as f64);
}

#[allow(dead_code)]
fn unused() {}
