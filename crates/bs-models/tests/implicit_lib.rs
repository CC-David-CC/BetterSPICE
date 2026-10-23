//! LTspice loads lib/cmp/standard.* without an .include; subcircuits written for LTspice use those models freely.
use bs_models::deck::closure_full;
use bs_models::parse::{DefRef, Library};

#[test]
fn standard_models_complete_the_closure() {
    let root = std::env::temp_dir().join(format!("bs-implicit-{}", std::process::id()));
    let cmp = root.join("lib").join("cmp");
    std::fs::create_dir_all(&cmp).unwrap();
    std::fs::write(cmp.join("standard.bjt"), ".model 2N3904 NPN(IS=1e-14 BF=300)\n").unwrap();
    std::fs::write(cmp.join("standard.dio"), ".model 1N4148 D(IS=2.5n N=1.75)\n").unwrap();
    let f = root.join("amp.sub");
    std::fs::write(&f, ".subckt AMP in out\nQ1 out in 0 2N3904\nD1 in 0 1N4148\n.ends\n").unwrap();
    let mut lib = Library::with_search(vec![cmp.clone()]);
    let fid = lib.load_file(&f).unwrap();
    let def = DefRef::Subckt(lib.find_subckt("AMP", Some(fid)).unwrap());
    // plain closure: both models missing
    assert_eq!(bs_models::deck::closure(&lib, def).missing.len(), 2);
    let d = closure_full(&mut lib, def);
    assert!(d.missing.is_empty(), "{:?}", d.missing);
    assert_eq!(d.implicit.len(), 2, "{:?}", d.implicit);
    assert!(d.text().contains(".model 2N3904 NPN"), "{}", d.text());
    let _ = std::fs::remove_dir_all(&root);
}
