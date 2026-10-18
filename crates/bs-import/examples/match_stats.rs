use bs_import::*;
use std::collections::BTreeMap;
fn main() {
    let mut by_type: BTreeMap<String, usize> = BTreeMap::new();
    let mut unmatched: BTreeMap<String, usize> = BTreeMap::new();
    let verbose = std::env::var("V").is_ok();
    let (mut comps, mut um) = (0, 0);
    for a in std::env::args().skip(1) {
        let p = std::path::PathBuf::from(&a);
        let bytes = std::fs::read(&p).unwrap();
        let files = DirFiles { root: p.parent().unwrap().to_path_buf() };
        let Ok(ir) = read_ir(&p.file_name().unwrap().to_string_lossy(), &bytes, &files) else { continue };
        let nl = netlist::build(&ir);
        for m in matcher::match_all(&ir, &nl) {
            comps += 1;
            let s = &ir.syms[m.comp.syms[0]];
            match &m.outcome {
                matcher::Outcome::Devices(d) => for x in d {
                    *by_type.entry(format!("{}:{}", x.ty, x.variant.clone().unwrap_or_default())).or_default() += 1;
                    if verbose { println!("{} {} [{}] -> {} {:?} {:.2} {} | {:?}", m.comp.reference, s.lib_id, s.value, x.ty, x.variant, x.confidence, x.rule, x.names.iter().zip(x.map.iter()).map(|(n, v)| format!("{n}={}", v.iter().map(|&i| m.comp.pins[i].number.clone()).collect::<Vec<_>>().join("+"))).collect::<Vec<_>>()); }
                },
                matcher::Outcome::Unmatched(_, r) | matcher::Outcome::UnmatchedUnits(_, r) => { um += 1; *unmatched.entry(format!("{} | {}", s.lib_id, s.value)).or_default() += 1; let _ = r; if verbose { println!("UNMATCHED {} {} [{}] pins {:?}", m.comp.reference, s.lib_id, s.value, m.comp.pins.iter().map(|p| format!("{}:{}", p.number, p.name)).collect::<Vec<_>>()); } }
                matcher::Outcome::Skip(r) => *by_type.entry(format!("skip:{r}")).or_default() += 1,
            }
        }
    }
    println!("components {comps}, unmatched {um}");
    for (k, v) in by_type { println!("{v:6} {k}"); }
    println!("--- unmatched");
    let mut u: Vec<_> = unmatched.into_iter().collect();
    u.sort_by_key(|x| std::cmp::Reverse(x.1));
    for (k, v) in u.iter().take(80) { println!("{v:5} {k}"); }
}
