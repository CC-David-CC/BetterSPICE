//! The circuit temperature (`sim.temp`, degC): one setting for the whole circuit, as ngspice's `.temp`.
//!
//! A file without `sim.temp` runs exactly as before: every part at its own default (27 degC for the SPICE semiconductors
//! and resistor temperature coefficients, ngspice's default; 25 degC for references, regulators and op-amp drift, which
//! their datasheets give at 25 degC). With `sim.temp` set, [`apply`] gives every part whose model depends on
//! temperature that temperature, unless the part sets its own:
//!
//! - `temp` on the SPICE semiconductors (diode, LED, BJT, MOSFET, JFET, IGBT): ngspice's instance `temp`; a part with
//!   `dtemp` runs at `sim.temp + dtemp`, as in ngspice where `dtemp` is added to the circuit temperature;
//! - `temp` on every other part whose model reads it (R, C and L with `tc1` / `tc2`, an inductor's `dcr_tc`, op-amp and
//!   comparator offset drift `vos_tc`, voltage references and regulators `tc` / `tc2` / `vt_curve`, solar cells, relay
//!   coils with `tc_coil`, wire segments and transformer windings);
//! - `t_amb` on the parts with a thermal node (thermistors NTC / PTC / RTD, polyfuses, thermal fuses), whose ambient
//!   defaults to the circuit temperature.
//!
//! The ngspice netlist carries `.temp` as well (export.rs), so vendor models follow the same temperature.
//! Thermal noise of resistive parts is taken at the circuit temperature too (noise.rs).

use serde_json::{Map, Value};

use crate::circuit::{BscFile, Circuit, Part};
use crate::diag::Diag;

/// Kelvin at 0 degC.
pub const CTOK: f64 = 273.15;
/// The lowest and highest circuit temperature accepted (degC).
pub const RANGE: (f64, f64) = (-273.0, 1000.0);

/// Parts whose model reads `temp` through the SPICE parameter reader (semi.rs `Params`), which `track_reads` does not see.
const SPICE_SEMIS: &[&str] = &["diode", "led", "npn", "pnp", "nmos", "pmos", "njf", "pjf", "igbt"];

/// `sim.temp` as a number (a number or a value text such as "85" or "-40"); None when absent or empty.
pub fn raw(file: &BscFile) -> Option<Result<f64, String>> {
    let v = file.sim.extra.get("temp")?;
    match v {
        Value::Null => None,
        Value::Number(n) => Some(n.as_f64().ok_or_else(|| n.to_string())),
        Value::String(s) if s.trim().is_empty() => None,
        Value::String(s) => Some(crate::params::parse_value(s).ok_or_else(|| s.clone())),
        other => Some(Err(other.to_string())),
    }
}

/// The circuit temperature in degC when the file sets a usable one.
pub fn circuit_temp(file: &BscFile) -> Option<f64> {
    match raw(file)? {
        Ok(t) if t.is_finite() && t >= RANGE.0 && t <= RANGE.1 => Some(t),
        _ => None,
    }
}

/// A `sim.temp` the engine cannot use: a warning naming the value and what to write instead (the run uses the
/// parts' own defaults, as without the setting).
pub fn check(file: &BscFile) -> Option<Diag> {
    let t = raw(file)?;
    let bad = match t {
        Ok(t) if t.is_finite() && t >= RANGE.0 && t <= RANGE.1 => return None,
        Ok(t) => format!("{t}"),
        Err(s) => s,
    };
    Some(Diag::warning(
        "W_TEMP",
        format!("The circuit temperature \"{bad}\" is not a temperature from {} °C to {} °C, so every part runs at its own default (27 °C for diodes and transistors).", RANGE.0, RANGE.1),
        "Set the circuit temperature to a number of degrees Celsius, for example 25 or -40, or clear it.".to_string(),
    ))
}

/// The keys among `temp` and `t_amb` the part's model reads (built once with `track_reads`; a SPICE semiconductor
/// reads `temp` through its own parameter reader).
fn reads(part: &Part) -> (bool, bool) {
    let q = part.clone();
    let read = crate::circuit::track_reads(move || {
        let _ = crate::devices::build(&q);
    });
    (read.contains("temp") || SPICE_SEMIS.contains(&part.kind.as_str()), read.contains("t_amb"))
}

fn set(p: &Map<String, Value>, key: &str) -> bool {
    matches!(p.get(key), Some(v) if !v.is_null() && v.as_str().is_none_or(|s| !s.trim().is_empty()))
}

fn num(p: &Map<String, Value>, key: &str) -> Option<f64> {
    match p.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => crate::params::parse_value(s),
        _ => None,
    }
}

/// Give every part whose model depends on temperature the circuit temperature (module docs). Nothing changes for a
/// file without a usable `sim.temp`.
/// Runs on the netlisted circuit (sheets flattened), before the devices are built (lib.rs `parse`, `from_file`).
pub fn apply(c: &mut Circuit) {
    let Some(t) = circuit_temp(&c.file) else { return };
    for part in &mut c.parts {
        apply_part(part, t);
    }
}

/// One part at circuit temperature `t` (degC): see [`apply`].
pub fn apply_part(part: &mut Part, t: f64) {
    if part.kind == "gnd" || part.kind == "subckt" {
        return;
    }
    let (has_t, has_amb) = (set(&part.p, "temp"), set(&part.p, "t_amb"));
    if has_t && has_amb {
        return;
    }
    let (reads_t, reads_amb) = reads(part);
    if !has_t && reads_t {
        let semi = SPICE_SEMIS.contains(&part.kind.as_str());
        let dt = if semi { num(&part.p, "dtemp").filter(|d| d.is_finite()).unwrap_or(0.0) } else { 0.0 };
        if semi {
            part.p.remove("dtemp");
        }
        part.p.insert("temp".into(), Value::from(t + dt));
    }
    if !has_amb && reads_amb {
        part.p.insert("t_amb".into(), Value::from(t));
    }
}

/// The circuit at another circuit temperature `t` (degC): the parts take `t` as [`apply`] gives it, from their own
/// settings as written in the file (a temperature step, the report's corners). Parts that set their own keep it.
pub fn at(c: &Circuit, t: f64) -> Circuit {
    let mut out = c.clone();
    // the parts are edited below: the load-time check verdict no longer covers this copy, so an analysis runs the checks
    // on it as it always did (they are structural and cheap; this is the temperature-sweep path, not a plain run)
    out.checked = false;
    out.file.sim.extra.insert("temp".into(), Value::from(t));
    for part in &mut out.parts {
        // the part's keys as the file has them (what `apply` added for the previous temperature goes)
        if let Some(def) = c.file.parts.iter().find(|d| d.id == part.id) {
            for k in ["temp", "dtemp", "t_amb"] {
                match def.p.get(k) {
                    Some(v) => {
                        part.p.insert(k.into(), v.clone());
                    }
                    None => {
                        part.p.remove(k);
                    }
                }
            }
        }
    }
    apply(&mut out);
    out
}

/// The temperature (K) of a resistive part's thermal noise: its own `temp` when it sets one, else the circuit
/// temperature, else ngspice's default 27 degC.
pub fn noise_kelvin(part: &Part, file: &BscFile) -> f64 {
    if part.p.contains_key("temp") {
        let t = part.num("temp", 27.0);
        if t.is_finite() {
            return t + CTOK;
        }
    }
    circuit_temp(file).map(|t| t + CTOK).unwrap_or(crate::noise::T_NOM)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(temp: Value, parts: Value) -> BscFile {
        serde_json::from_value(serde_json::json!({"bsc": 1, "name": "t", "sim": {"temp": temp}, "parts": parts})).unwrap()
    }
    fn circuit(f: BscFile) -> Circuit {
        let mut c = crate::circuit::netlist(f);
        apply(&mut c);
        c
    }

    #[test]
    fn reads_number_and_text_and_refuses_nonsense() {
        assert_eq!(circuit_temp(&file(Value::from(85), Value::Array(vec![]))), Some(85.0));
        assert_eq!(circuit_temp(&file(Value::from("-40"), Value::Array(vec![]))), Some(-40.0));
        assert_eq!(circuit_temp(&file(Value::from(""), Value::Array(vec![]))), None);
        let f = file(Value::from(-500), Value::Array(vec![]));
        assert_eq!(circuit_temp(&f), None);
        assert!(check(&f).is_some());
        assert!(check(&file(Value::from("hot"), Value::Array(vec![]))).is_some());
    }

    #[test]
    fn gives_the_temperature_to_the_parts_that_use_it() {
        let f = file(
            Value::from(85),
            serde_json::json!([
                {"id": "D1", "type": "diode", "pins": [[0, 0], [0, 4]]},
                {"id": "D2", "type": "diode", "pins": [[0, 0], [0, 4]], "p": {"dtemp": 10}},
                {"id": "Q1", "type": "npn", "pins": [[0, 0], [0, 4], [0, 8]], "p": {"temp": 0}},
                {"id": "R1", "type": "res", "pins": [[0, 0], [0, 4]], "p": {"r": 1000}},
                {"id": "R2", "type": "res", "pins": [[0, 0], [0, 4]], "p": {"r": 1000, "tc1": 0.001}},
                {"id": "TH1", "type": "ntc", "pins": [[0, 0], [0, 4]]},
                {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]]}
            ]),
        );
        let c = circuit(f);
        let p = |id: &str| c.parts.iter().find(|x| x.id == id).unwrap().p.clone();
        assert_eq!(p("D1")["temp"], 85.0);
        assert_eq!(p("D2")["temp"], 95.0);
        assert!(!p("D2").contains_key("dtemp"));
        assert_eq!(p("Q1")["temp"], 0, "a part's own temperature stays");
        assert!(!p("R1").contains_key("temp"), "a resistor without a tempco does not depend on temperature");
        assert_eq!(p("R2")["temp"], 85.0);
        assert_eq!(p("TH1")["t_amb"], 85.0);
        assert!(!p("V1").contains_key("temp"));
    }

    #[test]
    fn at_moves_the_parts_that_follow_and_keeps_the_ones_that_set_their_own() {
        let c = circuit(file(
            Value::from(85),
            serde_json::json!([
                {"id": "D1", "type": "diode", "pins": [[0, 0], [0, 4]], "p": {"dtemp": 5}},
                {"id": "D2", "type": "diode", "pins": [[0, 0], [0, 4]], "p": {"temp": 10}}
            ]),
        ));
        let cold = at(&c, -40.0);
        assert_eq!(cold.parts[0].p["temp"], -35.0);
        assert_eq!(cold.parts[1].p["temp"], 10);
        assert_eq!(circuit_temp(&cold.file), Some(-40.0));
    }

    #[test]
    fn no_setting_no_change() {
        let c = circuit(file(Value::Null, serde_json::json!([{"id": "D1", "type": "diode", "pins": [[0, 0], [0, 4]]}])));
        assert!(!c.parts[0].p.contains_key("temp"));
    }
}
