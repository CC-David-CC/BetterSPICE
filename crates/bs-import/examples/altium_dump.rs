//! Print the streams and records of an Altium file: `cargo run -p bs-import --example altium_dump -- x.SchDoc [RECORD...]`
//! With no RECORD filter every record is printed as `index kind key=value ...`.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(path) = args.first() else {
        eprintln!("usage: altium_dump <file.SchDoc|.PcbDoc> [record kinds...]");
        std::process::exit(2);
    };
    let bytes = std::fs::read(path).expect("read");
    if bs_import::cfb::is_cfb(&bytes) {
        let c = bs_import::cfb::Cfb::open(&bytes).expect("cfb");
        for e in &c.entries {
            eprintln!("stream {:>2} {:>9} {}", e.kind, e.size, e.path);
        }
        if args.get(1).map(|a| a == "--stream").unwrap_or(false) {
            let s = c.read(&args[2]).expect("no such stream").expect("stream");
            let n: usize = args.get(3).and_then(|x| x.parse().ok()).unwrap_or(256);
            for (k, ch) in s[..n.min(s.len())].chunks(32).enumerate() {
                let hex: Vec<String> = ch.iter().map(|b| format!("{b:02x}")).collect();
                let txt: String = ch.iter().map(|&b| if (32..127).contains(&b) { b as char } else { '.' }).collect();
                println!("{:06x} {} {}", k * 32, hex.join(" "), txt);
            }
            if let Some(pads) = args.get(4).filter(|a| *a == "pads") {
                let _ = pads;
                match bs_import::altium::pcbdoc_pad_nets(&bytes) {
                    Ok(v) => {
                        for (d, p, n) in v {
                            println!("{d}.{p} {n}");
                        }
                    }
                    Err(e) => eprintln!("pads: {e}"),
                }
            }
            return;
        }
    }
    let kinds: Vec<i64> = args[1..].iter().filter_map(|a| a.parse().ok()).collect();
    match bs_import::altium::schdoc_records(&bytes) {
        Ok(recs) => {
            for (i, r) in recs.iter().enumerate() {
                if !kinds.is_empty() && !kinds.contains(&r.kind) {
                    continue;
                }
                let kv: Vec<String> = r.props.iter().map(|(k, v)| format!("{k}={v}")).collect();
                println!("{} {} {}", i as i64 - 1, r.kind, kv.join(" | "));
            }
        }
        Err(e) => eprintln!("records: {e}"),
    }
}
