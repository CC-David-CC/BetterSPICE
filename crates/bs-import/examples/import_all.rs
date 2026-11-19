//! Import every schematic / project given (files or folders) and print one summary line each.
use bs_import::*;
use std::path::{Path, PathBuf};
fn collect(p: &Path, out: &mut Vec<PathBuf>) {
    if p.is_file() { out.push(p.to_path_buf()); return; }
    let Ok(rd) = std::fs::read_dir(p) else { return };
    for e in rd.flatten() {
        let q = e.path();
        if q.is_dir() { collect(&q, out); continue; }
        let n = q.to_string_lossy().to_ascii_lowercase();
        if n.ends_with(".kicad_pro") { let s = q.with_extension("kicad_sch"); if s.exists() { out.push(s); } }
        if n.ends_with(".epro") || n.ends_with(".epro2") || n.ends_with(".eprj") { out.push(q.clone()); }
        // Multisim designs and SPICE netlists
        let ext = n.rsplit('.').next().unwrap_or("");
        if (ext.starts_with("ms") && ext.len() > 2 && ext[2..].chars().all(|c| c.is_ascii_digit())) || bs_import::NETLIST_EXTS.contains(&ext) { out.push(q); }
    }
}
fn main() {
    let mut list = Vec::new();
    for a in std::env::args().skip(1) { collect(Path::new(&a), &mut list); }
    let outdir = std::env::var("BS_OUT").ok().map(PathBuf::from);
    let (mut comps, mut matched, mut errors) = (0u64, 0u64, 0usize);
    for f in &list {
        let bytes = std::fs::read(f).unwrap();
        let files = DirFiles { root: f.parent().unwrap().to_path_buf() };
        let name = f.file_name().unwrap().to_string_lossy().into_owned();
        let t0 = std::time::Instant::now();
        match import(&name, &bytes, &files, &Options::default()) {
            Err(d) => println!("FAIL {}: {}", f.display(), d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | ")),
            Ok(r) => {
                let e = r.diags.iter().filter(|d| d.is_error()).count();
                errors += e;
                comps += r.report["matchedCount"].as_u64().unwrap_or(0) + r.report["unmatchedCount"].as_u64().unwrap_or(0);
                matched += r.report["matchedCount"].as_u64().unwrap_or(0);
                println!("{} {} | {} | rejoined {} merged {} | {} ms", if e == 0 { "OK " } else { "ERR" }, f.display(), r.report["summary"].as_str().unwrap_or(""), r.report["nets"]["rejoined"], r.report["nets"]["merged"], t0.elapsed().as_millis());
                for d in r.diags.iter().filter(|d| d.is_error()).take(3) { println!("    {}", d.message); }
                if let Some(o) = &outdir {
                    let _ = std::fs::create_dir_all(o);
                    let stem = format!("{}__{}", f.parent().and_then(|p| p.file_name()).map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(), f.file_stem().unwrap().to_string_lossy());
                    let _ = std::fs::write(o.join(format!("{stem}.bsc")), serde_json::to_string_pretty(&r.doc).unwrap());
                    let _ = std::fs::write(o.join(format!("{stem}.report.json")), serde_json::to_string_pretty(&r.report).unwrap());
                }
            }
        }
    }
    println!("{} files, {} components, {:.1}% matched, {} errors", list.len(), comps, 100.0 * matched as f64 / comps.max(1) as f64, errors);
}
