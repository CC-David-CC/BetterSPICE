//! Import report: JSON for the UI / CLI and a short human summary.

use serde_json::{json, Value};

use crate::check::CheckResult;
use crate::diag::Diag;
use crate::emit::Built;
use crate::ir::Ir;
use crate::matcher::{Matched, Outcome};

pub fn build(ir: &Ir, ms: &[Matched], b: &Built, chk: &CheckResult, diags: &[Diag]) -> Value {
    let mut matched = Vec::new();
    let mut unmatched = Vec::new();
    let mut skipped = Vec::new();
    let (mut n_match, mut n_un, mut n_skip, mut n_dev) = (0usize, 0usize, 0usize, 0usize);
    let mut passives_unmatched = 0usize;
    for m in ms {
        let s = &ir.syms[m.comp.syms[0]];
        let sheet = ir.sheets[s.sheet].path.clone();
        match &m.outcome {
            Outcome::Devices(ds) => {
                n_match += 1;
                for d in ds {
                    n_dev += 1;
                    let pinmap: serde_json::Map<String, Value> = d.names.iter().zip(d.map.iter()).map(|(n, v)| (n.clone(), json!(v.iter().map(|&i| m.comp.pins[i].number.clone()).collect::<Vec<_>>().join(",")))).collect();
                    let mut o = json!({
                        "ref": d.id, "symbol": s.lib_id, "value": s.value, "sheet": sheet,
                        "type": d.ty, "variant": d.variant, "confidence": (d.confidence * 100.0).round() / 100.0,
                        "pinmap": pinmap, "rule": d.rule,
                    });
                    if let Some(mo) = d.p.get("model") {
                        o["model"] = mo.clone();
                    }
                    if let Some(l) = d.p.get("lib") {
                        o["lib"] = l.clone();
                    }
                    if !m.unused.is_empty() {
                        o["unusedPins"] = json!(m.unused);
                    }
                    if !m.notes.is_empty() {
                        o["notes"] = json!(m.notes);
                    }
                    matched.push(o);
                }
            }
            Outcome::Unmatched(_, why) | Outcome::UnmatchedUnits(_, why) => {
                let d = match &m.outcome {
                    Outcome::Unmatched(d, _) => d.clone(),
                    Outcome::UnmatchedUnits(ds, _) => {
                        let mut d = ds[0].clone();
                        d.names = ds.iter().flat_map(|x| x.names.clone()).collect();
                        d
                    }
                    _ => unreachable!(),
                };
                n_un += 1;
                let pre: String = m.comp.reference.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
                if matches!(pre.as_str(), "R" | "C" | "L") {
                    passives_unmatched += 1;
                }
                unmatched.push(json!({ "ref": m.comp.reference, "symbol": s.lib_id, "value": s.value, "sheet": sheet, "reason": format!("{why}: placed as a box ({} pins kept). Assign a model", d.names.len()), "pins": d.names.len() }));
            }
            Outcome::Skip(why) => {
                n_skip += 1;
                skipped.push(json!({ "ref": m.comp.reference, "symbol": s.lib_id, "reason": why }));
            }
        }
    }
    let total = n_match + n_un;
    // share of the components that need a model; with none (only skipped parts) there is no share: "0 matched (100%)" read wrong
    let pct = if total > 0 { Some((1000.0 * n_match as f64 / total as f64).round() / 10.0) } else { None };
    let pct_txt = match pct { Some(p) => format!("{p}%"), None => "none needs a model".to_string() };
    // errors and warnings in their own lists, so the summary's counts and the report's sections agree
    let errors: Vec<Value> = diags.iter().filter(|d| d.is_error()).map(|d| serde_json::to_value(d).unwrap_or(Value::Null)).collect();
    let warnings: Vec<Value> = diags.iter().filter(|d| !d.is_error()).map(|d| serde_json::to_value(d).unwrap_or(Value::Null)).collect();
    let summary = format!(
        "{}: {} components, {} matched ({pct_txt}), {} as boxes, {} skipped. {} parts, {} nets, {} sheet(s), {}{}.",
        ir.file,
        n_match + n_un + n_skip,
        n_match,
        n_un,
        n_skip,
        n_dev,
        chk.nets_source,
        ir.sheets.len(),
        tally(warnings.len(), errors.len()),
        if chk.repaired > 0 { format!(", {} connections joined with ~ labels", chk.repaired) } else { String::new() }
    );
    json!({
        "summary": summary,
        "file": ir.file,
        "format": ir.format,
        "sheets": ir.sheets.iter().map(|s| s.path.clone()).collect::<Vec<_>>(),
        "gridMm": b.grid as f64 / ir.iu_per_mm,
        "components": n_match + n_un + n_skip,
        "matchedCount": n_match,
        "unmatchedCount": n_un,
        "skippedCount": n_skip,
        "matchedPercent": pct,
        "unmatchedPassives": passives_unmatched,
        "parts": n_dev,
        "nets": { "source": chk.nets_source, "bsc": chk.nets_bsc, "pinsChecked": chk.pins, "rejoined": chk.repaired, "merged": chk.merged },
        "addedSupplies": b.added_supplies,
        "matched": matched,
        "unmatched": unmatched,
        "skipped": skipped,
        "errors": errors,
        "warnings": warnings,
    })
}

/// "2 warnings, 1 error" (the summary's counts).
pub fn tally(warnings: usize, errors: usize) -> String {
    let n = |k: usize, w: &str| format!("{k} {w}{}", if k == 1 { "" } else { "s" });
    format!("{}, {}", n(warnings, "warning"), n(errors, "error"))
}

/// Human summary (CLI): the summary line plus unmatched parts and errors.
pub fn text(r: &Value) -> String {
    let mut s = String::new();
    s.push_str(r["summary"].as_str().unwrap_or(""));
    s.push('\n');
    if let Some(u) = r["unmatched"].as_array() {
        if !u.is_empty() {
            s.push_str("Not recognised (placed as boxes):\n");
            for x in u.iter().take(40) {
                s.push_str(&format!("  {} {} ({})\n", x["ref"].as_str().unwrap_or(""), x["value"].as_str().unwrap_or(""), x["symbol"].as_str().unwrap_or("")));
            }
            if u.len() > 40 {
                s.push_str(&format!("  ... and {} more\n", u.len() - 40));
            }
        }
    }
    if let Some(w) = r["errors"].as_array() {
        for x in w {
            s.push_str(&format!("ERROR {}: {} {}\n", x["code"].as_str().unwrap_or(""), x["message"].as_str().unwrap_or(""), x["fix"].as_str().unwrap_or("")));
        }
    }
    if let Some(a) = r["addedSupplies"].as_array() {
        for x in a {
            s.push_str(&format!("Added supply: {}\n", x.as_str().unwrap_or("")));
        }
    }
    s
}

#[cfg(test)]
mod tests {
    #[test]
    fn tally_counts_in_words() {
        assert_eq!(super::tally(0, 1), "0 warnings, 1 error");
        assert_eq!(super::tally(1, 2), "1 warning, 2 errors");
    }
}
