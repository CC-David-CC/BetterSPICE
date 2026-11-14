// usage: hnative <cases.tsv> [reps]   cases: kind \t path \t stop \t max_step   (kind = tran | live)
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let reps: usize = a.get(2).map(|s| s.parse().unwrap()).unwrap_or(1);
    let list = std::fs::read_to_string(&a[1]).unwrap();
    for line in list.lines().filter(|l| !l.trim().is_empty() && !l.starts_with('#')) {
        let f: Vec<&str> = line.split('\t').collect();
        let json = std::fs::read_to_string(f[1]).unwrap();
        let (stop, ms): (f64, f64) = (f[2].parse().unwrap(), f[3].parse().unwrap());
        let mut times = vec![];
        let mut out = String::new();
        for _ in 0..reps {
            let t0 = std::time::Instant::now();
            out = if f[0] == "live" { hcore::live_case(&json, stop, ms as usize) } else { hcore::tran_case(&json, stop, ms) };
            times.push(t0.elapsed().as_secs_f64() * 1e3);
        }
        times.sort_by(|a, b| a.partial_cmp(b).unwrap());
        println!("{}\t{}\t{}\t{:.1}ms\t{}", f[0], f[1], out, times[times.len() / 2], times.iter().map(|t| format!("{t:.1}")).collect::<Vec<_>>().join(","));
    }
}
