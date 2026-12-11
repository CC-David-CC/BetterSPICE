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

// ------------------------------------------------------------------------------ result JSON text without a Value tree
//
// The CLI's result is the pretty JSON of `serde_json::to_value(result)` with an `"analysis"` key added. A
// `serde_json::Map` sorts its keys (it is a `BTreeMap`; the workspace does not turn on `preserve_order`), so that text has
// every object's keys alphabetically. These wrappers serialise the typed result with the fields in that same order, so
// `serde_json::to_string_pretty` writes the identical bytes while the numbers never enter a `Value` tree. A wrapper whose
// field list or skip rule differs from the tree would change the output: the tests below compare every one of them.

use bs_engine::{AcResult, AcSeries, Diag, OpResult, Series, Waves};
use serde::ser::{Serialize, SerializeSeq, SerializeStruct, Serializer};

/// [`Diag`] with its fields in the order the `Value` map prints them (`apply` is skipped when absent).
struct DiagText<'a>(&'a Diag);

impl Serialize for DiagText<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let d = self.0;
        let mut st = s.serialize_struct("Diag", 8)?;
        if let Some(a) = &d.apply {
            st.serialize_field("apply", a)?;
        }
        st.serialize_field("at", &d.at)?;
        st.serialize_field("code", &d.code)?;
        st.serialize_field("fix", &d.fix)?;
        st.serialize_field("message", &d.message)?;
        st.serialize_field("parts", &d.parts)?;
        st.serialize_field("severity", &d.severity)?;
        st.serialize_field("time", &d.time)?;
        st.end()
    }
}

/// A diag list: what `to_value(&[Diag])` gives, in the same order.
struct DiagsText<'a>(&'a [Diag]);

impl Serialize for DiagsText<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut seq = s.serialize_seq(Some(self.0.len()))?;
        for d in self.0 {
            seq.serialize_element(&DiagText(d))?;
        }
        seq.end()
    }
}

/// One `AcSeries`: `name` prints after `mag_db` in the sorted map, so it is written in that order.
struct AcSeriesText<'a>(&'a AcSeries);

impl Serialize for AcSeriesText<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let a = self.0;
        let mut st = s.serialize_struct("AcSeries", 3)?;
        st.serialize_field("mag_db", &a.mag_db)?;
        st.serialize_field("name", &a.name)?;
        st.serialize_field("phase_deg", &a.phase_deg)?;
        st.end()
    }
}

/// The operating point result (`analysis`, `diags`, `iters`, `method`, `net_names`, `node_v`, `part_ids`, `pin_i`,
/// `power`, and `readouts` only when it has rows, as the skip rule of `OpResult` says).
struct OpText<'a> {
    r: &'a OpResult,
    analysis: &'a str,
}

impl Serialize for OpText<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let r = self.r;
        let mut st = s.serialize_struct("OpResult", 10)?;
        st.serialize_field("analysis", self.analysis)?;
        st.serialize_field("diags", &DiagsText(&r.diags))?;
        st.serialize_field("iters", &r.iters)?;
        st.serialize_field("method", &r.method)?;
        st.serialize_field("net_names", &r.net_names)?;
        st.serialize_field("node_v", &r.node_v)?;
        st.serialize_field("part_ids", &r.part_ids)?;
        st.serialize_field("pin_i", &r.pin_i)?;
        st.serialize_field("power", &r.power)?;
        if !r.readouts.is_empty() {
            st.serialize_field("readouts", &r.readouts)?;
        }
        st.end()
    }
}

/// A transient or DC sweep result (`analysis`, `curves` when the transient carries waveform-math curves, `diags`,
/// `series`, `t`, `x_name`).
struct WavesText<'a> {
    w: &'a Waves,
    analysis: &'a str,
    curves: &'a [Value],
}

impl Serialize for WavesText<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let w = self.w;
        let mut st = s.serialize_struct("Waves", 6)?;
        st.serialize_field("analysis", self.analysis)?;
        if !self.curves.is_empty() {
            st.serialize_field("curves", self.curves)?;
        }
        st.serialize_field("diags", &DiagsText(&w.diags))?;
        st.serialize_field("series", &SeriesText(&w.series))?;
        st.serialize_field("t", &w.t)?;
        st.serialize_field("x_name", &w.x_name)?;
        st.end()
    }
}

/// The series of a [`Waves`] (`Series` declares `name`, `unit`, `values`, already the `Value` map's order).
struct SeriesText<'a>(&'a [Series]);

impl Serialize for SeriesText<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut seq = s.serialize_seq(Some(self.0.len()))?;
        for a in self.0 {
            seq.serialize_element(&SeriesOne(a))?;
        }
        seq.end()
    }
}

struct SeriesOne<'a>(&'a Series);

impl Serialize for SeriesOne<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let a = self.0;
        let mut st = s.serialize_struct("Series", 3)?;
        st.serialize_field("name", &a.name)?;
        st.serialize_field("unit", &a.unit)?;
        st.serialize_field("values", &a.values)?;
        st.end()
    }
}

/// An AC result (`analysis`, `diags`, `f`, `series`).
struct AcText<'a> {
    r: &'a AcResult,
    analysis: &'a str,
}

impl Serialize for AcText<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let r = self.r;
        let mut st = s.serialize_struct("AcResult", 4)?;
        st.serialize_field("analysis", self.analysis)?;
        st.serialize_field("diags", &DiagsText(&r.diags))?;
        st.serialize_field("f", &r.f)?;
        st.serialize_field("series", &AcSeriesList(&r.series))?;
        st.end()
    }
}

struct AcSeriesList<'a>(&'a [AcSeries]);

impl Serialize for AcSeriesList<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut seq = s.serialize_seq(Some(self.0.len()))?;
        for a in self.0 {
            seq.serialize_element(&AcSeriesText(a))?;
        }
        seq.end()
    }
}

/// One diagnostic as the CLI prints it on stderr (`{value}` of the `diags` array element): compact JSON, keys sorted.
pub fn diag_line(d: &Diag) -> String {
    serde_json::to_string(&DiagText(d)).unwrap_or_default()
}

/// The operating point result as the CLI writes it: the same bytes as `pretty_json_parts` of its `Value`, without the tree.
pub fn op_text(r: &OpResult, analysis: &str) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(&OpText { r, analysis })
}

/// A transient or DC sweep result as the CLI writes it (`curves`: the waveform-math curves, empty for a DC sweep).
pub fn waves_text(w: &Waves, analysis: &str, curves: &[Value]) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(&WavesText { w, analysis, curves })
}

/// An AC result as the CLI writes it.
pub fn ac_text(r: &AcResult, analysis: &str) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(&AcText { r, analysis })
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

    /// Every object key in the `Value` map's order, every skip rule and every number spelling (a NaN and an infinity
    /// become `null`, as `Value::from(f64)` does) in one result of each kind: the typed text is the tree's text.
    fn tree_text(v: &Value) -> String {
        pretty_json_parts(v).concat()
    }

    fn diag(sev: bs_engine::Severity) -> bs_engine::Diag {
        let mut d = bs_engine::Diag {
            severity: sev,
            code: "W_TEST".into(),
            message: "a \"quoted\" message with a \\ and a Δ".into(),
            fix: "Do the thing.".into(),
            parts: vec!["R1".into(), "R2".into()],
            at: vec![[1, 2], [-3, 4]],
            time: Some(1.25e-6),
            apply: None,
        };
        if sev == bs_engine::Severity::Warning {
            d.apply = Some(json!({"method": "gear", "maxStep": 2e-7}));
        } else {
            d.time = None;
            d.parts.clear();
            d.at.clear();
        }
        d
    }

    fn odd_op() -> OpResult {
        OpResult {
            node_v: vec![0.0, -0.0, 1.0 / 3.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 1e300, -1e-300],
            net_names: vec!["GND".into(), "N@1,2".into(), "V(\"x\")".into(), "Ω".into()],
            part_ids: vec!["R1".into(), "C\"2".into()],
            pin_i: vec![vec![1e-3, -1e-3], vec![], vec![f64::NAN, 0.0]],
            power: vec![1e-6, 0.0],
            iters: 7,
            method: "gmin".into(),
            diags: vec![diag(bs_engine::Severity::Warning), diag(bs_engine::Severity::Error)],
            readouts: vec![bs_engine::types::Readout { name: "rpm".into(), unit: "rpm".into(), value: 2987.5 }],
        }
    }

    #[test]
    fn result_json_text_is_the_value_tree_bytes() {
        // the operating point, with readouts, without them, and with a diag of each shape
        for r in [odd_op(), OpResult { readouts: vec![], diags: vec![], node_v: vec![], net_names: vec![], part_ids: vec![], pin_i: vec![], power: vec![], ..odd_op() }] {
            let mut v = serde_json::to_value(&r).unwrap();
            v["analysis"] = json!("op");
            assert_eq!(op_text(&r, "op").unwrap(), tree_text(&v));
            assert_eq!(op_text(&r, "op").unwrap(), serde_json::to_string_pretty(&v).unwrap());
            for (t, d) in v["diags"].as_array().into_iter().flatten().zip(&r.diags) {
                assert_eq!(diag_line(d), t.to_string(), "a diag's stderr line");
            }
            // the serde path the CLI used before, spelled out: to_value then insert (this is `sim::imp::ser`)
            let mut old = serde_json::to_value(&r).unwrap();
            if let Value::Object(m) = &mut old {
                m.insert("analysis".into(), Value::String("op".into()));
            }
            assert_eq!(op_text(&r, "op").unwrap(), tree_text(&old));
        }
        // a transient with and without waveform-math curves
        let w = Waves {
            t: vec![0.0, 1e-6, f64::NAN],
            series: vec![
                bs_engine::Series { name: "V(OUT)".into(), unit: "V".into(), values: vec![0.0, 1.0, f64::INFINITY] },
                bs_engine::Series { name: "I(\"R1\")".into(), unit: "A".into(), values: vec![] },
            ],
            x_name: "time".into(),
            diags: vec![diag(bs_engine::Severity::Warning)],
        };
        for curves in [vec![], vec![json!({"name": "db(V(OUT))", "xName": "time", "yName": "db", "xUnit": "s", "yUnit": "dB", "x": [0.0, 1.0], "y": [-300.0, 0.0]}), json!(1)]] {
            let mut v = serde_json::to_value(&w).unwrap();
            if let Value::Object(m) = &mut v {
                m.insert("analysis".into(), json!("tran"));
                if !curves.is_empty() {
                    m.insert("curves".into(), Value::Array(curves.clone()));
                }
            }
            assert_eq!(waves_text(&w, "tran", &curves).unwrap(), tree_text(&v));
        }
        // a DC sweep is a Waves with the source's name as the x axis
        let mut d = w.clone();
        d.x_name = "V1".into();
        d.diags.clear();
        let mut v = serde_json::to_value(&d).unwrap();
        v["analysis"] = json!("dc");
        assert_eq!(waves_text(&d, "dc", &[]).unwrap(), tree_text(&v));
        // an AC result: AcSeries declares name first, the Value map prints mag_db first
        let a = AcResult {
            f: vec![1.0, 10.0, 100.0],
            series: vec![
                bs_engine::AcSeries { name: "V(OUT)".into(), mag_db: vec![0.0, -3.0, f64::NAN], phase_deg: vec![0.0, -45.0, f64::INFINITY] },
                bs_engine::AcSeries { name: "V(IN)".into(), mag_db: vec![], phase_deg: vec![] },
            ],
            diags: vec![diag(bs_engine::Severity::Error)],
        };
        let mut v = serde_json::to_value(&a).unwrap();
        v["analysis"] = json!("ac");
        assert_eq!(ac_text(&a, "ac").unwrap(), tree_text(&v));
    }

    /// The writers on real results from the engine, not only on constructed ones: an RC run of each analysis gives the
    /// same text as its `Value` tree.
    #[test]
    fn result_json_text_of_real_runs_is_the_value_tree_bytes() {
        let c = bs_engine::load(
            r#"{"bsc":1,"name":"rc","parts":[
                {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
                {"id":"R1","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000}},
                {"id":"C1","type":"cap","pins":[[8,0],[0,4]],"p":{"c":1e-6}},
                {"id":"G1","type":"gnd","pins":[[0,4]]}],
                "wires":[[0,0,8,0],[8,4,0,4]],"labels":[]}"#,
        )
        .unwrap();
        let o = bs_engine::analysis::op(&c).unwrap();
        let mut v = serde_json::to_value(&o).unwrap();
        v["analysis"] = json!("op");
        assert_eq!(op_text(&o, "op").unwrap(), tree_text(&v));
        let t = bs_engine::analysis::tran(&c, 1e-3, 1e-5).unwrap();
        let mut v = serde_json::to_value(&t).unwrap();
        v["analysis"] = json!("tran");
        assert_eq!(waves_text(&t, "tran", &[]).unwrap(), tree_text(&v));
        let d = bs_engine::analysis::dc_sweep(&c, "V1", 0.0, 5.0, 0.5).unwrap();
        let mut v = serde_json::to_value(&d).unwrap();
        v["analysis"] = json!("dc");
        assert_eq!(waves_text(&d, "dc", &[]).unwrap(), tree_text(&v));
        let a = bs_engine::analysis::ac(&c, "V1", 1.0, 1e6, 10).unwrap();
        let mut v = serde_json::to_value(&a).unwrap();
        v["analysis"] = json!("ac");
        assert_eq!(ac_text(&a, "ac").unwrap(), tree_text(&v));
    }
}
