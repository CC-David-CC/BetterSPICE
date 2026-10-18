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
        }
    }
    pub fn unit(&self) -> &'static str {
        let current = match self {
            Metric::Mean { sig, .. } | Metric::Pp { sig, .. } | Metric::DcAt { sig, .. } => sig.starts_with("I("),
            _ => false,
        };
        if current {
            return "A";
        }
        match self {
            Metric::AcDb { .. } => "dB",
            Metric::F3db { .. } | Metric::Freq { .. } => "Hz",
            Metric::Slew { .. } => "V/s",
            Metric::Delay { .. } => "s",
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

pub fn run_fixture(lib: Option<&Path>, f: &Fixture) -> ApproxResult {
    let mut r = ApproxResult { name: f.name.into(), device: f.device.into(), note: f.note.into(), ..Default::default() };
    let c = match bs_engine::load(&bsc(f.parts)) {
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
                            let base = bs_engine::export::to_spice_ac(&c, if f.analysis.starts_with(".ac") { Some(f.ac_source) } else { None });
                            let base: String = base
                                .lines()
                                .filter(|l| !l.trim_start().starts_with(&format!("* {} ", f.block)))
                                .map(|l| format!("{l}\n"))
                                .collect();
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
                ("U1", "opamp:5pin", &["IN", "INN", "OUT", "VCC", "VEE"], r#"{"gain":1e5,"gbw":1e6,"slew":5e5}"#),
                ("R1", "res", &["INN", "0"], r#"{"r":10000}"#),
                ("R2", "res", &["INN", "OUT"], r#"{"r":100000}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
            reference: Reference::Vendor { file: "Operational Amplifier/Lm358.mod", model: "LM358/NS", instance: "XU1 IN INN VCC VEE OUT LM358/NS" },
            analysis: ".ac dec 20 10 1e7",
            ac_source: "V1",
            metrics: vec![AcDb { sig: "V(OUT)", f: 100.0 }, F3db { sig: "V(OUT)", f_ref: 100.0 }],
            note: "Our op-amp with LM358 datasheet numbers (100 dB, GBW 1 MHz, 0.5 V/us) against National's LM358 macromodel.",
        },
        Fixture {
            name: "op-amp macromodel vs LM358/NS: follower slew, 10 V step",
            device: "opamp",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":15}"#),
                ("VEE", "vdc", &["0", "VEE"], r#"{"v":15}"#),
                ("V1", "vpulse", &["IN", "0"], r#"{"v1":-5,"v2":5,"delay":5e-6,"rise":1e-8,"fall":1e-8,"width":5e-5,"period":1e-4}"#),
                ("U1", "opamp:5pin", &["IN", "OUT", "OUT", "VCC", "VEE"], r#"{"gain":1e5,"gbw":1e6,"slew":5e5}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":10000}"#),
            ],
            block: "U1",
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
                ("U1", "opamp:5pin", &["0", "INN", "OUT", "VCC", "VEE"], r#"{"gain":2e5,"gbw":3e6,"slew":1.3e7}"#),
                ("RL", "res", &["OUT", "0"], r#"{"r":2000}"#),
            ],
            block: "U1",
            reference: Reference::Vendor { file: "Operational Amplifier/Tl072.mod", model: "TL072", instance: "XU1 0 INN VCC VEE OUT TL072" },
            analysis: ".tran 2n 20u",
            ac_source: "",
            metrics: vec![Mean { sig: "V(OUT)", t0: 8e-6, t1: 1.1e-5 }, Slew { sig: "V(OUT)", t0: 2e-6 }],
            note: "TL072 datasheet numbers (GBW 3 MHz, 13 V/us).",
        },
        Fixture {
            name: "comparator vs LM393: trip delay into 5 k pull-up",
            device: "comparator",
            parts: &[
                ("VCC", "vdc", &["VCC", "0"], r#"{"v":5}"#),
                ("VIN", "vpulse", &["INP", "0"], r#"{"v1":2.4,"v2":2.6,"delay":1e-5,"rise":1e-9,"fall":1e-9,"width":2e-5,"period":4e-5}"#),
                ("VREF", "vdc", &["INN", "0"], r#"{"v":2.5}"#),
                ("U1", "comparator", &["INP", "INN", "OUT", "VCC", "0"], r#"{"tpd":1.3e-6,"opendrain":1}"#),
                ("RP", "res", &["OUT", "VCC"], r#"{"r":5000}"#),
            ],
            block: "U1",
            reference: Reference::Vendor { file: "uncategorized/Bordodynovs Electronics Lib/sub/Occomp.lib", model: "LM393", instance: "XU1 INP INN VCC 0 OUT LM393" },
            analysis: ".tran 10n 60u",
            ac_source: "",
            metrics: vec![Delay { sig: "V(OUT)", t0: 3e-5, level: 2.5, falling: true }, Mean { sig: "V(OUT)", t0: 1.5e-5, t1: 2.9e-5 }],
            note: "Output low after the input falls below the reference at 30 us; datasheet response time 1.3 us.",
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
            reference: Reference::Vendor { file: "uncategorized/Bordodynovs Electronics Lib/sub/Sborka.lib", model: "TL431AS", instance: "XU1 K 0 R TL431AS" },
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
            note: "Averaged block (vset, efficiency, triangle ripple) against a real switching stage with the same L, C and load; the reference duty is set open-loop for 5 V.",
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
            reference: Reference::Analytic(&[1.0 / (0.693 * (1000.0 + 2.0 * 10000.0) * 1e-8), (1000.0 + 10000.0) / (1000.0 + 2.0 * 10000.0)], "f = 1 / (ln2 (RA + 2 RB) C), duty = (RA + RB) / (RA + 2 RB)"),
            analysis: ".tran 100n 3m",
            ac_source: "",
            metrics: vec![Freq { sig: "V(OUT)", t0: 1e-3, t1: 3e-3 }, Duty { sig: "V(OUT)", t0: 1e-3, t1: 3e-3 }],
            note: "NE555 vendor model in the library uses LTspice-only A-devices; the closed form is the reference.",
        },
    ]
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
