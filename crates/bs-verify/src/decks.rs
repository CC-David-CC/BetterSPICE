//! The netlists `bspice verify` feeds ngspice, written out for other tools (tools/robustness runs the same decks
//! through ngspice and LTspice and compares them with the engine). One deck per analysis, in two settings: the
//! suite's (`reltol 1e-6` and the sidecar's options) and the defaults of each simulator (no options card).

use super::*;
use serde::Serialize;

#[derive(Serialize)]
pub struct DeckAnalysis {
    /// The analysis kind ([`AnalysisSpec::kind`]): `op`, `tran`, `ac`, `dc`, `noise`, `tf`, `four`, `sens`.
    pub kind: String,
    pub label: String,
    /// The analysis as in the sidecar (stop, maxStep, source, ...).
    pub spec: serde_json::Value,
    /// Deck with the suite's options card (reltol from the sidecar or 1e-6).
    pub deck_tight: String,
    /// Deck without any options card: every simulator at its own defaults.
    pub deck_default: String,
    /// Signal names to compare (ours), empty = every name in the map the engine also produced.
    pub signals: Vec<String>,
    pub error: Option<String>,
}

#[derive(Serialize)]
pub struct DeckSet {
    pub file: String,
    pub name: String,
    pub note: String,
    pub devices: Vec<String>,
    pub vendor: bool,
    /// Fraction of the signal range allowed in a transient (sidecar `tranTol`).
    pub tran_tol: f64,
    pub reltol: f64,
    /// Engine series name -> ngspice vector name, for every node and every current ngspice reports.
    pub map: std::collections::BTreeMap<String, String>,
    pub analyses: Vec<DeckAnalysis>,
}

/// Decks of every analysis of `bsc` (sidecar, or the automatic spec).
pub fn decks(bsc: &Path) -> Result<DeckSet, String> {
    let file = bsc.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/");
    let c = bs_engine::load_path(bsc).map_err(|d| format!("{file} does not load in bs-engine: {}", diags_text(&d)))?;
    let spec: Spec = match std::fs::read_to_string(spec_path(bsc)) {
        Ok(t) => serde_json::from_str(&t).map_err(|e| format!("{} is not a valid verify spec: {e}.", spec_path(bsc).display()))?,
        Err(_) => auto_spec(&c).map_err(|why| format!("skipped: {why}"))?,
    };
    let vend = has_vendor(&c);
    if vend {
        VENDOR.with(|v| *v.borrow_mut() = Some((bsc.parent().map(|p| p.to_path_buf()), vendor::default_library())));
    }
    let out = decks_of(&c, &spec, &file, vend);
    VENDOR.with(|v| *v.borrow_mut() = None);
    Ok(out)
}

fn decks_of(c: &Circuit, spec: &Spec, file: &str, vend: bool) -> DeckSet {
    let reltol = spec.reltol.unwrap_or(SUITE_RELTOL);
    EXTRA.with(|e| *e.borrow_mut() = spec.options.iter().map(|(k, v)| (k.clone(), *v)).collect());
    METHOD.with(|m| *m.borrow_mut() = spec.method.clone().filter(|m| !m.is_empty() && m != "trap"));
    let mut devs: Vec<String> = c.parts.iter().map(|p| p.kind.clone()).filter(|k| k != "gnd").collect();
    devs.sort();
    devs.dedup();
    // every name the engine may report, mapped the way verify maps it
    let mut cand: Vec<String> = (1..c.nets.len()).map(|n| format!("V({})", c.nets[n].name)).collect();
    for p in &c.parts {
        cand.push(format!("I({})", p.id));
        cand.push(format!("I({}.p1)", p.id));
        cand.push(format!("I({}.s1)", p.id));
        if p.kind == "xfmr_wdg" {
            for (name, _, _) in bs_engine::devices::xfmr_wdg::winding_start_sections(p) {
                cand.push(format!("I({}.{name})", p.id));
            }
        }
    }
    let map = cand.into_iter().filter_map(|n| ng_name(c, &n).map(|g| (n, g))).collect();
    let mut analyses = vec![];
    for a in &spec.analyses {
        let card: Result<String, String> = match a {
            AnalysisSpec::Op { .. } => Ok(".op".into()),
            AnalysisSpec::Tran { stop, max_step, .. } => Ok(format!(".tran {:e} {:e} 0 {:e}{}", max_step, stop, max_step, uic(c))),
            AnalysisSpec::Dc { source, start, stop, step, .. } => match c.part(source) {
                None => Err(format!("dc sweep source {source} is not in the circuit")),
                Some(p) => {
                    let letter = if p.kind.starts_with('i') { 'I' } else { 'V' };
                    Ok(format!(".dc {} {:e} {:e} {:e}", deck_elem(c, source, letter), start, stop, step))
                }
            },
            AnalysisSpec::Ac { fstart, fstop, ppd, .. } => Ok(format!(".ac dec {ppd} {fstart:e} {fstop:e}")),
            AnalysisSpec::Noise { output, source, fstart, fstop, ppd, .. } => {
                let (on, oref) = bs_engine::noise::split_output(output);
                let node = |n: &str| bs_engine::noise::net_index(c, n).map(|k| bs_engine::export::spice_net_name(c, k));
                match node(&on) {
                    None => Err(format!("noise output {output} is not a net of the circuit")),
                    Some(o) => {
                        let v = match oref.as_deref().filter(|r| *r != "0").and_then(node) {
                            Some(r) => format!("v({o},{r})"),
                            None => format!("v({o})"),
                        };
                        let letter = if c.part(source).map(|p| p.kind.starts_with('i')).unwrap_or(false) { 'I' } else { 'V' };
                        Ok(format!(".noise {v} {} dec {ppd} {fstart:e} {fstop:e}", deck_elem(c, source, letter)))
                    }
                }
            }
            AnalysisSpec::Tf { source, output } => tf_card(c, source, output),
            // a batch `.four` card carries only the frequency and the vector: `harmonics` / `grid` / `periods` are
            // `set nfreqs` / `set fourgridsize` / `set nperiods` in the `fourier` command verify runs, so this deck is
            // for tools that run the card itself, not a full copy of the comparison
            AnalysisSpec::Four { freq, output, .. } => ng_expr(c, output).map(|expr| format!(".four {freq:e} {expr}")),
            AnalysisSpec::Sens { output, .. } => sens_card(c, output),
        };
        let ac_src = match a {
            AnalysisSpec::Ac { source, .. } | AnalysisSpec::Noise { source, .. } => Some(source.as_str()),
            _ => None,
        };
        let opt = options_line(reltol);
        let (mut tight, mut dflt, mut err) = (String::new(), String::new(), None);
        match card {
            Err(e) => err = Some(e),
            Ok(card) => {
                match (deck(c, ac_src, &[&opt, &card]), deck(c, ac_src, &[&card])) {
                    (Ok(t), Ok(d)) => {
                        tight = t;
                        dflt = d;
                    }
                    (Err(e), _) | (_, Err(e)) => err = Some(format!("vendor export failed: {e}")),
                }
            }
        }
        analyses.push(DeckAnalysis {
            kind: a.kind().into(),
            label: a.label(),
            spec: serde_json::to_value(a).unwrap_or(serde_json::Value::Null),
            deck_tight: tight,
            deck_default: dflt,
            signals: if !a.signals().is_empty() { a.signals().to_vec() } else { spec.signals.clone() },
            error: err,
        });
    }
    DeckSet {
        file: file.to_string(),
        name: c.file.name.clone(),
        note: spec.note.clone(),
        devices: devs,
        vendor: vend,
        tran_tol: spec.tran_tol.unwrap_or(TRAN_FRAC),
        reltol,
        map,
        analyses,
    }
}
