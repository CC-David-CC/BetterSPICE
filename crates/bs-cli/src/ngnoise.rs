//! ngspice `.noise` and `.pz` on a circuit's SPICE deck: the reference the engine's noise and pole-zero analyses are
//! checked against (crates/bs-cli/tests/noise_pz_ngspice.rs), and the run for circuits with vendor models (their
//! noise sources live in the vendor subcircuits, which only ngspice has).
//!
//! The results come back in the engine's shapes (bs_engine::noise::NoiseResult, bs_engine::pz::PzResult as JSON)
//! with `engine: "ngspice"`.
use crate::diag::DiagJson;
use serde_json::{json, Value};

/// One ngspice noise run: (frequencies, output density V/√Hz, input density, totals (out, in) V rms, per-device output
/// density V/√Hz by ngspice name (`r1`, `q1`, ...)).
#[derive(Clone, Debug, Default)]
pub struct NgNoise {
    pub f: Vec<f64>,
    pub onoise: Vec<f64>,
    pub inoise: Vec<f64>,
    pub onoise_total: f64,
    pub inoise_total: f64,
    pub devices: Vec<(String, Vec<f64>)>,
    /// Per-device integrated output noise, V rms (noise2 `onoise_total_<dev>`).
    pub device_totals: Vec<(String, f64)>,
}

fn ng_err(e: bs_ngspice::NgError) -> Vec<DiagJson> {
    vec![crate::ngspice::diag_from(&e)]
}

/// Load `deck` (without `.end`) plus `card` and run it in the foreground.
fn run_deck(deck: &str, cards: &[String]) -> Result<bs_ngspice::Session, Vec<DiagJson>> {
    let ng = bs_ngspice::NgSpice::get(None).map_err(ng_err)?;
    let mut s = ng.session();
    let mut lines: Vec<String> = deck.lines().map(|l| l.to_string()).filter(|l| !l.trim().eq_ignore_ascii_case(".end")).collect();
    lines.extend(cards.iter().cloned());
    lines.push(".end".into());
    s.load_netlist(&lines).map_err(ng_err)?;
    s.run().map_err(ng_err)?;
    Ok(s)
}

/// `.noise v(out[,ref]) <src> dec <ppd> <f1> <f2> 1` (the 1 keeps the per-device vectors).
pub fn ng_noise(deck: &str, out: &str, oref: Option<&str>, src_elem: &str, f1: f64, f2: f64, ppd: u32) -> Result<NgNoise, Vec<DiagJson>> {
    let v = match oref {
        Some(r) if r != "0" => format!("v({out},{r})"),
        _ => format!("v({out})"),
    };
    let s = run_deck(deck, &[".options noiseout".into(), format!(".noise {v} {src_elem} dec {ppd} {f1:e} {f2:e} 1")])?;
    let tot_plot = s.current_plot();
    let k: usize = tot_plot.trim_start_matches(|c: char| c.is_ascii_alphabetic()).parse().unwrap_or(2);
    let spec_plot = format!("noise{}", k.saturating_sub(1));
    let get = |plot: &str, name: &str| s.vector_complex(&format!("{plot}.{name}")).map(|v| v.into_iter().map(|(re, _)| re).collect::<Vec<f64>>());
    let mut r = NgNoise { f: get(&spec_plot, "frequency").map_err(ng_err)?, onoise: get(&spec_plot, "onoise_spectrum").map_err(ng_err)?, inoise: get(&spec_plot, "inoise_spectrum").map_err(ng_err)?, ..Default::default() };
    r.onoise_total = get(&tot_plot, "onoise_total").ok().and_then(|v| v.first().copied()).unwrap_or(f64::NAN);
    r.inoise_total = get(&tot_plot, "inoise_total").ok().and_then(|v| v.first().copied()).unwrap_or(f64::NAN);
    let mut names = s.vector_names(Some(&spec_plot));
    names.sort();
    for n in names {
        let low = n.to_ascii_lowercase();
        if let Some(dev) = low.strip_prefix("onoise_") {
            if dev != "spectrum" {
                if let Ok(v) = get(&spec_plot, &n) {
                    r.devices.push((dev.to_string(), v));
                }
            }
        }
    }
    let mut names = s.vector_names(Some(&tot_plot));
    names.sort();
    for n in names {
        let low = n.to_ascii_lowercase();
        if let Some(dev) = low.strip_prefix("onoise_total_") {
            if let Ok(v) = get(&tot_plot, &n) {
                r.device_totals.push((dev.to_string(), v.first().copied().unwrap_or(f64::NAN)));
            }
        }
    }
    // ngspice lists each device (`q1`) and each of its generators (`q1_ib`, `q1_1overf`): keep the devices
    let devs: Vec<String> = r.devices.iter().map(|d| d.0.clone()).collect();
    let is_gen = |n: &str| devs.iter().any(|d| d.len() < n.len() && n.starts_with(d.as_str()) && n.as_bytes()[d.len()] == b'_');
    r.devices.retain(|d| !is_gen(&d.0));
    r.device_totals.retain(|d| !is_gen(&d.0));
    Ok(r)
}

/// `.pz <in+> <in-> <out+> <out-> vol|cur pz`: (poles, zeros) as (re, im) rad/s, or ngspice's error.
pub fn ng_pz(deck: &str, inp: &str, inn: &str, outp: &str, outn: &str, cur: bool) -> Result<(Vec<(f64, f64)>, Vec<(f64, f64)>), Vec<DiagJson>> {
    let s = run_deck(deck, &[format!(".pz {inp} {inn} {outp} {outn} {} pz", if cur { "cur" } else { "vol" })])?;
    let plot = s.current_plot();
    let (mut poles, mut zeros) = (vec![], vec![]);
    let mut names = s.vector_names(Some(&plot));
    names.sort_by_key(|n| {
        let k: usize = n.trim_start_matches(|c: char| !c.is_ascii_digit()).trim_end_matches(')').parse().unwrap_or(0);
        (n.to_ascii_lowercase().starts_with("zero"), k)
    });
    for n in names {
        let low = n.to_ascii_lowercase();
        let v = s.vector_complex(&format!("{plot}.{n}")).map_err(ng_err)?;
        let Some(&(re, im)) = v.first() else { continue };
        if low.starts_with("pole") {
            poles.push((re, im));
        } else if low.starts_with("zero") {
            zeros.push((re, im));
        }
    }
    Ok((poles, zeros))
}

/// Noise of a circuit with vendor models: the accurate deck (bs_models) in ngspice, in the engine's result shape.
#[cfg(feature = "engine")]
pub fn accurate_noise(c: &bs_engine::Circuit, base: &std::path::Path, output: &str, source: &str, f1: f64, f2: f64, ppd: u32) -> Result<Value, Vec<DiagJson>> {
    let conv = crate::sim::conv_diags;
    let (deck, warns) = crate::models_cmd::bs_models::accurate::prepare_accurate_ac(c, base, Some(source)).map_err(conv)?;
    let names = bs_engine::export::spice_net_names(c);
    let (on, oref) = bs_engine::noise::split_output_in(c, output);
    let node = |n: &str| -> Result<String, Vec<DiagJson>> {
        bs_engine::noise::net_index(c, n).map(|k| names[k].clone()).ok_or_else(|| vec![DiagJson::error("E_PARAM", format!("There is no net {n} in the circuit for the noise output."), "Label the output net and name it, for example OUT.")])
    };
    let out = node(&on)?;
    let rf = match &oref {
        Some(r) => Some(node(r)?),
        None => None,
    };
    let si = c.part_index(source).ok_or_else(|| vec![DiagJson::error("E_PARAM", format!("Noise input source {source} is not in the circuit."), "Name the input source by its id, for example V1.")])?;
    let sid = bs_engine::export::spice_ids(c).swap_remove(si);
    let elem = bs_engine::export::elem(&sid, if c.parts[si].kind.starts_with('i') { 'I' } else { 'V' });
    let r = ng_noise(&deck, &out, rf.as_deref(), &elem, f1, f2, ppd)?;
    // per-device shares by part: an ngspice device name maps to the part that wrote it (x1.q3 -> X1 -> U1)
    let mut parts: Vec<(String, Vec<f64>, f64)> = vec![];
    for (dev, d) in &r.devices {
        // a device inside a vendor subcircuit is named through its instance (r.xu1.r3, or xu1.r3): the part is the X one
        let segs: Vec<&str> = dev.split('.').collect();
        let top = segs.iter().find(|x| x.starts_with('x')).copied().unwrap_or(segs[0]);
        let id = crate::models_cmd::bs_models::accurate::part_of_ngspice_name(c, top).unwrap_or_else(|| top.to_ascii_uppercase());
        let tot = r.device_totals.iter().find(|(n, _)| n == dev).map(|x| x.1).unwrap_or(0.0);
        match parts.iter_mut().find(|p| p.0 == id) {
            Some(p) => {
                for (a, b) in p.1.iter_mut().zip(d) {
                    *a = (*a * *a + b * b).sqrt();
                }
                p.2 = (p.2 * p.2 + tot * tot).sqrt();
            }
            None => parts.push((id, d.clone(), tot)),
        }
    }
    parts.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
    let gain: Vec<f64> = r.onoise.iter().zip(&r.inoise).map(|(o, i)| if *i > 0.0 { o / i } else { 0.0 }).collect();
    let kind_of = |id: &str| c.parts.iter().find(|p| p.id == id).map(|p| p.kind.clone()).unwrap_or_default();
    Ok(json!({
        "analysis": "noise", "engine": "ngspice",
        "f": r.f, "output": format!("V({})", c.nets[bs_engine::noise::net_index(c, &on).unwrap_or(0)].name), "source": source,
        "input_unit": if c.parts[si].kind.starts_with('i') { "A" } else { "V" },
        "onoise": r.onoise, "inoise": r.inoise, "gain": gain, "onoise_total": r.onoise_total, "inoise_total": r.inoise_total,
        "contribs": parts.iter().map(|(id, d, t)| json!({"part": id, "type": kind_of(id), "density": d, "total": t, "total_in": Value::Null, "sources": []})).collect::<Vec<_>>(),
        "noiseless": [], "diags": warns.into_iter().map(|d| serde_json::to_value(d).unwrap_or(Value::Null)).collect::<Vec<_>>(),
    }))
}

/// Pole-zero of a circuit with vendor models: ngspice `.pz` on the accurate deck, in the engine's result shape (no
/// self check: ngspice's Muller search gives no residual).
#[cfg(feature = "engine")]
pub fn accurate_pz(c: &bs_engine::Circuit, base: &std::path::Path, output: &str, source: &str) -> Result<Value, Vec<DiagJson>> {
    let conv = crate::sim::conv_diags;
    let (deck, warns) = crate::models_cmd::bs_models::accurate::prepare_accurate_ac(c, base, Some(source)).map_err(conv)?;
    let names = bs_engine::export::spice_net_names(c);
    let (on, oref) = bs_engine::noise::split_output_in(c, output);
    let idx = |n: &str| bs_engine::noise::net_index(c, n).ok_or_else(|| vec![DiagJson::error("E_PARAM", format!("There is no net {n} in the circuit for the pole-zero output."), "Label the output net and name it, for example OUT.")]);
    let (ko, kr) = (idx(&on)?, match &oref {
        Some(r) => idx(r)?,
        None => 0,
    });
    let si = c.part_index(source).ok_or_else(|| vec![DiagJson::error("E_PARAM", format!("Pole-zero input source {source} is not in the circuit."), "Name the input source by its id, for example V1.")])?;
    let p = &c.parts[si];
    let cur = p.kind.starts_with('i');
    // ngspice's input port: a current source drives from n- to n+ in SPICE (ours leaves +); the port is (+, -)
    let (pp, pn) = (names[p.nets[0]].clone(), names[p.nets[1]].clone());
    let (poles, zeros) = ng_pz(&deck, &pp, &pn, &names[ko], &names[kr], cur)?;
    let root = |(re, im): (f64, f64)| {
        let mag = (re * re + im * im).sqrt();
        let mut o = json!({"re": re, "im": im, "f": mag / (2.0 * std::f64::consts::PI)});
        if im != 0.0 {
            o["q"] = json!(if re != 0.0 { mag / (2.0 * re.abs()) } else { f64::INFINITY });
        }
        o
    };
    let oname = if kr == 0 { format!("V({})", c.nets[ko].name) } else { format!("V({},{})", c.nets[ko].name, c.nets[kr].name) };
    Ok(json!({
        "analysis": "pz", "engine": "ngspice", "output": oname, "source": source,
        "transfer": format!("{oname}/{}({source})", if cur { "I" } else { "V" }),
        "poles": poles.into_iter().map(root).collect::<Vec<_>>(), "zeros": zeros.into_iter().map(root).collect::<Vec<_>>(),
        "gain": Value::Null, "check": Value::Null,
        "diags": warns.into_iter().map(|d| serde_json::to_value(d).unwrap_or(Value::Null)).collect::<Vec<_>>(),
    }))
}
