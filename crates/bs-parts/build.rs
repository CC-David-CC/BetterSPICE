//! Embeds every parts/templates/<name>.json (except index.json) into the crate.
use std::{env, fs, path::PathBuf};

fn main() {
    let dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../parts/templates");
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut names: Vec<String> = fs::read_dir(&dir)
        .expect("parts/templates must exist")
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".json") && n != "index.json")
        .collect();
    names.sort();
    let mut src = String::from("&[\n");
    for n in &names {
        let p = dir.join(n).canonicalize().unwrap();
        println!("cargo:rerun-if-changed={}", p.display());
        src.push_str(&format!("    ({:?}, include_str!({:?})),\n", n.trim_end_matches(".json"), p.display().to_string()));
    }
    src.push_str("]\n");
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("template_sources.rs"), src).unwrap();
}
