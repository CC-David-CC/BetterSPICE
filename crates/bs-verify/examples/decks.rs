//! `cargo run --release -p bs-verify --example decks -- <bsc|dir>... > decks.json`: the verify decks of each circuit
//! as JSON (a list of `DeckSet`, or `{"file", "error"}` where the circuit cannot be netlisted).
fn main() {
    let mut out = vec![];
    for a in std::env::args().skip(1) {
        let p = std::path::Path::new(&a);
        let files = if p.is_dir() { bs_verify::collect(p) } else { vec![p.to_path_buf()] };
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
