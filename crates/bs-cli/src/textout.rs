//! Result text (pretty JSON, CSV) formatted on the Threads setting's cores. A long transient is tens of millions of
//! numbers, and turning them into text took longer than half the run itself (mppt-boost: 1.4 M points x 31 signals,
//! 1.5 s of float formatting for JSON, about 3 s for CSV). The text is built in pieces, side by side, and the pieces
//! come back in order: the bytes are identical to `serde_json::to_string_pretty` / the serial CSV writer.
use serde_json::Value;
use std::fmt::Write as _;

/// Below this many numbers a piece is formatted on the calling thread (a thread costs more than it saves).
const PAR_MIN: usize = 1 << 14;

fn scalar(v: &Value) -> bool {
    !matches!(v, Value::Array(_) | Value::Object(_))
}

/// Numbers and strings inside `v` (an estimate of its text size, to decide what is worth a thread).
fn weight(v: &Value) -> usize {
    match v {
        Value::Array(a) => a.iter().map(weight).sum::<usize>().max(1),
        Value::Object(m) => m.values().map(weight).sum::<usize>().max(1),
        _ => 1,
    }
}

fn pad(out: &mut String, depth: usize) {
    for _ in 0..depth {
        out.push_str("  ");
    }
}

fn one(out: &mut String, v: &Value) {
    // a scalar never fails to serialise
    out.push_str(&serde_json::to_string(v).unwrap_or_default());
}

/// `v` pretty-printed at `depth`, serially (exactly as serde_json's PrettyFormatter does).
fn emit(out: &mut String, v: &Value, depth: usize) {
    match v {
        Value::Array(a) if a.is_empty() => out.push_str("[]"),
        Value::Object(m) if m.is_empty() => out.push_str("{}"),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                out.push_str(if i == 0 { "\n" } else { ",\n" });
                pad(out, depth + 1);
                emit(out, x, depth + 1);
            }
            out.push('\n');
            pad(out, depth);
            out.push(']');
        }
        Value::Object(m) => {
            out.push('{');
            for (i, (k, x)) in m.iter().enumerate() {
                out.push_str(if i == 0 { "\n" } else { ",\n" });
                pad(out, depth + 1);
                out.push_str(&serde_json::to_string(k).unwrap_or_default());
                out.push_str(": ");
                emit(out, x, depth + 1);
            }
            out.push('\n');
            pad(out, depth);
            out.push('}');
        }
        _ => one(out, v),
    }
}

/// `v` pretty-printed at `depth` into `parts`, big arrays and objects split over threads.
fn emit_par(parts: &mut Vec<String>, v: &Value, depth: usize) {
    let w = weight(v);
    if w < PAR_MIN || bs_engine::threads::get() <= 1 {
        let mut s = String::new();
        emit(&mut s, v, depth);
        parts.push(s);
        return;
    }
    match v {
        Value::Array(a) if a.iter().all(scalar) => {
            // a long column of numbers: chunks of elements, each chunk with its separators
            let n = bs_engine::threads::get();
            let size = a.len().div_ceil(n * 4).max(1024);
            let chunks: Vec<(usize, &[Value])> = a.chunks(size).enumerate().map(|(k, c)| (k * size, c)).collect();
            parts.push("[".into());
            parts.extend(bs_engine::threads::map(&chunks, |(first, c)| {
                let mut s = String::with_capacity(c.len() * 24);
                for (i, x) in c.iter().enumerate() {
                    s.push_str(if first + i == 0 { "\n" } else { ",\n" });
                    pad(&mut s, depth + 1);
                    one(&mut s, x);
                }
                s
            }));
            let mut end = String::from("\n");
            pad(&mut end, depth);
            end.push(']');
            parts.push(end);
        }
        Value::Array(a) => {
            // series objects: one piece each, side by side
            parts.push("[".into());
            let items: Vec<(usize, &Value)> = a.iter().enumerate().collect();
            parts.extend(bs_engine::threads::map(&items, |(i, x)| {
                let mut s = String::from(if *i == 0 { "\n" } else { ",\n" });
                pad(&mut s, depth + 1);
                emit(&mut s, x, depth + 1);
                s
            }));
            let mut end = String::from("\n");
            pad(&mut end, depth);
            end.push(']');
            parts.push(end);
        }
        Value::Object(m) => {
            parts.push("{".into());
            for (i, (k, x)) in m.iter().enumerate() {
                let mut head = String::from(if i == 0 { "\n" } else { ",\n" });
                pad(&mut head, depth + 1);
                head.push_str(&serde_json::to_string(k).unwrap_or_default());
                head.push_str(": ");
                parts.push(head);
                emit_par(parts, x, depth + 1);
            }
            let mut end = String::from("\n");
            pad(&mut end, depth);
            end.push('}');
            parts.push(end);
        }
        _ => {
            let mut s = String::new();
            one(&mut s, v);
            parts.push(s);
        }
    }
}

/// `serde_json::to_string_pretty(v)` as pieces (concatenated: the same bytes), formatted side by side.
pub fn pretty_json_parts(v: &Value) -> Vec<String> {
    let mut parts = vec![];
    emit_par(&mut parts, v, 0);
    parts
}

/// One CSV field (RFC 4180): quoted when it holds a comma, quote or line break (net names like `V(N@13,36)` do),
/// with inner quotes doubled.
pub fn csv_field(s: &str) -> std::borrow::Cow<'_, str> {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\"")).into()
    } else {
        s.into()
    }
}

/// Rows `0..n` formatted by `row`, in chunks side by side when there are many cells.
fn rows_par(n: usize, cells_per_row: usize, row: impl Fn(&mut String, usize) + Sync) -> Vec<String> {
    let threads = bs_engine::threads::get();
    if n * cells_per_row.max(1) < PAR_MIN || threads <= 1 {
        let mut s = String::with_capacity(n * (cells_per_row + 1) * 12);
        (0..n).for_each(|i| row(&mut s, i));
        return vec![s];
    }
    let size = n.div_ceil(threads * 4).max(256);
    let ranges: Vec<(usize, usize)> = (0..n).step_by(size).map(|a| (a, (a + size).min(n))).collect();
    bs_engine::threads::map(&ranges, |&(a, b)| {
        let mut s = String::with_capacity((b - a) * (cells_per_row + 1) * 12);
        (a..b).for_each(|i| row(&mut s, i));
        s
    })
}

/// Waves (`t` + `series`) or AcResult (`f` + `series` mag/phase) as CSV pieces; None when `v` has no table.
pub fn csv_parts(v: &Value) -> Option<Vec<String>> {
    // a noise result: frequency, output and input noise densities, gain, then each part's output share
    if let (Some(f), Some(on)) = (v.get("f").and_then(|x| x.as_array()), v.get("onoise").and_then(|x| x.as_array())) {
        let inn = v.get("inoise").and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        let gain = v.get("gain").and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        let parts: Vec<&Value> = v.get("contribs").and_then(|x| x.as_array()).map(|a| a.iter().collect()).unwrap_or_default();
        let unit = v.get("input_unit").and_then(|x| x.as_str()).unwrap_or("V");
        let mut head = format!("frequency,onoise V/rtHz,inoise {unit}/rtHz,gain");
        for c in &parts {
            head.push(',');
            head.push_str(&csv_field(&format!("{} V/rtHz", c["part"].as_str().unwrap_or("?"))));
        }
        head.push('\n');
        let cell = |a: &[Value], i: usize| a.get(i).map(|x| x.to_string()).unwrap_or_else(|| "null".into());
        let mut out = vec![head];
        out.extend(rows_par(f.len(), 4 + parts.len(), |o, i| {
            let _ = write!(o, "{},{},{},{}", f[i], cell(on, i), cell(inn, i), cell(gain, i));
            for c in &parts {
                let _ = write!(o, ",{}", cell(c["density"].as_array().map(|a| a.as_slice()).unwrap_or(&[]), i));
            }
            o.push('\n');
        }));
        return Some(out);
    }
    // a loop-gain result: frequency, |T| in dB, phase, real and imaginary parts
    if let (Some(f), Some(m), Some(ph)) = (v.get("f").and_then(|x| x.as_array()), v.get("mag_db").and_then(|x| x.as_array()), v.get("phase_deg").and_then(|x| x.as_array())) {
        let re = v.get("re").and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        let im = v.get("im").and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        let cell = |a: &[Value], i: usize| a.get(i).map(|x| x.to_string()).unwrap_or_else(|| "null".into());
        let mut out = vec!["frequency,T dB,T phase deg,T re,T im
".to_string()];
        out.extend(rows_par(f.len(), 5, |o, i| {
            let _ = writeln!(o, "{},{},{},{},{}", f[i], cell(m, i), cell(ph, i), cell(re, i), cell(im, i));
        }));
        return Some(out);
    }
    let series = v.get("series")?.as_array()?;
    let mut head = String::new();
    if let Some(f) = v.get("f").and_then(|x| x.as_array()) {
        head.push_str("frequency");
        for s in series {
            let n = s["name"].as_str().unwrap_or("?");
            head.push_str(&format!(",{},{}", csv_field(&format!("{n} dB")), csv_field(&format!("{n} deg"))));
        }
        head.push('\n');
        let mut parts = vec![head];
        parts.extend(rows_par(f.len(), 2 * series.len(), |out, i| {
            out.push_str(&f[i].to_string());
            for s in series {
                let _ = write!(out, ",{},{}", s["mag_db"][i], s["phase_deg"][i]);
            }
            out.push('\n');
        }));
        return Some(parts);
    }
    let t = v.get("t")?.as_array()?;
    let xname = v.get("x_name").and_then(|x| x.as_str()).filter(|s| !s.is_empty()).unwrap_or("time");
    head.push_str(&csv_field(xname));
    for s in series {
        head.push(',');
        head.push_str(&csv_field(s["name"].as_str().unwrap_or("?")));
    }
    head.push('\n');
    // columns looked up once and numbers written in place (a lookup and a String per cell made a 1.7 M-cell
    // transient take 0.45 s longer than its JSON)
    let cols: Vec<&[Value]> = series.iter().map(|s| s["values"].as_array().map(|a| a.as_slice()).unwrap_or(&[])).collect();
    let mut parts = vec![head];
    parts.extend(rows_par(t.len(), cols.len() + 1, |out, i| {
        let _ = write!(out, "{}", t[i]);
        for c in &cols {
            match c.get(i) {
                Some(x) => {
                    let _ = write!(out, ",{x}");
                }
                None => out.push_str(",null"),
            }
        }
        out.push('\n');
    }));
    Some(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn big() -> Value {
        let n = 40_000;
        let t: Vec<f64> = (0..n).map(|i| i as f64 * 1e-7).collect();
        let s = |k: f64| -> Vec<Value> { (0..n).map(|i| if i % 997 == 0 { Value::Null } else { json!((i as f64 * k).sin() * 1e-3) }).collect() };
        json!({
            "analysis": "tran", "x_name": "time", "t": t, "diags": [], "empty": {},
            "series": [
                { "name": "V(N@1,2)", "unit": "V", "values": s(0.01) },
                { "name": "I(\"R1\")", "unit": "A", "values": s(0.3) },
                { "name": "V(x)", "unit": "V", "values": [] },
            ],
        })
    }

    #[test]
    fn json_pieces_equal_serde_pretty() {
        for v in [big(), json!({}), json!([]), json!({"a": [1, 2.5, "x"], "b": {"c": null}}), json!(1.5)] {
            assert_eq!(pretty_json_parts(&v).concat(), serde_json::to_string_pretty(&v).unwrap());
        }
    }

    #[test]
    fn csv_pieces_have_every_row_in_order() {
        let v = big();
        let csv = csv_parts(&v).unwrap().concat();
        let lines: Vec<&str> = csv.lines().collect();
        assert_eq!(lines.len(), 40_001);
        assert_eq!(lines[0], "time,\"V(N@1,2)\",\"I(\"\"R1\"\")\",V(x)");
        assert_eq!(lines[1], "0.0,null,null,null");
        assert!(lines[2].starts_with("1e-7,"), "{}", lines[2]);
        let ac = json!({"f": [1.0, 10.0], "series": [{"name": "V(o)", "mag_db": [0.0, -3.0], "phase_deg": [0.0, -45.0]}]});
        assert_eq!(csv_parts(&ac).unwrap().concat(), "frequency,V(o) dB,V(o) deg\n1.0,0.0,0.0\n10.0,-3.0,-45.0\n");
    }
}
