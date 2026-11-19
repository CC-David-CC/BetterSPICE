//! Unpack a Multisim .msNN file to its XML: `cargo run -p bs-import --example ms_dump -- in.ms14 out.xml`.
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let bytes = std::fs::read(&a[1]).expect("read");
    match bs_import::multisim::unpack(&bytes) {
        Ok(x) => {
            std::fs::write(&a[2], &x).expect("write");
            println!("{} bytes", x.len());
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
