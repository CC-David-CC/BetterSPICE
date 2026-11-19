//! `bspice import <file> [--out x.bsc] [--report r.json] [--no-supplies] [--quiet]`
//! KiCad (.kicad_sch / .kicad_pro / project .zip), EasyEDA Pro (.epro, .epro2, .eprj), LTspice (.asc), Altium (.SchDoc / .PrjPcb), Multisim (.ms11 to .ms14)
//! and SPICE netlists (.cir, .net, .sp, ...) -> .bsc + import report.
//! Owned by AG8 (crates/bs-import); registered in main.rs with one line.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

pub fn run(pos: &[String], opts: &[(String, String)], flags: &[String]) -> ExitCode {
    let opt = |names: &[&str]| opts.iter().rev().find(|(k, _)| names.contains(&k.as_str())).map(|(_, v)| v.clone());
    let flag = |n: &str| flags.iter().any(|f| f == n) || opts.iter().any(|(k, _)| k == n);
    let Some(file) = pos.first() else {
        eprintln!("bspice import: missing file.\nUsage: bspice import <file.kicad_sch|.kicad_pro|.asc|.SchDoc|.PrjPcb|.zip|.epro|.epro2|.eprj|.ms11-.ms14|.cir|.net|.sp> [--out x.bsc] [--report r.json] [--no-supplies] [--flat] [--schematic <name>]");
        return ExitCode::from(2);
    };
    let path = PathBuf::from(file);
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("bspice import: cannot read {}: {e}. Check the path.", path.display());
            return ExitCode::from(1);
        }
    };
    let dir = path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
    let files = bs_import::DirFiles { root: dir };
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| file.clone());
    let o = bs_import::Options { add_supplies: !flag("no-supplies"), flat: flag("flat"), schematic: opt(&["schematic", "s"]) };
    let res = match bs_import::import(&name, &bytes, &files, &o) {
        Ok(r) => r,
        Err(diags) => {
            for d in &diags {
                println!("{}", serde_json::to_string(d).unwrap_or_default());
            }
            return ExitCode::from(1);
        }
    };
    let out = opt(&["out", "o"]).map(PathBuf::from).unwrap_or_else(|| {
        let stem = Path::new(&name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "import".into());
        PathBuf::from(format!("{stem}.bsc"))
    });
    let text = serde_json::to_string_pretty(&res.doc).unwrap_or_default();
    // atomic: re-importing over an existing .bsc must not leave a half-written circuit when the write fails
    if let Err(e) = bs_cli::fsx::write_text(&out, &text) {
        eprintln!("bspice import: {e}");
        return ExitCode::from(1);
    }
    if let Some(rp) = opt(&["report", "r"]) {
        if let Err(e) = bs_cli::fsx::write_text(std::path::Path::new(&rp), &serde_json::to_string_pretty(&res.report).unwrap_or_default()) {
            eprintln!("bspice import: {e}");
            return ExitCode::from(1);
        }
    }
    if !flag("quiet") && !flag("q") {
        print!("{}", bs_import::report::text(&res.report));
        println!("Wrote {}", out.display());
    }
    if res.diags.iter().any(|d| d.is_error()) {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}
