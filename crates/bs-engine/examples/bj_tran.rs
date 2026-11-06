//! Dev helper: transient of one .bsc at a chosen reltol/abstol.
//! usage: bj_tran <file.bsc> <reltol> <stop> <max_step> [abstol]
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let json = std::fs::read_to_string(&a[1]).unwrap();
    let c = bs_engine::load(&json).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let mut o = bs_engine::analysis::SimOptions::default();
    o.reltol = a[2].parse().unwrap();
    if let Some(x) = a.get(5) {
        o.abstol = x.parse().unwrap();
    }
    let t0 = std::time::Instant::now();
    match bs_engine::analysis::tran_with(&c, a[3].parse().unwrap(), a[4].parse().unwrap(), &o) {
        Ok(w) => println!("ok points={} {:.2}s", w.t.len(), t0.elapsed().as_secs_f64()),
        Err(d) => println!("FAIL {} {} ({:.2}s)", d[0].code, d[0].message, t0.elapsed().as_secs_f64()),
    }
}
