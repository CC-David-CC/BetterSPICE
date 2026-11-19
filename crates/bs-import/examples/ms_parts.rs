//! Developer tool: the parts a Multisim design or SPICE netlist maps to, before drawing.
//! `cargo run -p bs-import --example ms_parts -- file.ms14`
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let p = std::path::Path::new(&a[1]);
    let bytes = std::fs::read(p).expect("read");
    let files = bs_import::DirFiles { root: p.parent().unwrap().to_path_buf() };
    let name = p.file_name().unwrap().to_string_lossy().into_owned();
    match bs_import::read_circuit(&name, &bytes, &files) {
        Some(Ok(c)) => {
            for x in &c.parts {
                println!("{} {} {:?} pins {:?} nets {:?} conf {} | {} | hint {:?}", x.id, x.ty, x.variant, x.pins, x.nets, x.confidence, x.rule, x.hint);
            }
            for s in &c.skipped {
                println!("SKIP {} {}: {}", s.id, s.symbol, s.reason);
            }
        }
        Some(Err(d)) => println!("{:?}", d),
        None => println!("not a netlist or Multisim file"),
    }
}
