//! Embeds every parts/templates/<name>.json and parts/templates/ext/<name>.json (except index.json) into the crate.
//! An extended template whose kind a top-level template already covers (relay, fuse, crystal = xtal) is skipped.
use std::{env, fs, path::Path, path::PathBuf};

fn list(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir)
        .map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.path()).collect())
        .unwrap_or_default();
    v.retain(|p| p.is_file() && p.extension().is_some_and(|x| x == "json") && p.file_name().unwrap() != "index.json");
    v.sort();
    v
}

fn kind_of(src: &str) -> Option<String> {
    let i = src.find("\"kind\"")?;
    let rest = &src[i + 6..];
    let a = rest.find('"')? + 1;
    let b = rest[a..].find('"')? + a;
    Some(rest[a..b].to_string())
}

fn main() {
    let dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../parts/templates");
    println!("cargo:rerun-if-changed={}", dir.display());
    println!("cargo:rerun-if-changed={}", dir.join("ext").display());
    let top = list(&dir);
    assert!(!top.is_empty(), "parts/templates must exist");
    let mut kinds = Vec::new();
    let mut src = String::from("&[\n");
    let mut push = |p: &Path, src: &mut String| {
        let p = p.canonicalize().unwrap();
        println!("cargo:rerun-if-changed={}", p.display());
        let name = p.file_stem().unwrap().to_string_lossy().into_owned();
        src.push_str(&format!("    ({:?}, include_str!({:?})),\n", name, p.display().to_string()));
    };
    for p in &top {
        if let Some(k) = kind_of(&fs::read_to_string(p).unwrap()) {
            kinds.push(k);
        }
        push(p, &mut src);
    }
    for p in list(&dir.join("ext")) {
        let k = kind_of(&fs::read_to_string(&p).unwrap());
        if k.as_ref().is_some_and(|k| kinds.contains(k)) {
            continue;
        }
        push(&p, &mut src);
    }
    src.push_str("]\n");
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("template_sources.rs"), src).unwrap();
}
