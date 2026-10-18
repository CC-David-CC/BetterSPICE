//! Parser coverage over the catalog: every entry must be found at its file:line.
use bs_models::catalog::{default_search_dirs, Catalog};
use bs_models::parse::{DefRef, Library};
use std::collections::BTreeMap;

fn main() {
    let dir = Catalog::find_default().expect("catalog");
    let cat = Catalog::open(&dir).unwrap();
    let kinds: Vec<String> = std::env::args().skip(1).collect();
    let kinds = if kinds.is_empty() { cat.kinds() } else { kinds };
    for k in kinds {
        let es = cat.entries(&k).unwrap();
        let mut by_file: BTreeMap<String, Vec<_>> = BTreeMap::new();
        for e in es { by_file.entry(format!("{}|{}", e.source, e.file)).or_default().push(e); }
        let (mut found, mut by_name, mut miss, mut enc) = (0, 0, 0, 0);
        let mut shown = 0;
        let t0 = std::time::Instant::now();
        for (_, v) in &by_file {
            let p = cat.path_of(&v[0]).unwrap();
            let mut lib = Library::with_search(default_search_dirs());
            let Some(f) = lib.load_file(&p) else { miss += v.len(); continue };
            for e in v {
                if lib.files[f].encrypted.is_some() { enc += 1; continue; }
                match lib.at_line(f, e.line) {
                    Some(_) => found += 1,
                    None => {
                        let n = if e.is_subckt() { lib.find_subckt(&e.mpn, Some(f)).map(DefRef::Subckt) } else { lib.find_model(&e.mpn, Some(f)).map(DefRef::Model) };
                        if n.is_some() { by_name += 1 } else { miss += 1; if shown < 5 { shown += 1; eprintln!("  miss {} {} {}:{}", e.mpn, e.ty, p.display(), e.line); } }
                    }
                }
            }
        }
        println!("{k}: files {} found@line {found} by-name {by_name} encrypted {enc} missing {miss} ({:.1}s)", by_file.len(), t0.elapsed().as_secs_f64());
    }
}
