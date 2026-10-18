//! Compare our KiCad netlist against kicad-cli for every root schematic under the given folders.
//! cargo run -p bs-import --example kicad_oracle -- <dir>...
use bs_import::*;
use std::path::{Path, PathBuf};

const CLI: &str = r"C:\Program Files\KiCad\10.0\bin\kicad-cli.exe";

fn roots(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            roots(&p, out);
        } else if p.extension().map(|x| x == "kicad_pro").unwrap_or(false) {
            let s = p.with_extension("kicad_sch");
            if s.exists() {
                out.push(s);
            }
        }
    }
}

fn main() {
    let scratch = PathBuf::from(std::env::var("BS_SCRATCH").unwrap_or_else(|_| std::env::temp_dir().join("bs_import_oracle").to_string_lossy().into()));
    let mut list = Vec::new();
    for a in std::env::args().skip(1) {
        let p = PathBuf::from(&a);
        if p.is_file() { list.push(p) } else { roots(&p, &mut list) }
    }
    let (mut tot, mut bad) = (0, 0);
    for (i, root) in list.iter().enumerate() {
        let dir = root.parent().unwrap();
        let _ = i;
        let h = root.to_string_lossy().bytes().fold(1469598103934665603u64, |a, b| (a ^ b as u64).wrapping_mul(1099511628211));
        let work = scratch.join(format!("h{h:016x}"));
        let _ = std::fs::create_dir_all(&work);
        // copy schematics + project (read-only use of the user's files)
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if let Some(x) = p.extension().and_then(|x| x.to_str()) {
                if x == "kicad_sch" || x == "kicad_pro" {
                    let _ = std::fs::copy(&p, work.join(p.file_name().unwrap()));
                }
            }
        }
        let wroot = work.join(root.file_name().unwrap());
        let xml = work.join("net.xml");
        if !xml.exists() {
            let st = std::process::Command::new(CLI).args(["sch", "export", "netlist", "--format", "kicadxml", "-o"]).arg(&xml).arg(&wroot).output();
            if st.is_err() { eprintln!("kicad-cli failed"); continue; }
        }
        let Ok(xt) = std::fs::read_to_string(&xml) else { println!("NOXML {}", root.display()); continue };
        let (theirs, _) = oracle::parse_kicad_xml(&xt);
        let text = std::fs::read_to_string(root).unwrap();
        let files = DirFiles { root: dir.to_path_buf() };
        let t0 = std::time::Instant::now();
        match kicad::read(&root.file_name().unwrap().to_string_lossy(), &text, &files) {
            Err(d) => println!("ERR {}: {:?}", root.display(), d.iter().map(|x| &x.message).collect::<Vec<_>>()),
            Ok(ir) => {
                let nl = netlist::build(&ir);
                let ours = oracle::ours(&ir, &nl);
                let c = oracle::compare(&theirs, &ours);
                tot += 1;
                if c.mismatched > 0 { bad += 1; }
                println!("{} {} pins={} mism={} nets k={} o={} onlyK={} onlyO={} sheets={} {:?}ms", if c.mismatched == 0 { "OK " } else { "BAD" }, root.display(), c.pins, c.mismatched, c.nets_theirs, c.nets_ours, c.only_theirs, c.only_ours, ir.sheets.len(), t0.elapsed().as_millis());
                for e in c.examples.iter().take(4) { println!("    {e}"); }
                for n in ir.notes.iter().take(3) { println!("    note: {}", n.message); }
            }
        }
    }
    println!("{tot} projects, {bad} with mismatches");
}
