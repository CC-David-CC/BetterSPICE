//! In-process ngspice runs for the model benches (one simulator per process: the validation
//! harness runs many worker processes). Each run selects the compat mode (`ltpsa` for raw vendor
//! text, native for converted decks), enforces a timeout and maps ngspice's "netlist line no. N"
//! back to the deck line.

use std::collections::HashMap;
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// `ngbehavior=ltpsa`: LTspice + PSpice compatibility (raw vendor text).
    Ltpsa,
    /// No compat mode: the converter's ngspice-native output.
    Native,
}

/// Vectors of one analysis.
#[derive(Clone, Debug, Default)]
pub struct Plot {
    /// Scale (sweep / time / frequency), empty for `.op`.
    pub x: Vec<f64>,
    /// Real vectors, lower-case names (`v(out)`, `i(v1)` for `v1#branch`).
    pub v: HashMap<String, Vec<f64>>,
    /// Complex vectors for AC.
    pub c: HashMap<String, Vec<(f64, f64)>>,
    pub warnings: Vec<String>,
}

impl Plot {
    pub fn get(&self, name: &str) -> Option<&Vec<f64>> {
        self.v.get(&name.to_ascii_lowercase())
    }
    pub fn cget(&self, name: &str) -> Option<&Vec<(f64, f64)>> {
        self.c.get(&name.to_ascii_lowercase())
    }
    /// Reverse the point order (a DC sweep run from the other end, turned back).
    pub fn reverse(&mut self) {
        self.x.reverse();
        for v in self.v.values_mut() {
            v.reverse();
        }
        for v in self.c.values_mut() {
            v.reverse();
        }
    }
}

#[derive(Clone, Debug)]
pub struct NgFail {
    /// load | run | timeout | fatal | dll
    pub kind: &'static str,
    pub message: String,
    /// 1-based line of the loaded deck ngspice complained about.
    pub deck_line: Option<usize>,
    /// Every line number ngspice mentioned (in ltpsa mode the first can point past the deck because
    /// ngspice inserts its compatibility `.func` prelude).
    pub lines: Vec<usize>,
    /// ngspice became unusable in this process ("cannot recover"): the worker must restart.
    pub fatal: bool,
}

fn parse_line_no(s: &str) -> Option<usize> {
    let l = s.to_ascii_lowercase();
    for pat in ["netlist line no.", "error on line "] {
        if let Some(p) = l.find(pat) {
            if let Ok(n) = l[p + pat.len()..].trim_start().split(|c: char| !c.is_ascii_digit()).next().unwrap_or("").parse() {
                return Some(n);
            }
        }
    }
    None
}

fn fail_from(kind: &'static str, e: &bs_ngspice::NgError) -> NgFail {
    let fatal = e.log.iter().chain(std::iter::once(&e.message)).any(|l| l.contains("cannot recover"));
    let lines: Vec<usize> = e.log.iter().chain(std::iter::once(&e.message)).filter_map(|l| parse_line_no(l)).collect();
    let deck_line = lines.first().copied();
    let msg = e
        .log
        .iter()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.contains("cannot recover") && !l.is_empty())
        .collect::<Vec<_>>();
    let mut dedup: Vec<String> = vec![];
    for m in msg {
        if !dedup.contains(&m) {
            dedup.push(m);
        }
    }
    let message = if dedup.is_empty() { e.message.clone() } else { dedup.join(" | ") };
    NgFail { kind: if fatal && kind == "run" { "fatal" } else { kind }, message, deck_line, lines, fatal }
}

/// Load `lines` (title first; `.end` appended when missing) in `mode` and run its analysis.
pub fn run(lines: &[String], mode: Mode, timeout: Duration) -> Result<Plot, NgFail> {
    let ng = bs_ngspice::NgSpice::get(None).map_err(|e| NgFail { kind: "dll", message: e.to_string(), deck_line: None, lines: vec![], fatal: true })?;
    let mut s = ng.session();
    let mode_cmd = match mode {
        Mode::Ltpsa => "set ngbehavior=ltpsa",
        Mode::Native => "unset ngbehavior",
    };
    let _ = s.command(mode_cmd);
    s.load_netlist(lines).map_err(|e| fail_from("load", &e))?;
    s.bg_run().map_err(|e| fail_from("run", &e))?;
    if let Err(e) = s.wait(timeout) {
        if e.code == "NG_TIMEOUT" {
            let _ = s.halt();
            let _ = s.wait(Duration::from_secs(5));
            // a halted background run leaves ngspice's bg thread in a state where later runs can hang:
            // treat it as fatal so the worker process restarts
            return Err(NgFail { kind: "timeout", message: format!("ngspice did not finish within {:.0} s.", timeout.as_secs_f64()), deck_line: None, lines: vec![], fatal: true });
        }
        return Err(fail_from("run", &e));
    }
    let plot = s.current_plot();
    let names = s.vector_names(Some(&plot));
    if names.is_empty() || plot.to_ascii_lowercase().starts_with("const") {
        return Err(NgFail { kind: "run", message: "ngspice produced no result vectors (the analysis did not run).".into(), deck_line: None, lines: vec![], fatal: false });
    }
    let mut p = Plot::default();
    let lower_plot = plot.to_ascii_lowercase();
    let is_ac = lower_plot.starts_with("ac");
    let scale = names
        .iter()
        .find(|n| {
            let l = n.to_ascii_lowercase();
            l == "time" || l == "frequency" || l.ends_with("-sweep") || l == "temp-sweep"
        })
        .cloned();
    for raw in &names {
        let Ok(data) = s.vector_complex(&format!("{plot}.{raw}")) else { continue };
        let l = raw.to_ascii_lowercase();
        let key = if let Some(dev) = l.strip_suffix("#branch") {
            format!("i({dev})")
        } else if l.starts_with("v(") || l.starts_with("i(") || l.starts_with('@') {
            l.clone()
        } else {
            format!("v({l})")
        };
        if Some(raw) == scale.as_ref() {
            p.x = data.iter().map(|d| d.0).collect();
            continue;
        }
        if is_ac {
            p.c.insert(key, data);
        } else {
            p.v.insert(key, data.iter().map(|d| d.0).collect());
        }
    }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_numbers_are_parsed() {
        assert_eq!(parse_line_no("Error in netlist line no. 6, new internal line no. 5:"), Some(6));
        assert_eq!(parse_line_no("nothing"), None);
    }
}
