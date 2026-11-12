//! ngspice side of `bspice verify` / vendor-model runs, with results in engine shapes.
//!
//! `run_ngspice(netlist, analysis)` is the one call the verification agent needs: it runs the netlist
//! string in ngspice and returns every vector as plain arrays; ngspice's error text is carried
//! verbatim in the Diag message.
use crate::diag::DiagJson;
pub use bs_ngspice::{NgSeries, NgWaves};

/// ngspice error -> Diag. `message` quotes ngspice verbatim; `fix` says what to do.
pub fn diag_from(e: &bs_ngspice::NgError) -> DiagJson {
    let code = match e.code {
        "NG_DLL_MISSING" | "NG_DLL_LOAD" | "NG_SYMBOL" | "NG_INIT" => "E_NGSPICE_MISSING",
        _ => "E_NGSPICE",
    };
    // message = ngspice's reasons verbatim (with the line after "Error on line N :"); the full log follows
    let verbatim = if e.log.is_empty() { e.message.clone() } else { format!("{} | ngspice log: {}", e.message, e.log.join(" | ")) };
    DiagJson::error(code, verbatim, e.fix.clone())
}

/// Run a netlist string in ngspice. `analysis`: `None` if the netlist has its own analysis card,
/// else a card like `.op`, `.tran 1u 5m`, `.ac dec 20 1 1meg`, `.dc V1 0 5 0.1`.
pub fn run_ngspice(netlist: &str, analysis: Option<&str>) -> Result<NgWaves, Vec<DiagJson>> {
    bs_ngspice::run_ngspice(netlist, analysis).map_err(|e| vec![diag_from(&e)])
}

#[cfg(feature = "engine")]
mod conv {
    use super::*;
    use bs_engine::{AcResult, AcSeries, Series, Waves};

    /// tran / dc / op results in the engine's `Waves` shape (op: one point, `t` empty).
    /// Series names: `V(<NODE>)`, `I(<VSOURCE>)` in upper case.
    /// [`to_waves`] that moves the columns instead of copying them (a run of gigabytes is held once).
    pub fn into_waves(w: NgWaves) -> Waves {
        Waves {
            t: w.x,
            x_name: if w.x_name == "time" { "time".into() } else { w.x_name },
            series: w.series.into_iter().map(|s| Series { name: s.name, unit: s.unit, values: s.values }).collect(),
            diags: vec![],
        }
    }

    pub fn to_waves(w: &NgWaves) -> Waves {
        Waves {
            t: w.x.clone(),
            x_name: if w.x_name == "time" { "time".into() } else { w.x_name.clone() },
            series: w.series.iter().map(|s| Series { name: s.name.clone(), unit: s.unit.clone(), values: s.values.clone() }).collect(),
            diags: vec![],
        }
    }

    /// AC results in the engine's `AcResult` shape (dB magnitude, degrees).
    pub fn to_ac(w: &NgWaves) -> AcResult {
        AcResult {
            f: w.x.clone(),
            series: w
                .series
                .iter()
                .map(|s| {
                    let im = s.imag.clone().unwrap_or_else(|| vec![0.0; s.values.len()]);
                    let (mut mag_db, mut phase_deg) = (vec![], vec![]);
                    for (re, im) in s.values.iter().zip(im.iter()) {
                        mag_db.push(20.0 * (re * re + im * im).sqrt().max(1e-300).log10());
                        phase_deg.push(im.atan2(*re).to_degrees());
                    }
                    AcSeries { name: s.name.clone(), mag_db, phase_deg }
                })
                .collect(),
            diags: vec![],
        }
    }
}
#[cfg(feature = "engine")]
pub use conv::{into_waves, to_ac, to_waves};
