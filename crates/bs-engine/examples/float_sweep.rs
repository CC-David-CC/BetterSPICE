//! Lists the W_FLOATING_INPUT warnings of every example circuit (dev tool, not shipped).
use std::path::Path;

fn walk(d: &Path, out: &mut Vec<std::path::PathBuf>) {
    let Ok(rd) = std::fs::read_dir(d) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            walk(&p, out);
        } else if p.extension().is_some_and(|x| x == "bsc") {
            out.push(p);
        }
    }
}

fn main() {
    let root = std::env::args().nth(1).unwrap_or("examples".into());
    let mut files = Vec::new();
    walk(Path::new(&root), &mut files);
    files.sort();
    let (mut n, mut hit) = (0, 0);
    for f in &files {
        let d = match bs_engine::load_path(f) {
            Ok(c) => bs_engine::validate(&c),
            Err(d) => d,
        };
        n += 1;
        let w: Vec<_> = d.iter().filter(|d| d.code == "W_FLOATING_INPUT").collect();
        if !w.is_empty() {
            hit += 1;
            for x in w {
                println!("{}\t{}", f.display(), x.message);
            }
        }
    }
    eprintln!("{n} circuits, {hit} with W_FLOATING_INPUT");
}
