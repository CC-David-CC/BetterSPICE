//! Approximate-class measurements (ARCHITECTURE.md: power blocks, op-amp macromodel, controller ICs,
//! mixed-signal blocks). Each fixture runs a small circuit with our behavioural block in bs-engine and
//! the same circuit with a reference in ngspice (a vendor SPICE model from KiCad-Spice-Library,
//! extracted through our vendor path, or a transistor-level circuit), measures the figures a designer
//! reads off the block (gain, bandwidth, slew rate, output voltage, ripple, delay, frequency) and
//! reports the error as "approximate ±x %".

use std::path::Path;

use bs_engine::analysis::{self, SimOptions};
use serde::Serialize;

use crate::measure::measure;

/// What to measure on a waveform (the same on both sides).
#[derive(Clone, Debug)]
pub enum Metric {
    /// Mean of a signal between two times.
    Mean { sig: &'static str, t0: f64, t1: f64 },
    /// Peak-to-peak between two times.
    Pp { sig: &'static str, t0: f64, t1: f64 },
    /// AC magnitude (dB) at a frequency.
    AcDb { sig: &'static str, f: f64 },
    /// Frequency where the AC magnitude falls 3 dB below its value at `f_ref`.
    F3db { sig: &'static str, f_ref: f64 },
    /// 10 % -> 90 % slope (V/s) of the first rising edge after `t0`.
    Slew { sig: &'static str, t0: f64 },
    /// Delay from `t0` to the first crossing of `level` by `sig` (falling if `falling`).
    Delay { sig: &'static str, t0: f64, level: f64, falling: bool },
    /// DC-sweep value at a swept value.
    DcAt { sig: &'static str, x: f64 },
    /// Oscillation frequency between two times.
    Freq { sig: &'static str, t0: f64, t1: f64 },
    /// Duty cycle (fraction high) between two times.
    Duty { sig: &'static str, t0: f64, t1: f64 },
    /// Frequency of the largest AC magnitude (parabolic interpolation in log f).
    AcPeakF { sig: &'static str },
    /// Value of a signal at a time (linear interpolation).
    At { sig: &'static str, t: f64 },
    /// Mean width of the high pulses (mid-level crossings) between two times.
    PulseWidth { sig: &'static str, t0: f64, t1: f64 },
    /// Half the peak-to-peak value (amplitude) between two times.
    Amp { sig: &'static str, t0: f64, t1: f64 },
}

impl Metric {
    pub fn label(&self) -> String {
        use bs_engine::diag::eng;
        match self {
            Metric::Mean { sig, t0, t1 } => format!("mean {sig} {}..{}", eng(*t0, "s"), eng(*t1, "s")),
            Metric::Pp { sig, t0, t1 } => format!("p-p {sig} {}..{}", eng(*t0, "s"), eng(*t1, "s")),
            Metric::AcDb { sig, f } => format!("|{sig}| at {}", eng(*f, "Hz")),
            Metric::F3db { sig, .. } => format!("-3 dB frequency of {sig}"),
            Metric::Slew { sig, .. } => format!("slew rate of {sig} (10-90 %)"),
            Metric::Delay { sig, level, falling, .. } => format!("delay to {sig} {} {level} V", if *falling { "falling through" } else { "rising through" }),
            Metric::DcAt { sig, x } => format!("{sig} at sweep value {x}"),
            Metric::Freq { sig, .. } => format!("frequency of {sig}"),
            Metric::Duty { sig, .. } => format!("duty cycle of {sig}"),
            Metric::AcPeakF { sig } => format!("frequency of the |{sig}| peak"),
            Metric::At { sig, t } => format!("{sig} at {}", eng(*t, "s")),
            Metric::PulseWidth { sig, .. } => format!("mean high-pulse width of {sig}"),
            Metric::Amp { sig, t0, t1 } => format!("amplitude of {sig} {}..{}", eng(*t0, "s"), eng(*t1, "s")),
        }
    }
    pub fn unit(&self) -> &'static str {
        let current = match self {
            Metric::Mean { sig, .. } | Metric::Pp { sig, .. } | Metric::DcAt { sig, .. } | Metric::At { sig, .. } => sig.starts_with("I("),
            _ => false,
        };
        if current {
            return "A";
        }
        match self {
            Metric::AcDb { .. } => "dB",
            Metric::F3db { .. } | Metric::Freq { .. } | Metric::AcPeakF { .. } => "Hz",
            Metric::Slew { .. } => "V/s",
            Metric::Delay { .. } | Metric::PulseWidth { .. } => "s",
            Metric::Duty { .. } => "",
            _ => "V",
        }
    }
}

/// Plain result arrays of one analysis (either simulator).
pub struct Data {
    pub x: Vec<f64>,
    /// (name, values) for real data, (name, re, im) folded into dB/deg for AC.
    pub sig: Vec<(String, Vec<f64>)>,
    pub ac_db: Vec<(String, Vec<f64>)>,
}

impl Data {
    fn get(&self, s: &str) -> Option<&Vec<f64>> {
        self.sig.iter().find(|(n, _)| n.eq_ignore_ascii_case(s)).map(|(_, v)| v)
    }
    fn get_db(&self, s: &str) -> Option<&Vec<f64>> {
        self.ac_db.iter().find(|(n, _)| n.eq_ignore_ascii_case(s)).map(|(_, v)| v)
    }
}

fn window(x: &[f64], y: &[f64], t0: f64, t1: f64) -> (Vec<f64>, Vec<f64>) {
    let mut a = vec![];
    let mut b = vec![];
    for (xi, yi) in x.iter().zip(y.iter()) {
        if *xi >= t0 && *xi <= t1 {
            a.push(*xi);
            b.push(*yi);
        }
    }
    (a, b)
}

fn crossing(x: &[f64], y: &[f64], t0: f64, level: f64, falling: bool) -> Option<f64> {
    for k in 1..x.len().min(y.len()) {
        if x[k] < t0 {
            continue;
        }
        let (a, b) = (y[k - 1], y[k]);
        let hit = if falling { a > level && b <= level } else { a < level && b >= level };
        if hit {
            return Some(x[k - 1] + (level - a) / (b - a) * (x[k] - x[k - 1]));
        }
    }
    None
}

pub fn eval(m: &Metric, d: &Data) -> Result<f64, String> {
    let need = |s: &str| d.get(s).ok_or_else(|| format!("no signal {s}"));
    match m {
        Metric::Mean { sig, t0, t1 } => {
            let (x, y) = window(&d.x, need(sig)?, *t0, *t1);
            Ok(measure(&x, &y).mean)
        }
        Metric::Pp { sig, t0, t1 } => {
            let (x, y) = window(&d.x, need(sig)?, *t0, *t1);
            Ok(measure(&x, &y).pp)
        }
        Metric::AcDb { sig, f } => {
            let db = d.get_db(sig).ok_or_else(|| format!("no AC signal {sig}"))?;
            let lx: Vec<f64> = d.x.iter().map(|v| v.log10()).collect();
            Ok(crate::compare::interp(&lx, db, f.log10()))
        }
        Metric::F3db { sig, f_ref } => {
            let db = d.get_db(sig).ok_or_else(|| format!("no AC signal {sig}"))?;
            let lx: Vec<f64> = d.x.iter().map(|v| v.log10()).collect();
            let r = crate::compare::interp(&lx, db, f_ref.log10()) - 3.0;
            for k in 1..db.len() {
                if d.x[k] > *f_ref && db[k - 1] >= r && db[k] < r {
                    let t = (r - db[k - 1]) / (db[k] - db[k - 1]);
                    return Ok(10f64.powf(lx[k - 1] + t * (lx[k] - lx[k - 1])));
                }
            }
            Err(format!("{sig} never falls 3 dB below its value at {f_ref} Hz"))
        }
        Metric::Slew { sig, t0 } => {
            let y = need(sig)?;
            let (x, w) = window(&d.x, y, *t0, f64::INFINITY);
            let mm = measure(&x, &w);
            let (l10, l90) = (mm.min + 0.1 * mm.pp, mm.min + 0.9 * mm.pp);
            let a = crossing(&x, &w, *t0, l10, false).ok_or("no 10 % crossing")?;
            let b = crossing(&x, &w, a, l90, false).ok_or("no 90 % crossing")?;
            Ok(0.8 * mm.pp / (b - a))
        }
        Metric::Delay { sig, t0, level, falling } => {
            let t = crossing(&d.x, need(sig)?, *t0, *level, *falling).ok_or_else(|| format!("{sig} never crosses {level} V after {t0} s"))?;
            Ok(t - t0)
        }
        Metric::DcAt { sig, x } => Ok(crate::compare::interp(&d.x, need(sig)?, *x)),
        Metric::Freq { sig, t0, t1 } => {
            let (x, y) = window(&d.x, need(sig)?, *t0, *t1);
            measure(&x, &y).freq.ok_or_else(|| format!("{sig} does not oscillate between {t0} and {t1} s"))
        }
        Metric::At { sig, t } => Ok(crate::compare::interp(&d.x, need(sig)?, *t)),
        Metric::Amp { sig, t0, t1 } => {
            let (x, y) = window(&d.x, need(sig)?, *t0, *t1);
            Ok(0.5 * measure(&x, &y).pp)
        }
        Metric::PulseWidth { sig, t0, t1 } => {
            let (x, y) = window(&d.x, need(sig)?, *t0, *t1);
            let m = measure(&x, &y);
            let mid = 0.5 * (m.max + m.min);
            let mut widths = vec![];
            let mut up: Option<f64> = None;
            for k in 1..x.len() {
                let (a, b) = (y[k - 1], y[k]);
                if a < mid && b >= mid {
                    up = Some(x[k - 1] + (mid - a) / (b - a) * (x[k] - x[k - 1]));
                } else if a >= mid && b < mid {
                    if let Some(u) = up.take() {
                        widths.push(x[k - 1] + (mid - a) / (b - a) * (x[k] - x[k - 1]) - u);
                    }
                }
            }
            if widths.is_empty() {
                return Err(format!("{sig} has no complete high pulse between {t0} and {t1} s"));
            }
            Ok(widths.iter().sum::<f64>() / widths.len() as f64)
        }
        Metric::AcPeakF { sig } => {
            let db = d.get_db(sig).ok_or_else(|| format!("no AC signal {sig}"))?;
            let k = (0..db.len()).max_by(|&i, &j| db[i].partial_cmp(&db[j]).unwrap_or(std::cmp::Ordering::Equal)).ok_or("empty AC data")?;
            if k == 0 || k + 1 >= db.len() {
                return Ok(d.x[k]);
            }
            let (x0, x1, x2) = (d.x[k - 1].log10(), d.x[k].log10(), d.x[k + 1].log10());
            let (y0, y1, y2) = (db[k - 1], db[k], db[k + 1]);
            let den = (x0 - x1) * (x0 - x2) * (x1 - x2);
            let a = (x2 * (y1 - y0) + x1 * (y0 - y2) + x0 * (y2 - y1)) / den;
            let b = (x2 * x2 * (y0 - y1) + x1 * x1 * (y2 - y0) + x0 * x0 * (y1 - y2)) / den;
            Ok(if a < 0.0 { 10f64.powf(-b / (2.0 * a)) } else { d.x[k] })
        }
        Metric::Duty { sig, t0, t1 } => {
            let (x, y) = window(&d.x, need(sig)?, *t0, *t1);
            measure(&x, &y).duty.ok_or_else(|| format!("{sig} has no measurable duty between {t0} and {t1} s"))
        }
    }
}

/// How the reference is provided.
pub enum Reference {
    /// Vendor model: (library-relative file, model name, instance line, extra netlist lines).
    Vendor { file: &'static str, model: &'static str, instance: &'static str },
    /// Exact-class circuit (exported by bs-engine and run in ngspice): parts list replacing the block.
    Circuit(&'static [(&'static str, &'static str, &'static [&'static str], &'static str)]),
    /// Closed-form reference values, one per metric, with the formula as text.
    Analytic(&'static [f64], &'static str),
}

pub struct Fixture {
    pub name: &'static str,
    /// Device type under test (status key).
    pub device: &'static str,
    /// Our circuit (compact parts list, "0" = ground); the block under test is `block`.
    pub parts: &'static [(&'static str, &'static str, &'static [&'static str], &'static str)],
    pub block: &'static str,
    /// Run this circuit file (repository-relative, e.g. an example) instead of `parts`.
    pub file: Option<&'static str>,
    pub reference: Reference,
    /// ".tran ..", ".ac dec ppd f0 f1" (source = `ac_source`) or ".dc SRC a b step".
    pub analysis: &'static str,
    pub ac_source: &'static str,
    pub metrics: Vec<Metric>,
    pub note: &'static str,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct MetricResult {
    pub label: String,
    pub unit: String,
    pub ours: f64,
    pub reference: f64,
    /// percent (dB metrics: difference in dB expressed as a percent of linear gain)
    pub err_pct: f64,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct ApproxResult {
    pub name: String,
    pub device: String,
    pub reference: String,
    pub note: String,
    pub metrics: Vec<MetricResult>,
    pub error: Option<String>,
    /// Worst metric error in percent.
    pub worst_pct: f64,
}

fn engine_data(c: &bs_engine::Circuit, analysis_card: &str, ac_source: &str) -> Result<Data, String> {
    let o = SimOptions::default();
    let toks: Vec<&str> = analysis_card.split_whitespace().collect();
    let num = |s: &str| crate::si(s);
    match toks.first().map(|s| s.to_ascii_lowercase()).as_deref() {
        Some(".tran") => {
            let (step, stop) = (num(toks[1]), num(toks[2]));
            let w = analysis::tran_with(c, stop, step, &o).map_err(|d| d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | "))?;
            Ok(Data { x: w.t.clone(), sig: w.series.iter().map(|s| (s.name.clone(), s.values.clone())).collect(), ac_db: vec![] })
        }
        Some(".ac") => {
            let (ppd, f0, f1) = (num(toks[2]) as u32, num(toks[3]), num(toks[4]));
            let r = analysis::ac_with(c, ac_source, f0, f1, ppd, &o).map_err(|d| d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | "))?;
            Ok(Data { x: r.f.clone(), sig: vec![], ac_db: r.series.iter().map(|s| (s.name.clone(), s.mag_db.clone())).collect() })
        }
        Some(".dc") => {
            let (src, a, b, st) = (toks[1], num(toks[2]), num(toks[3]), num(toks[4]));
            let w = analysis::dc_sweep_with(c, src, a, b, st, &o).map_err(|d| d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | "))?;
            Ok(Data { x: w.t.clone(), sig: w.series.iter().map(|s| (s.name.clone(), s.values.clone())).collect(), ac_db: vec![] })
        }
        _ => Err(format!("unsupported analysis card {analysis_card}")),
    }
}

fn ng_data(deck: &str) -> Result<Data, String> {
    let w = bs_ngspice::run_ngspice(deck, None).map_err(|e| format!("{} ({})", e.message, e.log.join(" | ")))?;
    let mut d = Data { x: w.x.clone(), sig: vec![], ac_db: vec![] };
    // sort sweeps
    let mut idx: Vec<usize> = (0..d.x.len()).collect();
    idx.sort_by(|&i, &j| d.x[i].partial_cmp(&d.x[j]).unwrap_or(std::cmp::Ordering::Equal));
    d.x = idx.iter().map(|&i| w.x[i]).collect();
    for s in &w.series {
        let re: Vec<f64> = idx.iter().map(|&i| s.values[i]).collect();
        if w.analysis == "ac" {
            let im = s.imag.clone().unwrap_or_else(|| vec![0.0; s.values.len()]);
            d.ac_db.push((s.name.clone(), idx.iter().map(|&i| 20.0 * (s.values[i].hypot(im[i])).max(1e-300).log10()).collect()));
        } else {
            d.sig.push((s.name.clone(), re));
        }
    }
    Ok(d)
}

fn bsc(parts: &[(&str, &str, &[&str], &str)]) -> String {
    let mut ps = vec![];
    let mut labels = vec![];
    let mut x = 0;
    let mut g = 0;
    for (id, ty, nets, p) in parts {
        let mut pins = vec![];
        for n in nets.iter() {
            x += 2;
            pins.push(format!("[{x},0]"));
            if *n == "0" {
                g += 1;
                ps.push(format!(r#"{{"id":"GND{g}","type":"gnd","pins":[[{x},0]]}}"#));
            } else {
                labels.push(format!(r#"{{"name":"{n}","at":[{x},0]}}"#));
            }
        }
        let (ty, variant) = match ty.split_once(':') {
            Some((t, v)) => (t, format!(r#","variant":"{v}""#)),
            None => (*ty, String::new()),
        };
        ps.push(format!(r#"{{"id":"{id}","type":"{ty}"{variant},"pins":[{}],"p":{p}}}"#, pins.join(",")));
    }
    format!(r#"{{"bsc":1,"name":"approximate check","parts":[{}],"wires":[],"labels":[{}]}}"#, ps.join(","), labels.join(","))
}

/// The fixture circuit for the vendor reference: everything but the block under test, whose place the vendor model's
/// instance takes. The block is taken out of the circuit before the export: the export writes a behavioural block as
/// real ngspice elements (B sources, R, C) under its comment line, so dropping only the comment left the block in the
/// reference deck beside the vendor model, and the "reference" was partly the block itself (reg:ldo vs LM7805: I(VIN)
/// 797 mA, the sum of both, instead of the LM7805's 508 mA) (HX4-19).
fn reference_base(c: &bs_engine::Circuit, f: &Fixture) -> String {
    let mut rest = c.clone();
    rest.parts.retain(|p| p.id != f.block);
    bs_engine::export::to_spice_ac(&rest, if f.analysis.starts_with(".ac") { Some(f.ac_source) } else { None })
}

pub fn run_fixture(lib: Option<&Path>, f: &Fixture) -> ApproxResult {
    let mut r = ApproxResult { name: f.name.into(), device: f.device.into(), note: f.note.into(), ..Default::default() };
    let loaded = match f.file {
        Some(rel) => match fixture_file(rel) {
            Ok(path) => bs_engine::load_path(&path),
            Err(e) => {
                r.error = Some(format!("fixture does not load: {e}"));
                return r;
            }
        },
        None => bs_engine::load(&bsc(f.parts)),
    };
    let c = match loaded {
        Ok(c) => c,
        Err(d) => {
            r.error = Some(format!("fixture does not load: {}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | ")));
            return r;
        }
    };
    let ours = engine_data(&c, f.analysis, f.ac_source);
    // reference
    let refd: Result<Option<Data>, String> = match &f.reference {
        Reference::Analytic(_, how) => {
            r.reference = format!("closed form: {how}");
            Ok(None)
        }
        Reference::Vendor { file, model, instance } => {
            r.reference = format!("vendor model {model} ({file}), run in ngspice");
            match lib {
                None => Err("KiCad-Spice-Library not found".into()),
                Some(lib) => {
                    let path = lib.join("Models").join(file);
                    match crate::vendor::read_model_file(&path).and_then(|t| crate::vendor::extract(&t, model, file)).and_then(|l| crate::vendor::check_supported(&l, file).map(|_| l)) {
                        Err(e) => Err(e),
                        Ok(lines) => {
                            let model_text = crate::vendor::convert(&lines).join("\n");
                            let base = reference_base(&c, f);
                            let deck = format!("{base}{instance}\n{model_text}\n{}\n.end\n", f.analysis);
                            ng_data(&deck).map(Some)
                        }
                    }
                }
            }
        }
        Reference::Circuit(parts) => {
            r.reference = "transistor-level circuit (exact-class parts), run in ngspice".into();
            match bs_engine::load(&bsc(parts)) {
                Err(d) => Err(format!("reference circuit does not load: {}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | "))),
                Ok(rc) => {
                    let mut deck = bs_engine::export::to_spice_ac(&rc, if f.analysis.starts_with(".ac") { Some(f.ac_source) } else { None });
                    deck.push_str(&format!("{}\n.end\n", f.analysis));
                    ng_data(&deck).map(Some)
                }
            }
        }
    };
    let ours = match ours {
        Ok(d) => d,
        Err(e) => {
            r.error = Some(format!("bs-engine: {e}"));
            return r;
        }
    };
    let refd = match refd {
        Ok(d) => d,
        Err(e) => {
            r.error = Some(format!("reference: {e}"));
            return r;
        }
    };
    for (k, m) in f.metrics.iter().enumerate() {
        let mut mr = MetricResult { label: m.label(), unit: m.unit().into(), ..Default::default() };
        let o = eval(m, &ours);
        let rv = match (&refd, &f.reference) {
            (Some(d), _) => eval(m, d),
            (None, Reference::Analytic(v, _)) => v.get(k).copied().ok_or_else(|| "no analytic value".to_string()),
            _ => Err("no reference".into()),
        };
        match (o, rv) {
            (Ok(a), Ok(b)) => {
                mr.ours = a;
                mr.reference = b;
                mr.err_pct = if m.unit() == "dB" { 100.0 * (10f64.powf((a - b).abs() / 20.0) - 1.0) } else { 100.0 * (a - b).abs() / b.abs().max(1e-30) };
            }
            (Err(e), _) => mr.error = Some(format!("ours: {e}")),
            (_, Err(e)) => mr.error = Some(format!("reference: {e}")),
        }
        r.worst_pct = r.worst_pct.max(if mr.error.is_some() { f64::NAN.max(0.0) } else { mr.err_pct });
        r.metrics.push(mr);
    }
    r
}

pub fn fixtures() -> Vec<Fixture> {
    use Metric::*;
    vec![
        Fixture {
            name: "op-amp macromodel vs LM358/NS: non-inverting gain 11",
            device: "opamp",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":15}"#),
                ("VEE", "vdc", &["0", "VEE"], r#"{"v":15}"#),
                ("V1", "vsin", &["IN", "0"], r#"{"amp":0.1,"freq":1000}"#),
                ("U1", "opamp:5pin", &["IN", "INN", "OUT", "VCC", "VEE"], r#"{"gain":96368.1,"gbw":783986,"pm":51.8539,"slew":495095,"vos":0.002,"rail":0.363414,"rout":358.925,"iq":4.8541e-6}"#),
                ("R1", "res", &["INN", "0"], r#"{"r":10000}"#),
                ("R2", "res", &["INN", "OUT"], r#"{"r":100000}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Vendor { file: "Operational Amplifier/Lm358.mod", model: "LM358/NS", instance: "XU1 IN INN VCC VEE OUT LM358/NS" },
            analysis: ".ac dec 20 10 1e7",
            ac_source: "V1",
            metrics: vec![AcDb { sig: "V(OUT)", f: 100.0 }, F3db { sig: "V(OUT)", f_ref: 100.0 }],
            note: "The live view's stand-in for this model: the catalog's fit of the same National LM358 macromodel (LM358_NS, microcap nation.lib, the same text): gbw the -20 dB/decade product a decade below the crossing (784 kHz), pm the second pole that puts the crossing where the macromodel has it (638 kHz). With the datasheet numbers (GBW 1 MHz, one pole) the -3 dB point was 90.2 kHz (+21.7 %), with the crossing as gbw and one pole 57.6 kHz (-22.2 %).",
        },
        Fixture {
            name: "op-amp macromodel vs LM358/NS: follower slew, 10 V step",
            device: "opamp",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":15}"#),
                ("VEE", "vdc", &["0", "VEE"], r#"{"v":15}"#),
                ("V1", "vpulse", &["IN", "0"], r#"{"v1":-5,"v2":5,"delay":5e-6,"rise":1e-8,"fall":1e-8,"width":5e-5,"period":1e-4}"#),
                ("U1", "opamp:5pin", &["IN", "OUT", "OUT", "VCC", "VEE"], r#"{"gain":96368.1,"gbw":783986,"pm":51.8539,"slew":495095,"vos":0.002,"rail":0.363414,"rout":358.925,"iq":4.8541e-6}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Vendor { file: "Operational Amplifier/Lm358.mod", model: "LM358/NS", instance: "XU1 IN OUT VCC VEE OUT LM358/NS" },
            analysis: ".tran 10n 60u",
            ac_source: "",
            metrics: vec![Slew { sig: "V(OUT)", t0: 5e-6 }, Mean { sig: "V(OUT)", t0: 4e-5, t1: 5.4e-5 }],
            note: "Large-signal slew limit and settled output of a unity-gain follower.",
        },
        Fixture {
            name: "op-amp macromodel vs TL072: inverting gain 10 and slew",
            device: "opamp",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":15}"#),
                ("VEE", "vdc", &["0", "VEE"], r#"{"v":15}"#),
                ("V1", "vpulse", &["IN", "0"], r#"{"v1":0.5,"v2":-0.5,"delay":2e-6,"rise":1e-8,"fall":1e-8,"width":1e-5,"period":2e-5}"#),
                ("R1", "res", &["IN", "INN"], r#"{"r":10000}"#),
                ("R2", "res", &["INN", "OUT"], r#"{"r":100000}"#),
                ("U1", "opamp:5pin", &["0", "INN", "OUT", "VCC", "VEE"], r#"{"gain":222712,"gbw":3447020,"pm":61.9156,"slew":14608000,"vos":1.09716e-5,"rail":1.45427,"rout":154.951,"iq":0.00486135}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":2000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Vendor { file: "Operational Amplifier/Tl072.mod", model: "TL072", instance: "XU1 0 INN VCC VEE OUT TL072" },
            analysis: ".tran 2n 20u",
            ac_source: "",
            metrics: vec![Mean { sig: "V(OUT)", t0: 8e-6, t1: 1.1e-5 }, Slew { sig: "V(OUT)", t0: 2e-6 }],
            note: "The live view's stand-in: the catalog's fit of the same TI TL072 macromodel (TL072_TI, microcap ti.lib, the same text), with its second pole. With the datasheet numbers (GBW 3 MHz, 13 V/us) the slope was 5.53 V/us (-15 %).",
        },
        Fixture {
            name: "comparator vs LM393: trip delay into 5 k pull-up",
            device: "comparator",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":5}"#),
                ("VIN", "vpulse", &["INP", "0"], r#"{"v1":2.4,"v2":2.6,"delay":1e-5,"rise":1e-9,"fall":1e-9,"width":2e-5,"period":4e-5}"#),
                ("VREF", "vdc", &["INN", "0"], r#"{"v":2.5}"#),
                ("U1", "comparator", &["INP", "INN", "OUT", "VCC", "0"], r#"{"tpd":1e-7,"tpd_f":3e-8,"opendrain":1,"tpd_od":[[0.005,7.75e-7],[0.02,5.05e-7],[0.1,3.35e-7]]}"#),
                ("RP", "res", &["OUT", "VCC"], r#"{"r":5000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Vendor { file: "uncategorized/Bordodynovs Electronics Lib/sub/Occomp.lib", model: "LM393", instance: "XU1 INP INN VCC 0 OUT LM393" },
            analysis: ".tran 10n 60u",
            ac_source: "",
            metrics: vec![Delay { sig: "V(OUT)", t0: 3e-5, level: 2.5, falling: true }, Mean { sig: "V(OUT)", t0: 1.5e-5, t1: 2.9e-5 }],
            note: "Output low after the input falls below the reference at 30 us (100 mV overdrive). The block takes the LM393 datasheet's negative-transition response times (TI SLCS005AH figure 7-3, 5.1 kOhm to 5 V: 0.79 / 0.52 / 0.35 us at 5 / 20 / 100 mV overdrive to the 2.5 V level) as tpd_od, less half its 30 ns fall; the vendor model is faster than the datasheet here (240 ns).",
        },
        Fixture {
            name: "LDO block vs LM7805: output at 0.5 A and dropout region",
            device: "reg:ldo",
            parts: &[
                ("VIN", "vdc", &["IN", "0"], r#"{"v":12}"#),
                ("U1", "reg:ldo", &["IN", "OUT", "0"], r#"{"kind":"ldo","vset":5,"vdo":2,"rout":0.01,"iq":0.005,"ilim":2.2}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":10}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Vendor { file: "uncategorized/Bordodynovs Electronics Lib/sub/LM78xx.txt", model: "LM7805", instance: "XU1 IN 0 OUT LM7805" },
            analysis: ".dc VIN 0 15 0.05",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(OUT)", x: 12.0 }, DcAt { sig: "V(OUT)", x: 6.5 }, DcAt { sig: "I(VIN)", x: 12.0 }],
            note: "7805 datasheet: dropout 2 V, quiescent 5 mA.",
        },
        Fixture {
            name: "adjustable LDO (ldo adj3) vs LM317 transistor-level model: 240 / 720 Ohm, 100 mA",
            device: "ldo:adj3",
            parts: &[
                ("VIN", "vdc", &["IN", "0"], r#"{"v":12}"#),
                ("U1", "ldo:adj3", &["ADJ", "OUT", "IN"], r#"{"vref":1.25,"iadj":5e-5,"vdo":2.0,"ilim":1.5,"iq":0.005}"#),
                ("R1", "res", &["OUT", "ADJ"], r#"{"r":240}"#),
                ("R2", "res", &["ADJ", "0"], r#"{"r":720}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":50}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Vendor { file: "uncategorized/Bordodynovs Electronics Lib/sub/regulators.lib", model: "LM317", instance: "XU1 IN ADJ OUT LM317" },
            analysis: ".dc VIN 0 15 0.05",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(OUT)", x: 12.0 }, DcAt { sig: "V(OUT)", x: 6.5 }, DcAt { sig: "I(VIN)", x: 12.0 }],
            note: "LM317 datasheet numbers: Vref 1.25 V, Iadj 50 uA, dropout about 2 V.",
        },
        Fixture {
            name: "series reference / shunt vref vs TL431: 2:1 divider, 1 k from 12 V",
            device: "vref",
            parts: &[
                ("VIN", "vdc", &["IN", "0"], r#"{"v":12}"#),
                ("R1", "res", &["IN", "K"], r#"{"r":1000}"#),
                ("U1", "vref:shunt", &["K", "0", "R"], r#"{"v":2.495}"#),
                ("R2", "res", &["K", "R"], r#"{"r":10000}"#),
                ("R3", "res", &["R", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            // Sborka.lib's TL431AS has an LTspice ideal diode (.model Dc d Ron=10 Vfwd=0.65), which ngspice does not run: the
            // fixture failed wherever the library is present (T1). REG.LIB's TL431 (K A FDBK, Vref 2.495 V) is a plain macromodel
            reference: Reference::Vendor { file: "uncategorized/spice_complete/REG.LIB", model: "TL431", instance: "XU1 K 0 R TL431" },
            analysis: ".dc VIN 0 15 0.05",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(K)", x: 12.0 }, DcAt { sig: "V(K)", x: 8.0 }],
            note: "Shunt regulator holding the divider tap at Vref = 2.495 V (cathode about 4.99 V).",
        },
        Fixture {
            name: "series reference vref: 2.5 V, rout 0.1 Ohm, 1 k and 100 Ohm loads",
            device: "vref",
            parts: &[
                ("VIN", "vdc", &["IN", "0"], r#"{"v":5}"#),
                ("U1", "vref", &["OUT", "0"], r#"{"v":2.5,"rout":0.1}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":1000}"#),
                ("U2", "vref", &["OUT2", "0"], r#"{"v":2.5,"rout":0.1}"#),
                ("RL2", "res", &["OUT2", "0"], r#"{"r":100}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[2.5 * 1000.0 / 1000.1, 2.5 * 100.0 / 100.1], "Vout = v * RL / (RL + rout)"),
            analysis: ".dc VIN 4 6 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(OUT)", x: 5.0 }, DcAt { sig: "V(OUT2)", x: 5.0 }],
            note: "Thevenin output of the series reference.",
        },
        Fixture {
            name: "buck power block vs switching buck (12 V to 5 V, 1 A)",
            device: "reg:buck",
            parts: &[
                ("V1", "vdc", &["IN", "0"], r#"{"v":12}"#),
                ("U1", "reg:buck", &["IN", "VOUT", "0"], r#"{"kind":"buck","vset":5,"fsw":100000,"ripple":0.01,"tau":2e-4,"eff":0.9}"#),
                ("C1", "cap", &["VOUT", "0"], r#"{"c":1e-4}"#),
                ("RL", "res", &["VOUT", "0"], r#"{"r":5}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Circuit(&[
                ("V1", "vdc", &["IN", "0"], r#"{"v":12}"#),
                ("VG", "vpulse", &["G", "SW"], r#"{"v1":0,"v2":10,"delay":0,"rise":2e-8,"fall":2e-8,"width":4.36e-6,"period":1e-5}"#),
                ("M1", "nmos", &["IN", "G", "SW"], r#"{"vto":1.5,"kp":11.4,"lambda":0.01}"#),
                ("D1", "diode", &["0", "SW"], r#"{"is":3e-5,"n":1.1,"rs":0.03}"#),
                ("L1", "ind", &["SW", "VOUT"], r#"{"l":4.7e-5,"dcr":0.03}"#),
                ("C1", "cap", &["VOUT", "0"], r#"{"c":1e-4}"#),
                ("RL", "res", &["VOUT", "0"], r#"{"r":5}"#),
            ]),
            analysis: ".tran 50n 4m",
            ac_source: "",
            metrics: vec![Mean { sig: "V(VOUT)", t0: 3e-3, t1: 4e-3 }, Pp { sig: "V(VOUT)", t0: 3.5e-3, t1: 4e-3 }, Mean { sig: "I(V1)", t0: 3e-3, t1: 4e-3 }],
            note: "Averaged block (vset, efficiency, triangle ripple) against a real switching stage with the same L, C and load; the reference duty is set open-loop for 5 V. The block's ripple is the set value (averaged by design), not one worked out from L, C and the load, so it differs from the real stage's by a wide margin.",
        },
        Fixture {
            name: "buck IC (buckic async, 150 kHz) vs switching buck: 12 V to 5 V, 1 A",
            device: "buckic:async",
            parts: &[
                ("V1", "vdc", &["IN", "0"], r#"{"v":12}"#),
                ("U1", "buckic:async", &["IN", "SW", "0", "FB", "IN", "BST"], r#"{"fsw":150000,"vref":0.8,"ss_time":5e-4,"ron_hs":0.08}"#),
                ("D1", "diode", &["0", "SW"], r#"{"is":3e-5,"n":1.1,"rs":0.03}"#),
                ("L1", "ind", &["SW", "VOUT"], r#"{"l":4.7e-5,"dcr":0.03}"#),
                ("C1", "cap", &["VOUT", "0"], r#"{"c":1e-4}"#),
                ("RL", "res", &["VOUT", "0"], r#"{"r":5}"#),
                ("R1", "res", &["VOUT", "FB"], r#"{"r":52500}"#),
                ("R2", "res", &["FB", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Circuit(&[
                ("V1", "vdc", &["IN", "0"], r#"{"v":12}"#),
                ("VG", "vpulse", &["G", "SW"], r#"{"v1":0,"v2":10,"delay":0,"rise":2e-8,"fall":2e-8,"width":2.9e-6,"period":6.6667e-6}"#),
                ("M1", "nmos", &["IN", "G", "SW"], r#"{"vto":1.5,"kp":11.4,"lambda":0.01}"#),
                ("D1", "diode", &["0", "SW"], r#"{"is":3e-5,"n":1.1,"rs":0.03}"#),
                ("L1", "ind", &["SW", "VOUT"], r#"{"l":4.7e-5,"dcr":0.03}"#),
                ("C1", "cap", &["VOUT", "0"], r#"{"c":1e-4}"#),
                ("RL", "res", &["VOUT", "0"], r#"{"r":5}"#),
            ]),
            analysis: ".tran 50n 4m",
            ac_source: "",
            metrics: vec![Mean { sig: "V(VOUT)", t0: 3e-3, t1: 4e-3 }, Pp { sig: "V(VOUT)", t0: 3.5e-3, t1: 4e-3 }, Mean { sig: "I(V1)", t0: 3e-3, t1: 4e-3 }],
            note: "Closed-loop buck IC model against an open-loop switching stage set to the same output (duty 0.435 at 150 kHz).",
        },
        Fixture {
            name: "NTC 10 k / B 3950 at 50 °C in a 10 k divider (1 V, negligible self-heating)",
            device: "ntc",
            parts: &[
                ("V1", "vdc", &["IN", "0"], r#"{"v":1}"#),
                ("R1", "res", &["IN", "M"], r#"{"r":10000}"#),
                ("T1", "ntc", &["M", "0"], r#"{"r25":10000,"beta":3950,"t_amb":50}"#),
            ],
            block: "T1",
            file: None,
            reference: Reference::Analytic(&[0.2640664091974305], "R(T) = r25 exp(B (1/T - 1/T25)) = 3588.18 Ohm; V = 1 V R / (R + 10 k)"),
            analysis: ".dc V1 0.5 1.5 0.5",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(M)", x: 1.0 }],
            note: "EXT_MODELS: R(T) tables. 1 V across about 13.6 k dissipates 20 uW: 0.01 K self-heating.",
        },
        Fixture {
            name: "PT100 at 100 °C (Callendar-Van Dusen) in a 1 k divider",
            device: "rtd",
            parts: &[
                ("V1", "vdc", &["IN", "0"], r#"{"v":1}"#),
                ("R1", "res", &["IN", "M"], r#"{"r":1000}"#),
                ("T1", "rtd", &["M", "0"], r#"{"t_amb":100}"#),
            ],
            block: "T1",
            file: None,
            reference: Reference::Analytic(&[0.12165553877429665], "R = r0 (1 + A T + B T^2) = 138.5055 Ohm (IEC 60751: 138.5055 Ohm)"),
            analysis: ".dc V1 0.5 1.5 0.5",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(M)", x: 1.0 }],
            note: "EXT_MODELS: R(T) tables. 0.72 mW in the RTD gives 0.36 K self-heating (dissipation 2 mW/K), part of the error.",
        },
        Fixture {
            name: "type K thermocouple, hot 100 °C, cold 25 °C, into 1 MOhm",
            device: "tcouple",
            parts: &[
                ("TC1", "tcouple", &["P", "0"], r#"{"t_hot":100,"t_cold":25}"#),
                ("RL", "res", &["P", "0"], r#"{"r":1000000}"#),
                ("V1", "vdc", &["X", "0"], r#"{"v":1}"#),
                ("RX", "res", &["X", "0"], r#"{"r":1000}"#),
            ],
            block: "TC1",
            file: None,
            reference: Reference::Analytic(&[3.096e-3 * 1e6 / (1e6 + 10.0)], "NIST ITS-90 type K: E(100 °C) - E(25 °C) = 4.096 - 1.000 mV, 10 Ohm loop into 1 MOhm"),
            analysis: ".dc V1 0 1 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(P)", x: 1.0 }],
            note: "EXT_MODELS: NIST tables.",
        },
        Fixture {
            name: "16 MHz crystal (BVD): series resonance seen through 50 Ohm",
            device: "xtal",
            parts: &[
                ("V1", "vsin", &["IN", "0"], r#"{"amp":1,"freq":16000000}"#),
                ("RS", "res", &["IN", "A"], r#"{"r":50}"#),
                ("X1", "xtal", &["A", "B"], r#"{"freq":16000000,"cl":18e-12,"esr":40,"c0":3e-12,"cm":7e-15}"#),
                ("RM", "res", &["B", "0"], r#"{"r":1}"#),
            ],
            block: "X1",
            file: None,
            reference: Reference::Analytic(&[15997333.777703715], "fs = freq / (1 + cm / (2 (c0 + cl)))"),
            analysis: ".ac dec 20000 15.99e6 16.01e6",
            ac_source: "V1",
            metrics: vec![AcPeakF { sig: "V(B)" }],
            note: "EXT_MODELS: AC series resonance and the fs formula (the current through the 1 Ohm sense peaks at fs).",
        },
        Fixture {
            name: "556 astable (first half, 1 k / 10 k / 10 nF) vs closed form",
            device: "timer556",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":9}"#),
                ("U1", "timer556", &["DIS", "TH", "CV", "VCC", "OUT", "TH", "0", "TR2", "OUT2", "VCC", "CV2", "TH2", "DIS2", "VCC"], "{}"),
                ("RA", "res", &["VCC", "DIS"], r#"{"r":1000}"#),
                ("RB", "res", &["DIS", "TH"], r#"{"r":10000}"#),
                ("CT", "cap", &["TH", "0"], r#"{"c":1e-8}"#),
                ("CC", "cap", &["CV", "0"], r#"{"c":1e-8}"#),
                ("RO", "res", &["OUT", "0"], r#"{"r":10000}"#),
                ("RT2", "res", &["TR2", "VCC"], r#"{"r":10000}"#),
                ("RH2", "res", &["TH2", "0"], r#"{"r":10000}"#),
                ("RD2", "res", &["DIS2", "VCC"], r#"{"r":10000}"#),
                ("CC2", "cap", &["CV2", "0"], r#"{"c":1e-8}"#),
                ("RO2", "res", &["OUT2", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[6871.4354428640145], "f = 1 / (ln2 (RA + 2 RB) C)"),
            analysis: ".tran 100n 3m",
            ac_source: "",
            metrics: vec![Freq { sig: "V(OUT)", t0: 1e-3, t1: 3e-3 }],
            note: "EXT_MODELS: astable frequency (as the core 555).",
        },
        Fixture {
            name: "PC817-class opto: CTR 100 % at IF 10 mA, Vce held at 5 V",
            device: "opto",
            parts: &[
                ("V1", "vdc", &["IN", "0"], r#"{"v":5}"#),
                ("RF", "res", &["IN", "A"], r#"{"r":380}"#),
                ("U1", "opto", &["A", "0", "C", "0"], r#"{"ctr":1.0,"vf":1.2,"if_test":0.01,"bf":300}"#),
                ("VC", "vdc", &["C", "0"], r#"{"v":5}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[1.2, -0.01], "LED drop vf at if_test; collector current ctr x if (IF = (5 - 1.2) / 380 = 10 mA)"),
            analysis: ".dc V1 0 6 0.05",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(A)", x: 5.0 }, DcAt { sig: "I(VC)", x: 5.0 }],
            note: "EXT_MODELS: CTR vs IF and VF.",
        },
        Fixture {
            name: "bridge rectifier: two diode drops at if_test 1 A",
            device: "bridge",
            parts: &[
                ("I1", "idc", &["AC1", "0"], r#"{"i":1.0}"#),
                ("B1", "bridge", &["AC1", "0", "P", "0"], r#"{"vf":1.0,"if_test":1.0}"#),
                ("RS", "res", &["P", "0"], r#"{"r":1e-6}"#),
                ("V1", "vdc", &["X", "0"], r#"{"v":1}"#),
                ("RX", "res", &["X", "0"], r#"{"r":1000}"#),
            ],
            block: "B1",
            file: None,
            reference: Reference::Analytic(&[1.0], "the + output is shorted to - : 1 A flows ac1 -> + (one forward diode, vf = 1.0 V at 1 A)"),
            analysis: ".dc V1 0 1 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(AC1)", x: 1.0 }],
            note: "EXT_MODELS: V-I curve (is, n fitted to vf at if_test).",
        },
        Fixture {
            name: "MOV 470 V: voltage at 1 mA",
            device: "mov",
            parts: &[
                ("I1", "idc", &["A", "0"], r#"{"i":0.001}"#),
                ("M1", "mov", &["A", "0"], r#"{"v1ma":470,"alpha":30,"r_bulk":1}"#),
                ("V1", "vdc", &["X", "0"], r#"{"v":1}"#),
                ("RX", "res", &["X", "0"], r#"{"r":1000}"#),
            ],
            block: "M1",
            file: None,
            reference: Reference::Analytic(&[470.001], "V = v1ma + r_bulk x 1 mA"),
            analysis: ".dc V1 0 1 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(A)", x: 1.0 }],
            note: "EXT_MODELS: V at 1 mA.",
        },
        Fixture {
            name: "instrumentation amp (rf 24.7 k, Rg 494 Ohm: gain 101), 10 mV differential",
            device: "inamp",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":15}"#),
                ("VEE", "vdc", &["0", "VEE"], r#"{"v":15}"#),
                ("VP", "vdc", &["INP", "0"], r#"{"v":2.01}"#),
                ("VN", "vdc", &["INN", "0"], r#"{"v":2.0}"#),
                ("U1", "inamp:rg", &["INP", "INN", "RG1", "RG2", "0", "OUT", "VCC", "VEE"], r#"{"rf":24700,"vos":0}"#),
                ("RG", "res", &["RG1", "RG2"], r#"{"r":494}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[1.01], "out = ref + (1 + 2 rf / Rg) (V+ - V-) = 101 x 10 mV"),
            analysis: ".dc VP 2.0 2.02 0.01",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(OUT)", x: 2.01 }],
            note: "EXT_MODELS: gain equation (vos 0; cmrr 100 dB adds 2 V / 1e5 = 20 uV at the input).",
        },
        Fixture {
            name: "brushed DC motor 12 V / 3000 rpm / 1 A stall / 50 mA no-load: no-load current",
            device: "dcmotor",
            parts: &[
                ("V1", "vdc", &["P", "0"], r#"{"v":12}"#),
                ("M1", "dcmotor", &["P", "0"], r#"{"v_rated":12,"rpm_noload":3000,"i_stall":1.0,"i_noload":0.05}"#),
            ],
            block: "M1",
            file: None,
            reference: Reference::Analytic(&[-0.05], "steady state at rated voltage draws i_noload (derived ke, b reproduce it exactly)"),
            analysis: ".dc V1 6 12 6",
            ac_source: "",
            metrics: vec![DcAt { sig: "I(V1)", x: 12.0 }],
            note: "EXT_MODELS: no-load speed / current (DC operating point = steady state).",
        },
        Fixture {
            name: "ULN2003 channel: Vce(sat) at 200 mA, 5 V input",
            device: "darr",
            parts: &[
                ("VIN", "vdc", &["IN", "0"], r#"{"v":5}"#),
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":12}"#),
                ("U1", "darr:uln2003", &["IN", "0", "0", "0", "0", "0", "0", "0", "VCC", "O7", "O6", "O5", "O4", "O3", "O2", "OUT"], "{}"),
                ("RL", "res", &["VCC", "OUT"], r#"{"r":55.5}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[0.9], "datasheet / model parameter vce_sat = 0.9 V at 200 mA (load 55.5 Ohm from 12 V: (12 - 0.9) / 55.5 = 200 mA)"),
            analysis: ".dc VIN 0 5 0.05",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(OUT)", x: 5.0 }],
            note: "EXT_MODELS: Vce(sat) at 200 mA from the exact Darlington network (bf 150, 7.2 k / 3 k base-emitter resistors).",
        },
        Fixture {
            name: "boost IC (boostic async, 1.2 MHz) 5 V to 12 V, 100 mA vs switching boost",
            device: "boostic:async",
            parts: &[
                ("V1", "vdc", &["IN", "0"], r#"{"v":5}"#),
                ("U1", "boostic:async", &["SW", "0", "FB", "IN", "IN"], r#"{"vref":0.6,"fsw":1200000,"ss_time":3e-4}"#),
                ("L1", "ind", &["IN", "SW"], r#"{"l":4.7e-6,"dcr":0.05}"#),
                ("D1", "diode", &["SW", "VOUT"], r#"{"is":3e-5,"n":1.1,"rs":0.05}"#),
                ("C1", "cap", &["VOUT", "0"], r#"{"c":2.2e-5}"#),
                ("RL", "res", &["VOUT", "0"], r#"{"r":120}"#),
                ("R1", "res", &["VOUT", "FB"], r#"{"r":190000}"#),
                ("R2", "res", &["FB", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Circuit(&[
                ("V1", "vdc", &["IN", "0"], r#"{"v":5}"#),
                ("VG", "vpulse", &["G", "0"], r#"{"v1":0,"v2":5,"delay":0,"rise":5e-9,"fall":5e-9,"width":4.5e-7,"period":8.3333e-7}"#),
                ("L1", "ind", &["IN", "SW"], r#"{"l":4.7e-6,"dcr":0.05}"#),
                ("M1", "nmos", &["SW", "G", "0"], r#"{"vto":1.0,"kp":20,"lambda":0.01}"#),
                ("D1", "diode", &["SW", "VOUT"], r#"{"is":3e-5,"n":1.1,"rs":0.05}"#),
                ("C1", "cap", &["VOUT", "0"], r#"{"c":2.2e-5}"#),
                ("RL", "res", &["VOUT", "0"], r#"{"r":120}"#),
            ]),
            analysis: ".tran 10n 5m",
            ac_source: "",
            metrics: vec![Mean { sig: "V(VOUT)", t0: 4.5e-3, t1: 5e-3 }, Pp { sig: "V(VOUT)", t0: 4.8e-3, t1: 5e-3 }, Mean { sig: "I(V1)", t0: 4.5e-3, t1: 5e-3 }, Pp { sig: "I(L1)", t0: 4.8e-3, t1: 5e-3 }],
            note: "EXT_MODELS: Vout and ripple. The reference is an open-loop switching stage with its duty (0.54) set for the same output; at 100 mA it runs in discontinuous conduction.",
        },
        Fixture {
            name: "relay spst_no: coil current rise and contact close time (5 V, 70 Ohm, 50 mH, t_op 5 ms)",
            device: "relay",
            parts: &[
                ("V1", "vpulse", &["C", "0"], r#"{"v1":0,"v2":5,"delay":0,"rise":1e-9,"fall":1e-9,"width":1,"period":2}"#),
                ("K1", "relay:spst_no", &["C", "0", "VS", "OUT"], r#"{"vcoil":5,"rcoil":70,"lcoil":0.05,"t_op":5e-3}"#),
                ("VS", "vdc", &["VS", "0"], r#"{"v":5}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":1000}"#),
            ],
            block: "K1",
            file: None,
            reference: Reference::Analytic(&[-0.035958192586327896, 0.005], "i = V/R (1 - exp(-t R/L)); the datasheet operate time runs from the rated-voltage step until NO has closed (Omron, Panasonic, TE), so NO closes at t_op = 5 ms: pick at i = vpick/R (t = L/R ln 4 = 0.9902 ms), then the armature travels for t_op less that rise (DEVICES_EXT A1)"),
            analysis: ".tran 1u 8m",
            ac_source: "",
            metrics: vec![At { sig: "I(V1)", t: 5e-4 }, Delay { sig: "V(OUT)", t0: 0.0, level: 2.5, falling: false }],
            note: "EXT_MODELS: coil i(t) vs RL step; contact time = t_op after the step (the datasheet operate time includes the coil current rise to pick). Source current sign: into the + pin (negative = delivering), so the coil current is -I(V1).",
        },
        Fixture {
            name: "fast fuse 1 A (i2t 0.7 A2s): blow time at about 4.95 A",
            device: "fuse",
            parts: &[
                ("V1", "vpulse", &["A", "0"], r#"{"v1":0,"v2":50,"delay":1e-3,"rise":1e-6,"fall":1e-6,"width":10,"period":20}"#),
                ("F1", "fuse:fast", &["A", "B"], r#"{"irated":1}"#),
                ("RL", "res", &["B", "0"], r#"{"r":10}"#),
            ],
            block: "F1",
            file: None,
            reference: Reference::Analytic(&[0.030898960752326076], "t = -tau ln(1 - i2t / (i^2 tau)), tau = i2t / itrip^2 (itrip 1.9 A), i = 50 V / 10.1 Ohm (cold r 0.1 Ohm)"),
            analysis: ".tran 10u 60m",
            ac_source: "",
            metrics: vec![Delay { sig: "V(B)", t0: 1e-3, level: 25.0, falling: true }],
            note: "EXT_MODELS: blow time, 50 V switched on at 1 ms (a DC operating point above itrip starts blown: the steady state of I2t heating). The rising hot resistance lowers the current a little, so ours blows later than the cold-current formula.",
        },
        Fixture {
            name: "solar cell (isc 0.1 A, voc 0.6 V, 1000 W/m2): open-circuit voltage and short-circuit current",
            device: "solar",
            parts: &[
                ("S1", "solar", &["P", "0"], r#"{"isc":0.1,"voc":0.6,"cells":1,"g":1000}"#),
                ("RO", "res", &["P", "0"], r#"{"r":1e9}"#),
                ("S2", "solar", &["P2", "0"], r#"{"isc":0.1,"voc":0.6,"cells":1,"g":1000}"#),
                ("VS", "vdc", &["P2", "0"], r#"{"v":0}"#),
                ("V1", "vdc", &["X", "0"], r#"{"v":1}"#),
                ("RX", "res", &["X", "0"], r#"{"r":1000}"#),
            ],
            block: "S1",
            file: None,
            reference: Reference::Analytic(&[0.6, 0.1], "datasheet Voc and Isc the single-diode model is fitted to (rsh 1 kOhm takes 0.6 mA at Voc)"),
            analysis: ".dc V1 0 1 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(P)", x: 1.0 }, DcAt { sig: "I(VS)", x: 1.0 }],
            note: "EXT_MODELS: Isc / Voc.",
        },
        Fixture {
            name: "photodiode BPW34-class at 100 lx, 5 V reverse bias",
            device: "photodiode",
            parts: &[
                ("V1", "vdc", &["K", "0"], r#"{"v":5}"#),
                ("D1", "photodiode", &["0", "K"], r#"{"s_lux":5e-8,"lux":100,"i_dark":2e-9}"#),
            ],
            block: "D1",
            file: None,
            reference: Reference::Analytic(&[-(5e-8 * 100.0 + 2e-9)], "light current s_lux x lux plus dark current, flowing cathode -> anode (out of V1's + pin: negative)"),
            analysis: ".dc V1 4 5 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "I(V1)", x: 5.0 }],
            note: "EXT_MODELS: light current.",
        },
        Fixture {
            name: "RGB LED (common cathode): red VF at 20 mA",
            device: "led_rgb",
            parts: &[
                ("I1", "idc", &["R", "0"], r#"{"i":0.02}"#),
                ("D1", "led_rgb", &["R", "G", "B", "0"], r#"{"vf_r":2.0,"vf_g":3.1,"vf_b":3.1,"if_test":0.02}"#),
                ("RG", "res", &["G", "0"], r#"{"r":1e6}"#),
                ("RB", "res", &["B", "0"], r#"{"r":1e6}"#),
                ("V1", "vdc", &["X", "0"], r#"{"v":1}"#),
                ("RX", "res", &["X", "0"], r#"{"r":1000}"#),
            ],
            block: "D1",
            file: None,
            reference: Reference::Analytic(&[2.0], "vf_r at if_test (is fitted to it)"),
            analysis: ".dc V1 0 1 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(R)", x: 1.0 }],
            note: "EXT_MODELS: VF at IF.",
        },
        Fixture {
            name: "incandescent lamp 12 V / 5 W: steady current and inrush",
            device: "lamp",
            parts: &[
                ("V1", "vpulse", &["A", "0"], r#"{"v1":0,"v2":12,"delay":1e-3,"rise":1e-6,"fall":1e-6,"width":10,"period":20}"#),
                ("L1", "lamp", &["A", "0"], r#"{"v_rated":12,"p_rated":5,"tau":0.05}"#),
            ],
            block: "L1",
            file: None,
            reference: Reference::Analytic(&[-5.0 / 12.0], "steady current P / V at rated voltage"),
            analysis: ".tran 100u 0.6",
            ac_source: "",
            metrics: vec![Mean { sig: "I(V1)", t0: 0.5, t1: 0.6 }],
            note: "EXT_MODELS: inrush, steady current (R_cold about R_hot / 10 gives the inrush, not scored).",
        },
        Fixture {
            name: "analog multiplier (AD633): (2 V)(3 V)/10",
            device: "mult",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":15}"#),
                ("VEE", "vdc", &["0", "VEE"], r#"{"v":15}"#),
                ("VX", "vdc", &["X1", "0"], r#"{"v":2}"#),
                ("VY", "vdc", &["Y1", "0"], r#"{"v":3}"#),
                ("U1", "mult", &["X1", "0", "Y1", "0", "0", "W", "VCC", "VEE"], "{}"),
                ("RL", "res", &["W", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[0.6], "W = (X1 - X2)(Y1 - Y2) / 10 + Z"),
            analysis: ".dc VX 1 2 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(W)", x: 2.0 }],
            note: "EXT_MODELS: scale factor.",
        },
        Fixture {
            name: "audio amp (single-ended, gain 20): small-signal gain at 1 kHz",
            device: "audioamp",
            parts: &[
                ("VDD", "vdc", &["VDD", "0"], r#"{"v":12}"#),
                ("V1", "vsin", &["IN", "0"], r#"{"amp":0.01,"freq":1000,"offset":0}"#),
                ("U1", "audioamp:se", &["IN", "OUT", "VDD", "0", "VDD"], r#"{"gain":20}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":8}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[26.020599913279625], "20 log10(20) dB"),
            analysis: ".ac dec 10 100 10000",
            ac_source: "V1",
            metrics: vec![AcDb { sig: "V(OUT)", f: 1000.0 }],
            note: "EXT_MODELS: gain (SD tied high).",
        },
        Fixture {
            name: "digital pot (X9C103-class 10 k, code 50 of 100): wiper divider",
            device: "digipot",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":5}"#),
                ("U1", "digipot:updown", &["VCC", "VCC", "VCC", "0", "W", "0", "VCC", "VCC"], r#"{"r":10000,"steps":100,"code":50}"#),
                ("RL", "res", &["W", "0"], r#"{"r":1e9}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[5.0 * 50.0 / 99.0], "100 taps = 99 segments (X9C103 datasheet): wiper at code / (steps - 1) of the track, 5 V x 50 / 99"),
            analysis: ".dc VCC 4 5 1",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(W)", x: 5.0 }],
            note: "EXT_MODELS: wiper ratio.",
        },
        Fixture {
            name: "Li-ion charger (TP4056, R_PROG 1.2 k): constant-current phase into 3.7 V",
            device: "charger",
            parts: &[
                ("VIN", "vdc", &["VCC", "0"], r#"{"v":5}"#),
                ("U1", "charger:tp4056", &["0", "PROG", "0", "VCC", "BAT", "STB", "CHG", "VCC"], "{}"),
                ("RP", "res", &["PROG", "0"], r#"{"r":1200}"#),
                ("VB", "vdc", &["BAT", "0"], r#"{"v":3.7}"#),
                ("R1", "res", &["STB", "VCC"], r#"{"r":10000}"#),
                ("R2", "res", &["CHG", "VCC"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[1.0], "Ichg = k_prog / R_PROG = 1200 V / 1200 Ohm, flowing into the battery's + pin (pin currents are into the part: I(VB) = +1 A)"),
            analysis: ".dc VB 3.6 3.7 0.1",
            ac_source: "",
            metrics: vec![DcAt { sig: "I(VB)", x: 3.7 }],
            note: "EXT_MODELS: charge-current formula (CC phase).",
        },
        Fixture {
            name: "OTA (LM13700): Iout at Iabc 100 uA, 1 mV differential",
            device: "ota",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":15}"#),
                ("VEE", "vdc", &["0", "VEE"], r#"{"v":15}"#),
                ("VP", "vdc", &["INP", "0"], r#"{"v":0.001}"#),
                ("IA", "idc", &["IABC", "0"], r#"{"i":1e-4}"#),
                ("U1", "ota", &["INP", "0", "IABC", "OUT", "VCC", "VEE"], "{}"),
                ("RL", "res", &["OUT", "0"], r#"{"r":1000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[0.0019328790304788037], "Iout = Iabc tanh(dV / 2VT) into 1 k (VT at 27 °C)"),
            analysis: ".dc VP 0 0.001 0.001",
            ac_source: "",
            metrics: vec![DcAt { sig: "V(OUT)", x: 0.001 }],
            note: "EXT_MODELS: transconductance vs Iabc (idc pushes 100 uA into the iabc pin).",
        },
        Fixture {
            name: "supervisor (reset): release delay after VIN rises past vth",
            device: "supervisor",
            parts: &[
                ("V1", "vpulse", &["VIN", "0"], r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-6,"fall":1e-6,"width":1,"period":2}"#),
                ("U1", "supervisor:reset", &["VIN", "0", "OUT"], r#"{"vth":4.2,"hys":0.05,"delay":2e-3,"open_drain":0}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":100000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[1e-3 + 0.84e-6 + 2e-3], "VIN crosses vth 4.2 V at 1 ms + 0.84 us, OUT releases `delay` = 2 ms later"),
            analysis: ".tran 1u 5m",
            ac_source: "",
            metrics: vec![Delay { sig: "V(OUT)", t0: 0.0, level: 2.5, falling: false }],
            note: "DEVICES.md supervisor: thresholds, hysteresis, delay.",
        },
        Fixture {
            name: "gate driver (low side): propagation delay into 1 k",
            device: "gatedrv",
            parts: &[
                ("VDD", "vdc", &["VDD", "0"], r#"{"v":12}"#),
                ("V1", "vpulse", &["IN", "0"], r#"{"v1":0,"v2":5,"delay":1e-5,"rise":1e-9,"fall":1e-9,"width":1e-5,"period":2e-5}"#),
                ("U1", "gatedrv:low", &["IN", "VDD", "0", "OUT"], r#"{"tpd":5e-8}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":1000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[5e-8], "output crosses VDD / 2 tpd after the input edge (edge time not included)"),
            analysis: ".tran 1n 3e-5",
            ac_source: "",
            metrics: vec![Delay { sig: "V(OUT)", t0: 1e-5, level: 6.0, falling: false }],
            note: "DEVICES.md gatedrv: tpd.",
        },
        Fixture {
            name: "PWM controller (pwmctl vmode) open loop at max duty: frequency and dmax",
            device: "pwmctl:vmode",
            parts: &[
                ("VIN", "vdc", &["VIN", "0"], r#"{"v":12}"#),
                ("U1", "pwmctl:vmode", &["VIN", "0", "0", "COMP", "0", "GATE", "SS", "VIN", "RT"], r#"{"fsw":200000,"dmax":0.9,"ss_time":0}"#),
                ("RG", "res", &["GATE", "0"], r#"{"r":1000}"#),
                ("RC", "res", &["COMP", "0"], r#"{"r":1e9}"#),
                ("CS", "cap", &["SS", "0"], r#"{"c":1e-9}"#),
                ("RT", "res", &["RT", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[200000.0, 0.9], "FB at 0 V: the error amplifier saturates and the duty clamps at dmax; frequency fsw"),
            analysis: ".tran 10n 1e-4",
            ac_source: "",
            metrics: vec![Freq { sig: "V(GATE)", t0: 5e-5, t1: 1e-4 }, Duty { sig: "V(GATE)", t0: 5e-5, t1: 1e-4 }],
            note: "DEVICES.md pwmctl: fsw, dmax.",
        },
        Fixture {
            name: "example TL494-class buck 12 V -> 5 V (pwmctl vmode, 100 kHz)",
            device: "pwmctl:vmode",
            parts: &[],
            block: "U1",
            file: Some("examples/power-management/tl494-buck-12v-to-5v.bsc"),
            reference: Reference::Analytic(&[5.0, 100000.0], "design targets: Vout = 0.8 V x (1 + 52.5 k / 10 k), fsw"),
            analysis: ".tran 2e-7 8e-3",
            ac_source: "",
            metrics: vec![Mean { sig: "V(VOUT)", t0: 7e-3, t1: 8e-3 }, Freq { sig: "V(SW)", t0: 7e-3, t1: 8e-3 }],
            note: "Controller example (docs: reaches 5.0 V in about 6 ms).",
        },
        Fixture {
            name: "example TPS40200-class buck + bootstrap driver 12 V -> 3.32 V (200 kHz)",
            device: "pwmctl:vmode",
            parts: &[],
            block: "U1",
            file: Some("examples/power-management/tps40200-buck-bootstrap-driver.bsc"),
            reference: Reference::Analytic(&[3.318, 200000.0], "design targets: Vout = 0.7 V x (1 + 37.4 k / 10 k), fsw"),
            analysis: ".tran 1e-7 8e-3",
            ac_source: "",
            metrics: vec![Mean { sig: "V(VOUT)", t0: 7e-3, t1: 8e-3 }, Freq { sig: "V(SW)", t0: 7e-3, t1: 8e-3 }],
            note: "Controller + gatedrv high_boot example.",
        },
        Fixture {
            name: "example UC3843-class current-mode boost 12 V -> 24 V (100 kHz)",
            device: "pwmctl:cmode",
            parts: &[],
            block: "U1",
            file: Some("examples/power-management/uc3843-boost-12v-to-24v.bsc"),
            reference: Reference::Analytic(&[24.0, 100000.0], "design targets: Vout = 2.5 V x (1 + 86.4 k / 10 k), fsw"),
            analysis: ".tran 2e-7 1e-2",
            ac_source: "",
            metrics: vec![Mean { sig: "V(VOUT)", t0: 9e-3, t1: 1e-2 }, Freq { sig: "V(GATE)", t0: 9e-3, t1: 1e-2 }],
            note: "Peak-current-mode example.",
        },
        Fixture {
            name: "example L6562-class transition-mode PFC: on-time at COMP 1.5 V",
            device: "pwmctl:pfc_tm",
            parts: &[],
            block: "U1",
            file: Some("examples/power-management/pfc-transition-mode-boost.bsc"),
            reference: Reference::Analytic(&[5e-6], "the example's design: COMP held at 1.5 V gives a 5 us on-time"),
            analysis: ".tran 5e-7 1e-2",
            ac_source: "",
            metrics: vec![PulseWidth { sig: "V(GATE)", t0: 2e-3, t1: 1e-2 }],
            note: "Transition-mode PFC example.",
        },
        Fixture {
            name: "example LLC half bridge at resonance (Lr 50 uH, Cr 50 nF)",
            device: "pwmctl:llc",
            parts: &[],
            block: "U1",
            file: Some("examples/power-management/llc-half-bridge-resonance.bsc"),
            reference: Reference::Analytic(&[100658.42420897409, 63.66197723675813], "f0 = 1 / (2 pi sqrt(Lr Cr)); first-harmonic load amplitude 2 Vbus / pi"),
            analysis: ".tran 2e-7 6e-4",
            ac_source: "",
            metrics: vec![Freq { sig: "V(SW)", t0: 3e-4, t1: 6e-4 }, Amp { sig: "V(VO)", t0: 4e-4, t1: 6e-4 }],
            note: "LLC example (docs: about 59 V after dead time and body diodes, vs the ideal 63.7 V).",
        },
        Fixture {
            name: "555 astable vs closed form (1 k, 10 k, 10 nF)",
            device: "timer555",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":9}"#),
                ("U1", "timer555", &["0", "TH", "OUT", "VCC", "CV", "TH", "DIS", "VCC"], "{}"),
                ("RA", "res", &["VCC", "DIS"], r#"{"r":1000}"#),
                ("RB", "res", &["DIS", "TH"], r#"{"r":10000}"#),
                ("CT", "cap", &["TH", "0"], r#"{"c":1e-8}"#),
                ("CC", "cap", &["CV", "0"], r#"{"c":1e-8}"#),
                ("RO", "res", &["OUT", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            file: None,
            reference: Reference::Analytic(&[1.0 / (0.693 * (1000.0 + 2.0 * 10000.0) * 1e-8), (1000.0 + 10000.0) / (1000.0 + 2.0 * 10000.0)], "f = 1 / (ln2 (RA + 2 RB) C), duty = (RA + RB) / (RA + 2 RB)"),
            analysis: ".tran 100n 3m",
            ac_source: "",
            metrics: vec![Freq { sig: "V(OUT)", t0: 1e-3, t1: 3e-3 }, Duty { sig: "V(OUT)", t0: 1e-3, t1: 3e-3 }],
            note: "NE555 vendor model in the library uses LTspice-only A-devices; the closed form is the reference.",
        },
    ]
}

/// Where a fixture's example file is (D20): in the repo (found from the working folder or from bspice), else in the
/// examples folder installed next to bspice, never relative to whatever folder the command runs in.
pub fn fixture_file(rel: &str) -> Result<std::path::PathBuf, String> {
    let mut roots: Vec<std::path::PathBuf> = crate::repo_root().into_iter().collect();
    if let Ok(e) = std::env::current_exe() {
        roots.extend(e.ancestors().skip(1).map(|p| p.to_path_buf()));
    }
    roots.iter().map(|r| r.join(rel)).find(|p| p.is_file()).ok_or_else(|| {
        format!("{rel} is not in the BetterSPICE repo or in the examples installed next to bspice (looked from the working folder and from {})", std::env::current_exe().map(|e| e.display().to_string()).unwrap_or_else(|_| "bspice".into()))
    })
}

/// How one fixture ended (D20): measured, skipped (the reference is not on this PC) or failed, with the reason.
pub fn outcome(r: &ApproxResult) -> (&'static str, String) {
    let reason = r.error.clone().or_else(|| r.metrics.iter().find_map(|m| m.error.as_ref().map(|e| format!("{}: {e}", m.label))));
    match reason {
        None => ("measured", String::new()),
        Some(e) if e.contains("KiCad-Spice-Library not found") => ("skip", e),
        Some(e) => ("fail", e),
    }
}

/// One line per device type for the text summary (D20): "approximate ±x %" only where a fixture was measured, else a
/// SKIP or FAIL that says why, never a percentage of nothing.
pub fn device_lines(rs: &[ApproxResult]) -> Vec<String> {
    by_device(rs)
        .into_iter()
        .map(|(d, w, ok, n)| {
            let of: Vec<&ApproxResult> = rs.iter().filter(|r| r.device == d).collect();
            let fail = of.iter().map(|r| outcome(r)).find(|o| o.0 == "fail");
            let skip = of.iter().map(|r| outcome(r)).find(|o| o.0 == "skip");
            match (ok, fail, skip) {
                (0, Some((_, why)), _) => format!("{d}: FAIL, not measured (0 / {n} fixtures): {why}"),
                (0, None, Some((_, why))) => format!("{d}: SKIP, not measured (0 / {n} fixtures): {why}"),
                (0, None, None) => format!("{d}: FAIL, not measured (0 / {n} fixtures)"),
                (_, Some((_, why)), _) => format!("{d}: approximate ±{} % ({ok} / {n} fixtures measured), FAIL on the rest: {why}", pct(w)),
                (_, None, Some((_, why))) => format!("{d}: approximate ±{} % ({ok} / {n} fixtures measured), the rest SKIP: {why}", pct(w)),
                _ => format!("{d}: approximate ±{} % ({ok} / {n} fixtures measured)", pct(w)),
            }
        })
        .collect()
}

pub fn run_all(lib: Option<&Path>) -> Vec<ApproxResult> {
    fixtures().iter().map(|f| run_fixture(lib, f)).collect()
}

/// Worst error per device type: (device, worst %, fixtures).
pub fn by_device(rs: &[ApproxResult]) -> Vec<(String, f64, usize, usize)> {
    let mut devs: Vec<String> = rs.iter().map(|r| r.device.clone()).collect();
    devs.sort();
    devs.dedup();
    devs.into_iter()
        .map(|d| {
            let of: Vec<&ApproxResult> = rs.iter().filter(|r| r.device == d).collect();
            let ok: Vec<&&ApproxResult> = of.iter().filter(|r| r.error.is_none() && r.metrics.iter().all(|m| m.error.is_none())).collect();
            let worst = ok.iter().map(|r| r.worst_pct).fold(0.0f64, f64::max);
            (d, worst, ok.len(), of.len())
        })
        .collect()
}

pub fn text_table(rs: &[ApproxResult]) -> String {
    let mut s = String::from("fixture                                                                           metric                                    ours            reference       error\n");
    for r in rs {
        if let Some(e) = &r.error {
            s.push_str(&format!("{:<84}{}\n", r.name, e));
            continue;
        }
        for m in &r.metrics {
            match &m.error {
                Some(e) => s.push_str(&format!("{:<84}{:<42}{}\n", r.name, m.label, e)),
                None => s.push_str(&format!(
                    "{:<84}{:<42}{:<16}{:<16}{:.2} %\n",
                    r.name,
                    m.label,
                    fmt_metric(m.ours, &m.unit),
                    fmt_metric(m.reference, &m.unit),
                    m.err_pct
                )),
            }
        }
    }
    s
}

pub fn fmt_metric(v: f64, unit: &str) -> String {
    match unit {
        "dB" => format!("{v:.3} dB"),
        "" => format!("{:.2} %", 100.0 * v),
        u => crate::fmt(v, u),
    }
}

/// Percent with sensible precision: "0.03", "1.2", "85".
pub fn pct(v: f64) -> String {
    if v < 1.0 {
        format!("{v:.2}")
    } else if v < 10.0 {
        format!("{v:.1}")
    } else {
        format!("{v:.0}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn res(device: &str, error: Option<&str>) -> ApproxResult {
        let metrics = if error.is_none() { vec![MetricResult { label: "m".into(), err_pct: 1.5, ..Default::default() }] } else { vec![] };
        ApproxResult { name: "f".into(), device: device.into(), error: error.map(String::from), worst_pct: if error.is_none() { 1.5 } else { 0.0 }, metrics, ..Default::default() }
    }

    /// D20: nothing measured is a SKIP or a FAIL with its reason, never "±0.00 % (0 / N measured)".
    #[test]
    fn unmeasured_devices_say_skip_or_fail_and_why() {
        let rs = vec![
            res("opamp", Some("reference: KiCad-Spice-Library not found")),
            res("pwmctl:llc", Some("fixture does not load: examples/x.bsc is not in the BetterSPICE repo")),
            res("ntc", None),
            res("vref", None),
            res("vref", Some("reference: KiCad-Spice-Library not found")),
        ];
        let l = device_lines(&rs);
        assert!(l.contains(&"opamp: SKIP, not measured (0 / 1 fixtures): reference: KiCad-Spice-Library not found".to_string()), "{l:?}");
        assert!(l.iter().any(|x| x.starts_with("pwmctl:llc: FAIL, not measured (0 / 1 fixtures): fixture does not load")), "{l:?}");
        assert!(l.contains(&"ntc: approximate ±1.5 % (1 / 1 fixtures measured)".to_string()), "{l:?}");
        assert!(l.iter().any(|x| x.starts_with("vref: approximate ±1.5 % (1 / 2 fixtures measured), the rest SKIP")), "{l:?}");
        assert!(l.iter().all(|x| !x.contains("0.00 %")), "{l:?}");
        assert_eq!(outcome(&rs[2]).0, "measured");
    }

    /// HX4-19: a vendor-model reference deck holds none of the block under test's own elements (they ran beside the
    /// vendor model and made the reference partly the block itself).
    #[test]
    fn the_vendor_reference_deck_leaves_the_block_out() {
        let mut n = 0;
        for f in fixtures() {
            if !matches!(f.reference, Reference::Vendor { .. }) {
                continue;
            }
            let c = match f.file {
                Some(rel) => match fixture_file(rel) {
                    Ok(p) => bs_engine::load_path(&p).unwrap(),
                    Err(_) => continue,
                },
                None => bs_engine::load(&bsc(f.parts)).unwrap(),
            };
            let base = reference_base(&c, &f);
            let id = f.block.to_ascii_lowercase();
            for l in base.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('*') && !l.starts_with('.')) {
                let name = l.split_whitespace().next().unwrap().to_ascii_lowercase();
                assert!(!name[1..].starts_with(&id), "{}: the reference deck still has {}'s element `{l}`", f.name, f.block);
                assert!(!l.to_ascii_lowercase().contains(&format!("x{id}_")), "{}: the reference deck still uses {}'s inner node in `{l}`", f.name, f.block);
            }
            // the rest of the fixture is still there
            for (pid, ..) in f.parts.iter().filter(|(pid, ..)| *pid != f.block) {
                assert!(base.lines().any(|l| l.split_whitespace().next().is_some_and(|w| w.eq_ignore_ascii_case(pid))), "{}: {pid} is missing from\n{base}", f.name);
            }
            n += 1;
        }
        assert!(n >= 6, "only {n} vendor fixtures checked");
    }

    /// D20: a fixture file that is nowhere says where it looked instead of an OS error for a relative path.
    #[test]
    fn a_missing_example_fixture_names_the_file_and_where_it_looked() {
        let e = fixture_file("examples/no/such-file.bsc").unwrap_err();
        assert!(e.contains("examples/no/such-file.bsc") && e.contains("not in the BetterSPICE repo"), "{e}");
        if let Some(root) = crate::repo_root() {
            assert_eq!(fixture_file("examples/power-management/tl494-buck-12v-to-5v.bsc").unwrap(), root.join("examples/power-management/tl494-buck-12v-to-5v.bsc"));
        }
    }
}
