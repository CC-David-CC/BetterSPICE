//! Debug helper: members of a net (by name) with part types. usage: netinfo <file.bsc> <net>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let c = bs_engine::load_path(std::path::Path::new(&a[1])).unwrap_or_else(|d| panic!("{d:#?}"));
    for n in &c.nets {
        if n.name == a[2] {
            for r in &n.pins {
                let p = &c.parts[r.part];
                println!("{} ({} {:?}) pin {} {:?}", p.id, p.kind, p.variant, bs_engine::params::pin_name_of(p, r.pin), p.p);
            }
        }
    }
}
