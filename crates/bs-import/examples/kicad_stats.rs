use bs_import::*;
use std::collections::BTreeMap;
fn main() {
    let mut c: BTreeMap<String, usize> = BTreeMap::new();
    for a in std::env::args().skip(1) {
        let p = std::path::PathBuf::from(&a);
        let text = std::fs::read_to_string(&p).unwrap();
        let files = DirFiles { root: p.parent().unwrap().to_path_buf() };
        let Ok(ir) = kicad::read(&p.file_name().unwrap().to_string_lossy(), &text, &files) else { continue };
        for s in &ir.syms {
            if s.power.is_some() { continue; }
            let pre: String = s.reference.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
            let names: Vec<String> = s.pins.iter().take(4).map(|p| format!("{}:{}", p.number, p.name)).collect();
            *c.entry(format!("{pre:4} {} | {} | {}", s.lib_id, if pre == "U" || pre=="Q" { s.value.clone() } else { String::new() }, names.join(" "))).or_default() += 1;
        }
    }
    for (k, v) in c { println!("{v:5} {k}"); }
}
