//! `bspice`: BetterSPICE command line. Run `bspice help` for usage.
use bs_cli::diag::{any_error, DiagJson};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
mod import_cmd; // AG8: bspice import (crates/bs-import)

const USAGE: &str = "bspice: BetterSPICE command line

USAGE
  bspice validate <file.bsc|dir>            Diags as JSON lines (exit 1 if any error)
  bspice op <file.bsc>                      DC operating point (JSON)
  bspice tran <file.bsc> [--stop 10m] [--max-step 1u] [--out csv|json|<path.csv|.json>]
  bspice ac <file.bsc> [--source V1] [--fstart 1] [--fstop 1meg] [--ppd 20] [--out ...]
  bspice dc <file.bsc> --source V1 --start 0 --stop 5 [--step 0.05] [--out ...]
  bspice render <file.bsc> --png <out.png> [--scale 20]
  bspice export-spice <file.bsc> [-o out.cir]   ngspice netlist of the circuit
  bspice ngspice <netlist.cir> [--analysis \".tran 1u 1m\"] [--out csv|json|<path>]
  bspice verify <dir|file.bsc> [--html verification/report.html] [--json out.json] [--failures] [--all] [--grid union|ngspice]
                                             engine vs ngspice (exit 1 on any FAIL); --all also runs
                                             circuits without a .verify.json (auto spec, e.g. examples/)
  bspice verify-vendor [--models <KiCad-Spice-Library dir>] [--html out.html]
                                             vendor models: converted + pin-mapped vs direct ngspice
  bspice verify-approx [--models <dir>] [--json out.json]
                                             approximate-class blocks vs vendor / transistor-level references
  bspice verify-status                       per-device verification status (exact / approximate ±x %) as JSON
  bspice report <file.bsc> [--html out.html] [--fft <probe label>] [--svg schematic.svg]
                                             circuit report (self-contained HTML, prints to PDF)
  bspice import <file.kicad_sch|.zip|.epro|.epro2|.eprj> [--out x.bsc] [--report r.json] [--no-supplies] [--flat] [--schematic <name>]
  bspice parts list [dir] | show <file.bspart|name> | validate <file.bspart|dir>... | new --template <kind> [-o file]
  bspice mcp                                 MCP server on stdio (for AI agents)
  bspice serve [--port 47800]                control-API relay for the browser UI (dev mode)
  bspice tline-calc <variant> [--diff] [key=value ...] | <file.bsc> --part T1
                                             transmission-line calculator: Z0, eps_eff, delay, R/L/C/G,
                                             Zdiff / Zodd / Zeven (e.g. tline-calc microstrip w=3m h=1.6m er=4.5)
  bspice help

Every command takes --threads auto|N: threads for independent runs (verify circuits, folders) and ngspice's
OpenMP device evaluation; auto (default, also BSPICE_THREADS=auto|N) = logical cores - 1.

Numbers accept SI suffixes: 10m, 1u, 4.7k, 1meg. Exit codes: 0 ok, 1 diagnostics with errors, 2 usage error.";

struct Args {
    pos: Vec<String>,
    opts: Vec<(String, String)>,
    #[allow(dead_code)]
    flags: Vec<String>,
    /// every option / switch name as typed (`--stp`, `-x`), for the unknown-option error
    typed: Vec<(String, String)>,
}

impl Args {
    fn parse(v: &[String]) -> Args {
        let mut a = Args { pos: vec![], opts: vec![], flags: vec![], typed: vec![] };
        let mut i = 0;
        while i < v.len() {
            let s = &v[i];
            if let Some(name) = s.strip_prefix("--").or_else(|| if s.len() == 2 && s.starts_with('-') { Some(&s[1..]) } else { None }) {
                let bare = name.split_once('=').map_or(name, |(k, _)| k);
                a.typed.push((bare.to_string(), s.split_once('=').map_or(s.as_str(), |(k, _)| k).to_string()));
                if let Some((k, val)) = name.split_once('=') {
                    a.opts.push((k.to_string(), val.to_string()));
                } else if i + 1 < v.len() && !(v[i + 1].starts_with("--")) && !is_flag(name) {
                    a.opts.push((name.to_string(), v[i + 1].clone()));
                    i += 1;
                } else {
                    a.flags.push(name.to_string());
                }
            } else {
                a.pos.push(s.clone());
            }
            i += 1;
        }
        a
    }
    fn opt(&self, names: &[&str]) -> Option<&str> {
        self.opts.iter().rev().find(|(k, _)| names.contains(&k.as_str())).map(|(_, v)| v.as_str())
    }
}

/// Options and switches each command reads (`None` = free-form: tline-calc takes geometry keys).
/// Anything else is a typo (`--stp 10m`) that would silently run with the default.
fn known_options(cmd: &str, a: &Args) -> Option<&'static [&'static str]> {
    Some(match cmd {
        "validate" | "verify-status" | "mcp" => &[],
        "op" => &["out", "o"],
        "tran" => &["stop", "tstop", "max-step", "maxstep", "step", "out", "o"],
        "ac" => &["source", "src", "fstart", "f-start", "fstop", "f-stop", "ppd", "pts-per-dec", "points", "out", "o"],
        "dc" => &["source", "src", "start", "stop", "step", "out", "o"],
        "render" => &["png", "o", "out", "scale"],
        "export-spice" => &["o", "out"],
        "ngspice" => &["analysis", "a", "out", "o"],
        "verify" => &["all", "grid", "failures", "html", "json"],
        "verify-vendor" => &["models", "html"],
        "verify-approx" => &["models", "json"],
        "report" => &["html", "o", "out", "svg", "fft"],
        "tline-calc" if a.pos.first().is_some_and(|f| f.ends_with(".bsc")) => &["part", "p"],
        "parts" => &["query", "q", "template", "t", "kind", "o", "out"],
        "import" => &["schematic", "s", "out", "o", "report", "r", "no-supplies", "flat", "quiet", "q"],
        "models" => &["kind", "k", "limit", "n", "jobs", "j", "force", "retry-broken", "mpn", "catalog", "timeout", "models-only", "progress", "out", "o", "show", "ids", "md", "retry-encrypted", "pspice-only", "pspice-jobs", "pspice-chunk", "pspice-quick", "pspice-upgrade"],
        "serve" => &["port", "p"],
        _ => return None,
    })
}

/// First option or switch `cmd` does not know, as typed (`--stp`).
fn unknown_option(cmd: &str, a: &Args) -> Option<String> {
    let known = known_options(cmd, a)?;
    let names = a.opts.iter().map(|(k, _)| k).chain(&a.flags);
    let bad = names.filter(|n| !matches!(n.as_str(), "help" | "h")).find(|n| !known.contains(&n.as_str()))?;
    Some(a.typed.iter().find(|(k, _)| k == bad).map_or_else(|| format!("--{bad}"), |(_, t)| t.clone()))
}

fn is_flag(name: &str) -> bool {
    // boolean switches: they never take the next word as their value (`bspice import --flat x.zip`)
    matches!(name, "quiet" | "q" | "pretty" | "help" | "h" | "warnings" | "failures" | "all" | "flat" | "no-supplies" | "force" | "retry-broken" | "models-only" | "retry-encrypted" | "pspice-only" | "pspice-quick" | "pspice-upgrade" | "diff" | "md")
}

fn usage_err(msg: &str) -> ExitCode {
    eprintln!("bspice: {msg}\nRun `bspice help` for usage.");
    ExitCode::from(2)
}

fn read(path: &str) -> Result<String, ExitCode> {
    bs_cli::fsx::read_text(Path::new(path)).map_err(|m| {
        print_diags(Some(path), &[DiagJson::error("E_FILE", m, "Check the path; run from the repository root or pass an absolute path.")]);
        ExitCode::from(1)
    })
}

fn print_diags(file: Option<&str>, d: &[DiagJson]) {
    for x in d {
        let mut v = x.to_value();
        if let (Some(f), Value::Object(m)) = (file, &mut v) {
            m.insert("file".into(), json!(f.replace('\\', "/")));
        }
        println!("{v}");
    }
}

/// Take the global `--threads auto|N` (also `--threads=N`) out of the arguments and apply it (bs_cli::threads).
/// Ok(false) when it was not given.
fn take_threads(argv: &mut Vec<String>) -> Result<bool, String> {
    let Some(i) = argv.iter().position(|a| a == "--threads" || a.starts_with("--threads=")) else { return Ok(false) };
    let val = match argv[i].split_once('=') {
        Some((_, v)) => {
            let v = v.to_string();
            argv.remove(i);
            v
        }
        None if i + 1 < argv.len() && !argv[i + 1].starts_with("--") => {
            let v = argv.remove(i + 1);
            argv.remove(i);
            v
        }
        None => return Err("--threads needs a value: auto or a whole number (for example --threads 4)".into()),
    };
    bs_cli::threads::apply(bs_engine::threads::parse(&val)?);
    Ok(true)
}

fn main() -> ExitCode {
    let mut argv: Vec<String> = std::env::args().skip(1).collect();
    match take_threads(&mut argv) {
        Ok(true) => {}
        Ok(false) => bs_cli::threads::apply(bs_engine::threads::setting()),
        Err(m) => return usage_err(&m),
    }
    // hidden: a worker process for parallel ngspice runs (bs_ngspice pool), started by this program itself
    if argv.first().map(String::as_str) == Some("ngspice-worker") {
        return ExitCode::from(bs_ngspice::worker_main().clamp(0, 255) as u8);
    }
    bs_cli::threads::enable_ngspice_workers(&["ngspice-worker"]);
    let Some(cmd) = argv.first().cloned() else {
        println!("{USAGE}");
        return ExitCode::from(2);
    };
    let args = Args::parse(&argv[1..]);
    if let Some(o) = unknown_option(&cmd, &args) {
        let known = known_options(&cmd, &args).unwrap_or(&[]);
        let list = if known.is_empty() { "it takes no options".to_string() } else { format!("known: {}", known.iter().map(|k| if k.len() == 1 { format!("-{k}") } else { format!("--{k}") }).collect::<Vec<_>>().join(", ")) };
        return usage_err(&format!("unknown option `{o}` for `{cmd}` ({list})"));
    }
    // a second file (`bspice op a.bsc b.bsc`) was silently ignored
    let max_pos = match cmd.as_str() {
        "op" | "tran" | "ac" | "dc" | "render" | "export-spice" | "ngspice" | "report" | "verify" => Some(1),
        "verify-status" | "verify-vendor" | "verify-approx" | "mcp" | "serve" | "help" | "version" | "--version" => Some(0),
        _ => None, // validate takes several targets; tline-calc takes key=value words; parts / import / models parse their own
    };
    if let Some(n) = max_pos {
        if args.pos.len() > n {
            return usage_err(&format!("`{cmd}` takes {} but got: {}", if n == 0 { "no file arguments".to_string() } else { "one file".to_string() }, args.pos.join(" ")));
        }
    }
    // `bspice tran --help` printed "tran needs a .bsc file" (exit 2); show the usage instead
    if args.flags.iter().any(|f| f == "help" || f == "h") && !matches!(cmd.as_str(), "parts" | "import" | "models") {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    match cmd.as_str() {
        "help" | "--help" | "-h" => {
            println!("{USAGE}");
            ExitCode::SUCCESS
        }
        "--version" | "version" => {
            println!("bspice {} (engine: {})", env!("CARGO_PKG_VERSION"), if bs_cli::sim::engine_available() { "linked" } else { "missing" });
            ExitCode::SUCCESS
        }
        "validate" => cmd_validate(&args),
        "op" | "tran" | "ac" | "dc" => cmd_sim(&cmd, &args),
        "render" => cmd_render(&args),
        "export-spice" => cmd_export_spice(&args),
        "ngspice" => cmd_ngspice(&args),
        "verify" => cmd_verify(&args),
        "verify-vendor" => cmd_verify_vendor(&args),
        "verify-approx" => cmd_verify_approx(&args),
        "verify-status" => {
            println!("{}", serde_json::to_string_pretty(&bs_cli::report::verification_status()).unwrap_or_default());
            ExitCode::SUCCESS
        }
        "report" => cmd_report(&args),
        "tline-calc" => cmd_tline_calc(&args),
        "parts" => bs_cli::parts_cmd::run(&args.pos, &args.opts),
        "import" => import_cmd::run(&args.pos, &args.opts, &args.flags),
        "models" => bs_cli::models_cmd::run(&args.pos, &args.opts, &args.flags),
        "mcp" => bs_cli::mcp::run_stdio(),
        "serve" => {
            // `--port abc` / `--port 99999` used to start silently on the default port (and take it from the app)
            let port = match args.opt(&["port", "p"]) {
                None => bs_cli::hub::DEFAULT_PORT,
                Some(s) => match s.parse::<u16>() {
                    Ok(p) if p > 0 => p,
                    _ => return usage_err(&format!("--port {s} is not a TCP port (1-65535)")),
                },
            };
            bs_cli::relay::serve(port)
        }
        other => usage_err(&format!("unknown command `{other}`")),
    }
}

/// `bspice tline-calc microstrip w=3m h=1.6m er=4.5 len=0.1` or `bspice tline-calc f.bsc --part T1`.
fn cmd_tline_calc(args: &Args) -> ExitCode {
    use bs_engine::devices::ext::tline_geom::calc;
    let Some(first) = args.pos.first() else {
        return usage_err("tline-calc needs a variant (ideal, microstrip, stripline, cpwg, wire, pair, coax, twisted) or a .bsc file");
    };
    let out = if first.ends_with(".bsc") {
        let c = match bs_engine::load_path(Path::new(first)) {
            Ok(c) => c,
            Err(d) => {
                for x in &d {
                    print_diags(Some(first), &[DiagJson::error(&x.code.to_string(), x.message.clone(), x.fix.clone())]);
                }
                return ExitCode::from(1);
            }
        };
        let id = args.opt(&["part", "p"]);
        let Some(p) = c.parts.iter().find(|p| matches!(p.kind.as_str(), "tline" | "tline_diff") && id.is_none_or(|i| p.id == i)) else {
            return usage_err("no tline / tline_diff part found (use --part <id>)");
        };
        calc(&p.kind, p.variant.as_deref(), &p.p)
    } else {
        let mut m = serde_json::Map::new();
        let kv = args.pos[1..].iter().filter_map(|s| s.split_once('=')).map(|(k, v)| (k.to_string(), v.to_string()));
        let opts = args.opts.iter().filter(|(k, _)| k != "diff").cloned();
        for (k, v) in kv.chain(opts) {
            match bs_engine::params::parse_value(&v) {
                Some(x) => m.insert(k, json!(x)),
                None => return usage_err(&format!("{k}={v} is not a number")),
            };
        }
        let kind = if args.flags.iter().any(|f| f == "diff") || args.opt(&["diff"]).is_some() { "tline_diff" } else { "tline" };
        calc(kind, Some(first), &m)
    };
    println!("{}", serde_json::to_string_pretty(&out).unwrap_or_default());
    if out.ok {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(1)
    }
}

fn collect_bsc(p: &Path, out: &mut Vec<PathBuf>) {
    if p.is_dir() {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(p).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        entries.sort();
        for e in entries {
            collect_bsc(&e, out);
        }
    } else if p.extension().map(|x| x == "bsc").unwrap_or(false) {
        out.push(p.to_path_buf());
    }
}

fn cmd_validate(args: &Args) -> ExitCode {
    if args.pos.is_empty() {
        return usage_err("validate needs a .bsc file or a folder");
    }
    let target = args.pos.join(" ");
    let mut files = vec![];
    // every file or folder named (`validate a.bsc b.bsc` used to check only a.bsc)
    for t in &args.pos {
        let p = Path::new(t);
        if !p.exists() {
            print_diags(Some(t), &[DiagJson::error("E_FILE", format!("{t} does not exist."), "Pass an existing .bsc file or folder (paths are relative to the current directory).")]);
            return ExitCode::from(1);
        }
        if p.is_file() {
            // a file named on the command line is always validated, whatever its extension
            files.push(p.to_path_buf());
        } else {
            collect_bsc(p, &mut files);
        }
    }
    if files.is_empty() {
        print_diags(Some(&target), &[DiagJson::warning("E_FILE", format!("No .bsc files found in {target}."), "Point validate at a folder containing .bsc circuits.")]);
        return ExitCode::SUCCESS;
    }
    let (mut n_err, mut n_warn, mut bad_files) = (0, 0, 0);
    // files validate in parallel (one per core); diagnostics print in file order
    let all = bs_verify::par::map(&files, |f| bs_cli::sim::validate_path(f));
    for (f, d) in files.iter().zip(all) {
        let fs = f.to_string_lossy().to_string();
        let errs = d.iter().filter(|x| x.is_error()).count();
        n_err += errs;
        n_warn += d.len() - errs;
        if errs > 0 {
            bad_files += 1;
        }
        print_diags(Some(&fs), &d);
    }
    eprintln!("validated {} file(s): {} with errors, {} error(s), {} warning(s)", files.len(), bad_files, n_err, n_warn);
    if n_err > 0 {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}

fn sim_params(cmd: &str, a: &Args) -> Value {
    let mut m = serde_json::Map::new();
    let pairs: &[(&str, &[&str])] = match cmd {
        "tran" => &[("stop", &["stop", "tstop"]), ("maxStep", &["max-step", "maxstep", "step"])],
        "ac" => &[("source", &["source", "src"]), ("fStart", &["fstart", "f-start"]), ("fStop", &["fstop", "f-stop"]), ("ptsPerDec", &["ppd", "pts-per-dec", "points"])],
        "dc" => &[("source", &["source", "src"]), ("start", &["start"]), ("stop", &["stop"]), ("step", &["step"])],
        _ => &[],
    };
    for (key, names) in pairs {
        if let Some(v) = a.opt(names) {
            m.insert(key.to_string(), json!(v));
        }
    }
    Value::Object(m)
}

fn cmd_sim(cmd: &str, args: &Args) -> ExitCode {
    let Some(file) = args.pos.first() else { return usage_err(&format!("{cmd} needs a .bsc file")) };
    let text = match read(file) {
        Ok(t) => t,
        Err(c) => return c,
    };
    let _ = &text;
    match bs_cli::sim::simulate_path(Path::new(file), cmd, &sim_params(cmd, args)) {
        Ok(v) => {
            for d in v.get("diags").and_then(|d| d.as_array()).into_iter().flatten() {
                eprintln!("{d}");
            }
            write_result(&v, args.opt(&["out", "o"]), file)
        }
        Err(d) => {
            print_diags(Some(file), &d);
            if any_error(&d) {
                ExitCode::from(1)
            } else {
                ExitCode::SUCCESS
            }
        }
    }
}

/// One CSV field (RFC 4180): quoted when it holds a comma, quote or line break (net names like
/// `V(N@13,36)` do), with inner quotes doubled.
fn csv_field(s: &str) -> std::borrow::Cow<'_, str> {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\"")).into()
    } else {
        s.into()
    }
}

/// Waves (`t` + `series`) or AcResult (`f` + `series` mag/phase) -> CSV.
fn to_csv(v: &Value) -> Option<String> {
    let series = v.get("series")?.as_array()?;
    let mut out = String::new();
    if let Some(f) = v.get("f").and_then(|x| x.as_array()) {
        out.push_str("frequency");
        for s in series {
            let n = s["name"].as_str().unwrap_or("?");
            out.push_str(&format!(",{},{}", csv_field(&format!("{n} dB")), csv_field(&format!("{n} deg"))));
        }
        out.push('\n');
        for (i, fi) in f.iter().enumerate() {
            out.push_str(&fi.to_string());
            for s in series {
                out.push_str(&format!(",{},{}", s["mag_db"][i], s["phase_deg"][i]));
            }
            out.push('\n');
        }
        return Some(out);
    }
    let t = v.get("t")?.as_array()?;
    let xname = v.get("x_name").and_then(|x| x.as_str()).filter(|s| !s.is_empty()).unwrap_or("time");
    out.push_str(&csv_field(xname));
    for s in series {
        out.push(',');
        out.push_str(&csv_field(s["name"].as_str().unwrap_or("?")));
    }
    out.push('\n');
    // columns looked up once and numbers written in place (a lookup and a String per cell made a 1.7 M-cell
    // transient take 0.45 s longer than its JSON)
    use std::fmt::Write as _;
    let cols: Vec<&[Value]> = series.iter().map(|s| s["values"].as_array().map(|a| a.as_slice()).unwrap_or(&[])).collect();
    out.reserve(t.len() * (cols.len() + 1) * 12);
    for (i, ti) in t.iter().enumerate() {
        let _ = write!(out, "{ti}");
        for c in &cols {
            match c.get(i) {
                Some(x) => {
                    let _ = write!(out, ",{x}");
                }
                None => out.push_str(",null"),
            }
        }
        out.push('\n');
    }
    Some(out)
}

fn write_result(v: &Value, out: Option<&str>, src: &str) -> ExitCode {
    let (fmt, path) = match out {
        None | Some("json") => ("json", None),
        Some("csv") => ("csv", None),
        Some(p) => (if p.to_ascii_lowercase().ends_with(".csv") { "csv" } else { "json" }, Some(p)),
    };
    let text = if fmt == "csv" {
        match to_csv(v) {
            Some(t) => t,
            None => {
                print_diags(Some(src), &[DiagJson::error("E_FORMAT", "This result has no waveform table, so it cannot be written as CSV.", "Use --out json for operating points.")]);
                return ExitCode::from(1);
            }
        }
    } else {
        serde_json::to_string_pretty(v).unwrap_or_default()
    };
    match path {
        None => {
            println!("{text}");
            ExitCode::SUCCESS
        }
        Some(p) => match std::fs::write(p, text) {
            Ok(()) => {
                eprintln!("wrote {p}");
                ExitCode::SUCCESS
            }
            Err(e) => {
                print_diags(Some(src), &[DiagJson::error("E_FILE", format!("Cannot write {p}: {e}."), "Check the folder exists and is writable.")]);
                ExitCode::from(1)
            }
        },
    }
}

fn cmd_render(args: &Args) -> ExitCode {
    let Some(file) = args.pos.first() else { return usage_err("render needs a .bsc file") };
    let Some(png) = args.opt(&["png", "o", "out"]) else { return usage_err("render needs --png <out.png>") };
    let text = match read(file) {
        Ok(t) => t,
        Err(c) => return c,
    };
    let doc: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(e) => {
            print_diags(Some(file), &[DiagJson::error("E_PARSE", format!("{file} is not valid JSON: {e}."), "Fix the JSON at that line and column.")]);
            return ExitCode::from(1);
        }
    };
    // a typo (`--scale 2O`) or 0 used to render silently at the default scale / an empty picture
    let scale = match args.opt(&["scale"]) {
        None => 20.0,
        Some(s) => match bs_engine::params::parse_value(s) {
            Some(v) if v > 0.0 && v.is_finite() => v,
            _ => return usage_err(&format!("--scale {s} is not a positive number (pixels per grid unit, e.g. --scale 20)")),
        },
    };
    let opt = bs_cli::render::RenderOptions { scale: scale as f32, ..Default::default() };
    match bs_cli::render::render_png(&doc, &opt).and_then(|b| std::fs::write(png, b).map_err(|e| format!("Cannot write {png}: {e}."))) {
        Ok(()) => {
            eprintln!("wrote {png}");
            ExitCode::SUCCESS
        }
        Err(m) => {
            print_diags(Some(file), &[DiagJson::error("E_RENDER", m, "Check the output path and the circuit's pins/wires.")]);
            ExitCode::from(1)
        }
    }
}

fn cmd_export_spice(args: &Args) -> ExitCode {
    let Some(file) = args.pos.first() else { return usage_err("export-spice needs a .bsc file") };
    let text = match read(file) {
        Ok(t) => t,
        Err(c) => return c,
    };
    let _ = &text;
    match bs_cli::sim::export_spice_path(Path::new(file)) {
        Ok(net) => match args.opt(&["o", "out"]) {
            Some(p) => match std::fs::write(p, net) {
                Ok(()) => {
                    eprintln!("wrote {p}");
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    print_diags(Some(file), &[DiagJson::error("E_FILE", format!("Cannot write {p}: {e}."), "Check the folder exists and is writable.")]);
                    ExitCode::from(1)
                }
            },
            None => {
                print!("{net}");
                ExitCode::SUCCESS
            }
        },
        Err(d) => {
            print_diags(Some(file), &d);
            ExitCode::from(1)
        }
    }
}

fn cmd_ngspice(args: &Args) -> ExitCode {
    let Some(file) = args.pos.first() else { return usage_err("ngspice needs a netlist file (.cir / .sp)") };
    let text = match read(file) {
        Ok(t) => t,
        Err(c) => return c,
    };
    let card = args.opt(&["analysis", "a"]);
    if let Some(c) = card {
        if let Some(own) = analysis_cards(&text).first() {
            eprintln!("bspice ngspice: the netlist already has `{own}`; --analysis `{c}` runs as well and the result shows the plot ngspice made last.");
        }
    }
    match bs_cli::ngspice::run_ngspice(&text, card) {
        Ok(w) => {
            for l in &w.warnings {
                eprintln!("ngspice warning: {l}");
            }
            // no analysis card: ngspice only "ran" its constants plot; that is not a result
            if w.analysis == "const" {
                print_diags(Some(file), &[DiagJson::error("E_NGSPICE", "The netlist has no analysis card (.op, .tran, .ac, .dc), so ngspice produced no results.", "Add an analysis line before .end, or pass --analysis \".tran 1u 1m\".")]);
                return ExitCode::from(1);
            }
            let v = serde_json::to_value(&w).unwrap_or(Value::Null);
            let csvable = json!({
                "t": w.x, "x_name": w.x_name,
                "series": w.series.iter().map(|s| json!({"name": s.name, "values": s.values})).collect::<Vec<_>>()
            });
            match args.opt(&["out", "o"]) {
                Some(o) if o == "csv" || o.to_ascii_lowercase().ends_with(".csv") => write_result(&csvable, Some(o), file),
                o => write_result(&v, o, file),
            }
        }
        Err(d) => {
            print_diags(Some(file), &d);
            ExitCode::from(1)
        }
    }
}

/// The analysis cards (`.tran ...`, `.op`, ...) in a netlist, as written.
fn analysis_cards(netlist: &str) -> Vec<String> {
    netlist
        .lines()
        .map(|l| l.trim())
        .filter(|l| {
            let w = l.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
            matches!(w.as_str(), ".op" | ".tran" | ".ac" | ".dc" | ".noise" | ".tf" | ".sens" | ".pz" | ".disto")
        })
        .map(|l| l.to_string())
        .collect()
}

fn cmd_verify(args: &Args) -> ExitCode {
    let Some(target) = args.pos.first() else { return usage_err("verify needs a folder of .bsc + .verify.json files, or one .bsc file") };
    let p = Path::new(target);
    if !p.exists() {
        print_diags(Some(target), &[DiagJson::error("E_FILE", format!("{target} does not exist."), "Pass verification/circuits or a .bsc file (paths are relative to the current directory).")]);
        return ExitCode::from(1);
    }
    let all = args.flags.iter().any(|f| f == "all");
    if let Some(g) = args.opt(&["grid"]) {
        if !matches!(g, "union" | "ngspice") {
            return usage_err(&format!("--grid {g} is not a grid; use --grid union or --grid ngspice"));
        }
        bs_verify::set_grid_ngspice(g == "ngspice");
    }
    let files = if all && p.is_dir() { bs_verify::collect_all(p) } else { bs_verify::collect(p) };
    if files.is_empty() {
        print_diags(Some(target), &[DiagJson::error("E_FILE", format!("No .bsc file with a .verify.json sidecar found in {target}."), "Add <name>.verify.json next to each circuit (see docs/VERIFICATION.md).")]);
        return ExitCode::from(1);
    }
    // circuits verify side by side on the Threads setting's cores (overlapping ngspice runs go to worker processes,
    // bs_ngspice pool); results keep the file order
    let grid = bs_verify::grid_ngspice();
    let threads = bs_engine::threads::for_jobs(files.len());
    let t_run = std::time::Instant::now();
    let results = bs_verify::par::map(&files, |f| {
        bs_verify::set_grid_ngspice(grid);
        eprintln!("verify {}", f.display());
        bs_verify::verify_file(f)
    });
    eprintln!("{} ({} circuits in {:.1} s)", bs_engine::threads::label(threads), files.len(), t_run.elapsed().as_secs_f64());
    print!("{}", bs_verify::text_table(&results, args.flags.iter().any(|f| f == "failures")));
    let sm = bs_verify::summarize(&results);
    println!(
        "
{} / {} circuits, {} / {} analyses, {} / {} signals pass",
        sm.circuits_pass, sm.circuits, sm.analyses_pass, sm.analyses, sm.signals_pass, sm.signals
    );
    if results.iter().flat_map(|r| r.analyses.iter()).flat_map(|a| a.signals.iter()).any(|s| s.reference == "converged") {
        println!("PASS* = within tolerance of ngspice run at reltol 1e-10; ngspice at the suite reltol had not converged that far itself.");
    }
    if results.iter().flat_map(|r| r.analyses.iter()).flat_map(|a| a.signals.iter()).any(|s| s.reference == "edge") {
        println!("PASS~ = pointwise error is interpolation at fast edges: window integrals between source corners and settled values agree (edge-aware check).");
    }
    if let Some(h) = args.opt(&["html"]) {
        // approximate-class measurements go with the curated suite report
        let approx = if all { vec![] } else { bs_verify::approx::run_all(bs_verify::vendor::default_library().as_deref()) };
        let page = bs_verify::html::verify_report_with(&results, &approx, "BetterSPICE verification against ngspice");
        if let Err(e) = std::fs::write(h, page) {
            print_diags(Some(h), &[DiagJson::error("E_FILE", format!("Cannot write {h}: {e}."), "Check the folder exists and is writable.")]);
            return ExitCode::from(1);
        }
        eprintln!("wrote {h}");
        // the per-device status that `bspice report` shows comes from the curated suite only
        if !all {
            let st = Path::new(h).with_file_name("status.json");
            // merged, not replaced: a run of one circuit or a sub-folder must not drop the other devices' status
            let old = std::fs::read_to_string(&st).ok();
            let fresh = bs_verify::report::status_json(&results, &approx);
            match std::fs::write(&st, bs_verify::report::merge_status_json(old.as_deref(), &fresh)) {
                Ok(()) => eprintln!("wrote {}", st.display()),
                Err(e) => {
                    print_diags(Some(&st.to_string_lossy()), &[DiagJson::error("E_FILE", format!("Cannot write {}: {e}.", st.display()), "The device status the inspector and reports show is now out of date; check the folder is writable and run again.")]);
                    return ExitCode::from(1);
                }
            }
        }
    }
    if let Some(j) = args.opt(&["json"]) {
        let v = json!({ "summary": sm, "threads": threads, "results": results });
        if let Err(e) = std::fs::write(j, serde_json::to_string_pretty(&v).unwrap_or_default()) {
            print_diags(Some(j), &[DiagJson::error("E_FILE", format!("Cannot write {j}: {e}."), "Check the folder exists and is writable.")]);
            return ExitCode::from(1);
        }
        eprintln!("wrote {j}");
    }
    if sm.circuits_pass == sm.circuits {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(1)
    }
}

/// `--models <dir>` must name an existing folder (a typo used to run every fixture into a "Cannot read" row).
fn models_dir_arg(args: &Args) -> Result<Option<PathBuf>, ExitCode> {
    match args.opt(&["models"]) {
        Some(m) if !Path::new(m).is_dir() => {
            print_diags(None, &[DiagJson::error("E_FILE", format!("--models {m} is not a folder."), "Pass the KiCad-Spice-Library folder, or drop --models to use sources/models/KiCad-Spice-Library.")]);
            Err(ExitCode::from(1))
        }
        Some(m) => Ok(Some(PathBuf::from(m))),
        None => Ok(None),
    }
}

fn cmd_verify_vendor(args: &Args) -> ExitCode {
    let dir = match models_dir_arg(args) {
        Ok(d) => d,
        Err(c) => return c,
    };
    let dir = dir.or_else(bs_verify::vendor::default_library);
    let Some(dir) = dir else {
        print_diags(None, &[DiagJson::error("E_FILE", "KiCad-Spice-Library not found (looked for sources/models/KiCad-Spice-Library here and in the parent repositories).", "Pass --models <path to KiCad-Spice-Library>.")]);
        return ExitCode::from(1);
    };
    let results = bs_verify::vendor::run_all(&dir);
    print!("{}", bs_verify::vendor::text_table(&results));
    let pass = results.iter().filter(|r| r.pass).count();
    println!("
{pass} / {} vendor models pass", results.len());
    if let Some(h) = args.opt(&["html"]) {
        if let Err(e) = std::fs::write(h, bs_verify::vendor::html(&results)) {
            print_diags(Some(h), &[DiagJson::error("E_FILE", format!("Cannot write {h}: {e}."), "Check the folder exists and is writable.")]);
            return ExitCode::from(1);
        }
        eprintln!("wrote {h}");
    }
    if pass == results.len() && !results.is_empty() {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(1)
    }
}

fn cmd_report(args: &Args) -> ExitCode {
    let Some(file) = args.pos.first() else { return usage_err("report needs a .bsc file") };
    let text = match read(file) {
        Ok(t) => t,
        Err(c) => return c,
    };
    let out = args.opt(&["html", "o", "out"]).map(|s| s.to_string()).unwrap_or_else(|| {
        let p = Path::new(file);
        p.with_extension("report.html").to_string_lossy().to_string()
    });
    let schematic_svg = match args.opt(&["svg"]) {
        Some(p) => match std::fs::read_to_string(p) {
            Ok(t) => Some(t),
            Err(e) => {
                print_diags(Some(p), &[DiagJson::error("E_FILE", format!("Cannot read the schematic SVG {p}: {e}."), "Pass an SVG exported by the editor, or drop --svg to use the built-in render.")]);
                return ExitCode::from(1);
            }
        },
        None => None,
    };
    let opts = bs_verify::report::ReportOptions { fft_probe: args.opt(&["fft"]).map(|s| s.to_string()), schematic_svg, ..Default::default() };
    match bs_cli::report::generate_path(&text, Path::new(file), &opts) {
        Ok(page) => match std::fs::write(&out, page) {
            Ok(()) => {
                eprintln!("wrote {out}");
                ExitCode::SUCCESS
            }
            Err(e) => {
                print_diags(Some(file), &[DiagJson::error("E_FILE", format!("Cannot write {out}: {e}."), "Check the folder exists and is writable.")]);
                ExitCode::from(1)
            }
        },
        Err(m) => {
            print_diags(Some(file), &[DiagJson::error("E_REPORT", m, "Fix the circuit diagnostics first (bspice validate).")]);
            ExitCode::from(1)
        }
    }
}

fn cmd_verify_approx(args: &Args) -> ExitCode {
    let lib = match models_dir_arg(args) {
        Ok(d) => d,
        Err(c) => return c,
    };
    let lib = lib.or_else(bs_verify::vendor::default_library);
    let results = bs_verify::approx::run_all(lib.as_deref());
    print!("{}", bs_verify::approx::text_table(&results));
    println!();
    for (d, w, ok, n) in bs_verify::approx::by_device(&results) {
        println!("{d}: approximate ±{} % ({ok} / {n} fixtures measured)", bs_verify::approx::pct(w));
    }
    if let Some(j) = args.opt(&["json"]) {
        if let Err(e) = std::fs::write(j, serde_json::to_string_pretty(&results).unwrap_or_default()) {
            print_diags(Some(j), &[DiagJson::error("E_FILE", format!("Cannot write {j}: {e}."), "Check the folder exists and is writable.")]);
            return ExitCode::from(1);
        }
        eprintln!("wrote {j}");
    }
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(v: &[&str]) -> Args {
        Args::parse(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn csv_header_quotes_names_with_commas() {
        let v = serde_json::json!({ "t": [0.0, 1e-3], "series": [
            { "name": "V(N@13,36)", "values": [1.0, 2.0] }, { "name": "V(OUT)", "values": [3.0, 4.0] }, { "name": "say \"hi\"", "values": [5.0, 6.0] } ] });
        let csv = to_csv(&v).unwrap();
        let mut lines = csv.lines();
        assert_eq!(lines.next(), Some("time,\"V(N@13,36)\",V(OUT),\"say \"\"hi\"\"\""));
        assert_eq!(lines.next(), Some("0.0,1.0,3.0,5.0"));
        let ac = serde_json::json!({ "f": [10.0], "series": [{ "name": "V(N@1,2)", "mag_db": [-3.0], "phase_deg": [45.0] }] });
        assert_eq!(to_csv(&ac).unwrap().lines().next(), Some("frequency,\"V(N@1,2) dB\",\"V(N@1,2) deg\""));
    }

    #[test]
    fn boolean_switches_do_not_swallow_the_file() {
        for sw in ["--flat", "--no-supplies", "--force", "--models-only", "--quiet"] {
            let a = args(&[sw, "board.zip", "--out", "x.bsc"]);
            assert_eq!(a.pos, vec!["board.zip".to_string()], "{sw} swallowed the file");
            assert!(a.flags.iter().any(|f| format!("--{f}") == sw), "{sw} should be a flag");
            assert_eq!(a.opt(&["out"]), Some("x.bsc"));
        }
    }

    #[test]
    fn unknown_options_are_reported() {
        let a = args(&["f.bsc", "--stp", "10m"]);
        assert_eq!(unknown_option("tran", &a).as_deref(), Some("--stp"));
        let a = args(&["f.bsc", "--stop", "10m", "--max-step=1u", "-o", "w.csv"]);
        assert_eq!(unknown_option("tran", &a), None);
        // a stray switch, a single-letter typo, an option on a command that takes none
        assert_eq!(unknown_option("op", &args(&["f.bsc", "--quiet"])).as_deref(), Some("--quiet"));
        assert_eq!(unknown_option("dc", &args(&["f.bsc", "-x", "1"])).as_deref(), Some("-x"));
        assert_eq!(unknown_option("validate", &args(&["dir", "--all"])).as_deref(), Some("--all"));
        assert_eq!(unknown_option("verify", &args(&["dir", "--all", "--failures"])), None);
        // tline-calc geometry keys are free-form; with a .bsc only --part
        assert_eq!(unknown_option("tline-calc", &args(&["microstrip", "--w", "3m"])), None);
        assert_eq!(unknown_option("tline-calc", &args(&["f.bsc", "--w", "3m"])).as_deref(), Some("--w"));
        assert_eq!(unknown_option("tran", &args(&["f.bsc", "--help"])), None);
    }

    #[test]
    fn options_take_their_value_including_negative_numbers() {
        let a = args(&["f.bsc", "--source", "V1", "--start", "-5", "-o", "out.csv"]);
        assert_eq!(a.pos, vec!["f.bsc".to_string()]);
        assert_eq!(a.opt(&["start"]), Some("-5"));
        assert_eq!(a.opt(&["o", "out"]), Some("out.csv"));
    }
}
