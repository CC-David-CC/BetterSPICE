//! A probe's names as signal names for the agent tools (get_waveform, measure): its own name (`probe.name`, set in the
//! app's Inspector or by double-clicking its tag) and its automatic one (`label`, "V OUT"), as the window's views show
//! them (ui/src/engine/probeName.ts). A headless run names its series by the engine (`V(OUT)`, `I(R1)`); a name that
//! is no series of the run but a probe's is read from the engine signal that probe reads.

use serde_json::Value;

/// For each probe of `doc` that reads one engine signal: the names it answers to (its own first, then the automatic
/// one) and that signal (`V(net)` of a voltage probe, `I(part)` of a two-pin part's current probe, `@M1[rpm]` of a
/// quantity probe: a part's readout, `"kind": "q"` with `part` and `q`). A difference probe (two points) or a pin of a
/// multi-pin part has no one signal and is left out.
pub fn probe_signals(doc: &Value) -> Vec<(Vec<String>, String)> {
    let probes = match doc.get("probes").and_then(|p| p.as_array()) {
        Some(p) if !p.is_empty() => p,
        _ => return vec![],
    };
    let circ = match bs_engine::circuit::parse_file(&doc.to_string()) {
        Ok(f) => bs_engine::circuit::netlist(f),
        Err(_) => return vec![],
    };
    let mut out = vec![];
    for p in probes {
        let mut names = vec![];
        if let Some(n) = p.get("name").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            names.push(n.to_string());
        }
        if let Some(l) = p.get("label").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            names.push(l.to_string());
        }
        if names.is_empty() {
            continue;
        }
        let kind = p.get("kind").and_then(|v| v.as_str()).unwrap_or(if p.get("part").is_some() && p.get("at").is_none() { "i" } else { "v" });
        let pt = |k: &str| -> Option<[i32; 2]> {
            let a = p.get(k)?.as_array()?;
            Some([a.first()?.as_i64()? as i32, a.get(1)?.as_i64()? as i32])
        };
        let sig = match kind {
            "i" => p.get("part").and_then(|v| v.as_str()).filter(|id| {
                let pins = doc["parts"].as_array().and_then(|ps| ps.iter().find(|q| q["id"].as_str() == Some(*id))).and_then(|q| q["pins"].as_array()).map(|a| a.len());
                pins == Some(2) && p.get("pin").and_then(|v| v.as_u64()).unwrap_or(0) == 0
            }).map(|id| format!("I({id})")),
            "v" => pt("at").and_then(|a| circ.net_at(a)).filter(|&n| n != 0).map(|n| format!("V({})", circ.net_name(n))),
            "q" => match (p.get("part").and_then(|v| v.as_str()), p.get("q").and_then(|v| v.as_str())) {
                (Some(id), Some(q)) if !id.is_empty() && !q.is_empty() => Some(bs_engine::readouts::signal(id, q)),
                _ => None,
            },
            _ => None,
        };
        if let Some(s) = sig {
            out.push((names, s));
        }
    }
    out
}

/// The engine signal a name stands for when `have` (the run's series names) has no series of that name but a probe of
/// `doc` is called so (its own name, then the automatic one; case does not matter). None: use the name as it is.
pub fn resolve(doc: Option<&Value>, have: &[String], name: &str) -> Option<String> {
    let n = name.trim();
    if n.is_empty() || have.iter().any(|h| h.eq_ignore_ascii_case(n)) {
        return None;
    }
    let list = probe_signals(doc?);
    let pick = list.iter().find(|(ns, _)| ns.first().is_some_and(|x| x == n))
        .or_else(|| list.iter().find(|(ns, _)| ns.iter().any(|x| x == n)))
        .or_else(|| list.iter().find(|(ns, _)| ns.iter().any(|x| x.eq_ignore_ascii_case(n))))?;
    have.iter().find(|h| h.eq_ignore_ascii_case(&pick.1)).cloned()
}

/// The series names of a stored run result.
pub fn series_names(result: &Value) -> Vec<String> {
    result.get("series").and_then(|s| s.as_array()).into_iter().flatten().filter_map(|s| s["name"].as_str().map(|x| x.to_string())).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rc() -> Value {
        json!({"bsc": 1, "name": "rc", "sim": {}, "parts": [
            {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 5.0}},
            {"id": "R1", "type": "res", "pins": [[0, 0], [8, 0]], "p": {"r": 1000.0}},
            {"id": "C1", "type": "cap", "pins": [[8, 0], [8, 4]], "p": {"c": 1e-6}},
            {"id": "G1", "type": "gnd", "pins": [[0, 4]]}],
            "wires": [[0, 4, 8, 4]], "labels": [{"name": "OUT", "at": [8, 0]}],
            "probes": [{"label": "V OUT", "kind": "v", "at": [8, 0], "name": "Output ripple"}, {"label": "I R1", "kind": "i", "part": "R1"}, {"label": "V top", "kind": "v", "at": [0, 0]},
                {"label": "rpm M1", "kind": "q", "part": "M1", "q": "rpm", "name": "Fan speed"}]})
    }

    #[test]
    fn a_probe_name_reads_its_engine_signal() {
        let d = rc();
        let have: Vec<String> = ["V(OUT)", "V(N@0,0)", "I(R1)", "I(V1)"].iter().map(|s| s.to_string()).collect();
        assert_eq!(resolve(Some(&d), &have, "Output ripple").as_deref(), Some("V(OUT)"));
        assert_eq!(resolve(Some(&d), &have, "output RIPPLE").as_deref(), Some("V(OUT)"));
        assert_eq!(resolve(Some(&d), &have, "V OUT").as_deref(), Some("V(OUT)"));
        assert_eq!(resolve(Some(&d), &have, "I R1").as_deref(), Some("I(R1)"));
        assert_eq!(resolve(Some(&d), &have, "V top").as_deref(), Some("V(N@0,0)"));
        // a quantity probe reads the part's readout signal
        let have2: Vec<String> = have.iter().cloned().chain(["@M1[rpm]".to_string()]).collect();
        assert_eq!(resolve(Some(&d), &have2, "rpm M1").as_deref(), Some("@M1[rpm]"));
        assert_eq!(resolve(Some(&d), &have2, "fan speed").as_deref(), Some("@M1[rpm]"));
        assert_eq!(resolve(Some(&d), &have2, "@m1[rpm]"), None);
        // a series of that name wins; an unknown name stays as it is
        assert_eq!(resolve(Some(&d), &have, "V(OUT)"), None);
        assert_eq!(resolve(Some(&d), &have, "nothing"), None);
        assert_eq!(resolve(None, &have, "Output ripple"), None);
    }
}
