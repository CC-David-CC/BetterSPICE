//! `cargo run --release -p bs-verify --example decks -- [--all] <bsc|dir>... > decks.json`: the verify decks of each circuit
//! as JSON (a list of `DeckSet`, or `{"file", "error"}` where the circuit cannot be netlisted).
fn main() {
    let mut out = vec![];
    let args: Vec<String> = std::env::args().skip(1).collect();
    // --all: every .bsc of a folder, with the automatic spec where there is no sidecar (what `bspice verify --all` runs)
    let all = args.iter().any(|a| a == "--all");
    for a in args.iter().filter(|a| *a != "--all") {
        let p = std::path::Path::new(&a);
        let files = if p.is_dir() && all { bs_verify::collect_all(p) } else if p.is_dir() { bs_verify::collect(p) } else { vec![p.to_path_buf()] };
        for f in files {
            let file = f.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/");
            match bs_verify::decks::decks(&f) {
                Ok(d) => out.push(serde_json::to_value(d).unwrap()),
                Err(e) => out.push(serde_json::json!({"file": file, "error": e})),
            }
        }
    }
    println!("{}", serde_json::to_string(&out).unwrap());
}
