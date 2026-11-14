fn fnv(h: &mut u64, x: f64) {
    for b in x.to_bits().to_le_bytes() {
        *h ^= b as u64;
        *h = h.wrapping_mul(0x100000001b3);
    }
}
fn fnv_bytes(h: &mut u64, s: &[u8]) {
    for &b in s {
        *h ^= b as u64;
        *h = h.wrapping_mul(0x100000001b3);
    }
}
/// Transient (Simulate path): FNV-1a over the bits of t and every series.
pub fn tran_case(json: &str, stop: f64, max_step: f64) -> String {
    let c = match bs_engine::load(json) {
        Ok(c) => c,
        Err(d) => return format!("LOADERR {}", d.first().map(|d| d.code.to_string()).unwrap_or_default()),
    };
    match bs_engine::analysis::tran(&c, stop, max_step) {
        Ok(w) => {
            let mut h = 0xcbf29ce484222325u64;
            for &t in &w.t {
                fnv(&mut h, t);
            }
            for s in &w.series {
                fnv_bytes(&mut h, s.name.as_bytes());
                for &v in &s.values {
                    fnv(&mut h, v);
                }
            }
            format!("{:016x} pts={} series={} pl={}", h, w.t.len(), w.series.len(), bs_engine::par::parallel_loads())
        }
        Err(d) => {
            let mut h = 0xcbf29ce484222325u64;
            for x in &d {
                fnv_bytes(&mut h, x.message.as_bytes());
            }
            format!("ERR{:016x} {}", h, d.first().map(|d| d.code.to_string()).unwrap_or_default())
        }
    }
}
/// Live view path: advance in `chunks` pieces, hash the frame JSON after each (serde_json prints f64 round-trip exact).
pub fn live_case(json: &str, total: f64, chunks: usize) -> String {
    let c = match bs_engine::load(json) {
        Ok(c) => c,
        Err(_) => return "LOADERR".into(),
    };
    let mut l = match bs_engine::Live::new(&c) {
        Ok(l) => l,
        Err(_) => return "LIVEERR".into(),
    };
    l.set_clock(Box::new(|| 0.0));
    let mut h = 0xcbf29ce484222325u64;
    for _ in 0..chunks {
        let _ = l.advance(total / chunks as f64, 1e12);
        let s = serde_json::to_string(l.frame()).unwrap_or_default();
        fnv_bytes(&mut h, s.as_bytes());
    }
    format!("{:016x} t={}", h, l.frame().t)
}
