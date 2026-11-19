//! The circuit temperature (`sim.temp`, temperature.rs) against hand calculations with the SPICE temperature equations
//! (ngspice diotemp.c / bjttemp.c, the resistor's tc1 / tc2) and datasheet tempcos. The same circuits were compared with
//! ngspice at -40, 25 and 85 degC (`.temp` in the exported netlist): the agent report ts1-temp-sweep.md has the table.

use bs_engine::analysis::op;
use serde_json::{json, Value};

/// ngspice CONSTboltz / CHARGE (K/q) and 0 degC in kelvin.
const KQ: f64 = 1.38064852e-23 / 1.6021766208e-19;
const CTOK: f64 = 273.15;
const TNOM: f64 = 27.0 + CTOK;

fn doc(temp: Option<f64>, parts: Value, wires: Value, labels: Value) -> String {
    let mut d = json!({"bsc": 1, "name": "t", "parts": parts, "wires": wires, "labels": labels, "probes": []});
    if let Some(t) = temp {
        d["sim"] = json!({"temp": t});
    }
    d.to_string()
}

fn node(json: &str, net: &str) -> f64 {
    let c = bs_engine::load(json).unwrap_or_else(|d| panic!("{d:?}"));
    let r = op(&c).unwrap_or_else(|d| panic!("{d:?}"));
    r.node_v[r.net_names.iter().position(|n| n == net).unwrap_or_else(|| panic!("no net {net} in {:?}", r.net_names))]
}

/// A part fed 1 mA (or `i`) from a current source, its top node labelled A.
fn fed(temp: Option<f64>, part: Value, i: f64) -> String {
    doc(
        temp,
        json!([{"id": "I1", "type": "idc", "pins": [[0, 0], [0, 4]], "p": {"i": i}}, part, {"id": "G1", "type": "gnd", "pins": [[0, 4]]}]),
        json!([[0, 0, 4, 0], [0, 4, 4, 4]]),
        json!([{"name": "A", "at": [4, 0]}]),
    )
}

/// Saturation current at `t` degC (SPICE level 1, n = 1): Is (T/Tnom)^XTI exp((T/Tnom - 1) EG / Vt(T)).
fn is_at(is: f64, eg: f64, xti: f64, n: f64, t: f64) -> f64 {
    let tk = t + CTOK;
    let vt = KQ * tk;
    is * (tk / TNOM).powf(xti / n) * ((tk / TNOM - 1.0) * eg / (n * vt)).exp()
}

#[test]
fn diode_forward_voltage_follows_the_spice_equation_and_falls_about_2_mv_per_kelvin() {
    let mut v = vec![];
    for t in [-40.0, 25.0, 85.0] {
        let got = node(&fed(Some(t), json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]]}), 1e-3), "A");
        // Vf = n Vt ln(I / Is(T) + 1), rs = 0
        let want = KQ * (t + CTOK) * (1e-3 / is_at(1e-14, 1.11, 3.0, 1.0, t) + 1.0).ln();
        assert!((got - want).abs() < 1e-6, "{t} degC: {got} V, hand {want} V");
        v.push(got);
    }
    let tc = (v[2] - v[0]) / 125.0;
    assert!((-2.2e-3..-1.5e-3).contains(&tc), "tempco {tc} V/K, a silicon junction is about -2 mV/K");
}

#[test]
fn bjt_vbe_follows_the_spice_equation() {
    for t in [-40.0, 25.0, 85.0] {
        // diode-connected NPN: I = Ic + Ib = Is(T) (e^(Vbe/Vt) - 1) (1 + 1/BF)
        let q = json!({"id": "Q1", "type": "npn", "pins": [[4, 0], [2, 2], [4, 4]], "p": {"is": 1e-14, "bf": 100}});
        let j = doc(
            Some(t),
            json!([{"id": "I1", "type": "idc", "pins": [[0, 0], [0, 4]], "p": {"i": 1e-3}}, q, {"id": "G1", "type": "gnd", "pins": [[0, 4]]}]),
            json!([[0, 0, 4, 0], [4, 0, 2, 0], [2, 0, 2, 2], [0, 4, 4, 4]]),
            json!([{"name": "A", "at": [4, 0]}]),
        );
        let got = node(&j, "A");
        let want = KQ * (t + CTOK) * (1e-3 / (is_at(1e-14, 1.11, 3.0, 1.0, t) * 1.01) + 1.0).ln();
        assert!((got - want).abs() < 1e-6, "{t} degC: {got} V, hand {want} V");
    }
}

#[test]
fn resistor_tempco_is_one_plus_tc1_dt_plus_tc2_dt_squared() {
    for t in [-40.0, 25.0, 85.0] {
        let got = node(&fed(Some(t), json!({"id": "R1", "type": "res", "pins": [[4, 0], [4, 4]], "p": {"r": 1000, "tc1": 3.9e-3, "tc2": 1e-6}}), 1e-3), "A");
        let dt = t - 27.0;
        let want = 1.0 + 3.9e-3 * dt + 1e-6 * dt * dt;
        assert!((got - want).abs() < 1e-9, "{t} degC: {got} V, hand {want} V");
    }
}

#[test]
fn reference_drifts_by_its_ppm_tempco_from_25_degc() {
    for t in [-40.0, 85.0] {
        let got = node(&fed(Some(t), json!({"id": "U1", "type": "vref", "pins": [[4, 0], [4, 4]], "p": {"v": 2.5, "tc": 50, "rout": 1e-6}}), 1e-6), "A");
        let want = 2.5 * (1.0 + 50e-6 * (t - 25.0));
        assert!((got - want).abs() < 1e-6, "{t} degC: {got} V, hand {want} V");
    }
}

#[test]
fn thermistor_ambient_is_the_circuit_temperature() {
    // 1 uA: the self-heating (about 1e-8 W) is far below a millikelvin
    for t in [-40.0, 85.0] {
        let got = node(&fed(Some(t), json!({"id": "TH1", "type": "ntc", "pins": [[4, 0], [4, 4]], "p": {"r25": 10000, "beta": 3950}}), 1e-6), "A");
        let r = 10000.0 * (3950.0 * (1.0 / (t + CTOK) - 1.0 / (25.0 + CTOK))).exp();
        assert!((got / 1e-6 / r - 1.0).abs() < 1e-3, "{t} degC: {} ohm, B equation {r} ohm", got / 1e-6);
    }
}

#[test]
fn a_part_that_sets_its_own_temperature_keeps_it() {
    let own = node(&fed(Some(85.0), json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]], "p": {"temp": -40}}), 1e-3), "A");
    let cold = node(&fed(Some(-40.0), json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]]}), 1e-3), "A");
    assert!((own - cold).abs() < 1e-12);
    // dtemp is added to the circuit temperature, as in ngspice
    let d = node(&fed(Some(75.0), json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]], "p": {"dtemp": 10}}), 1e-3), "A");
    let hot = node(&fed(Some(85.0), json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]]}), 1e-3), "A");
    assert!((d - hot).abs() < 1e-12);
}

#[test]
fn without_a_circuit_temperature_nothing_changes() {
    let d = json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]]});
    let plain = node(&fed(None, d.clone(), 1e-3), "A");
    let at27 = node(&fed(Some(27.0), d.clone(), 1e-3), "A");
    assert!((plain - at27).abs() < 1e-12, "the default is 27 degC: {plain} against {at27}");
    let c = bs_engine::load(&fed(None, d, 1e-3)).unwrap();
    assert!(!bs_engine::export::to_spice(&c).contains(".temp"));
}

#[test]
fn the_ngspice_netlist_carries_the_temperature() {
    let c = bs_engine::load(&fed(Some(85.0), json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]]}), 1e-3)).unwrap();
    let s = bs_engine::export::to_spice(&c);
    assert!(s.contains(".temp 8.5e1"), "{s}");
    assert!(s.contains("TEMP=8.5e1"), "{s}");
}

#[test]
fn a_temperature_that_is_no_temperature_warns_and_runs_at_the_defaults() {
    let c = bs_engine::load(&fed(Some(-400.0), json!({"id": "D1", "type": "diode", "pins": [[4, 0], [4, 4]]}), 1e-3)).unwrap();
    assert!(c.diags.iter().any(|d| d.code == "W_TEMP"), "{:?}", c.diags);
}

#[test]
fn resistor_thermal_noise_is_taken_at_the_circuit_temperature() {
    // V1 (0 V) - R1 1k - OUT - R2 1k - ground: the output noise is 4kT (R1 || R2)
    for t in [None, Some(-40.0), Some(85.0)] {
        let j = doc(
            t,
            json!([
                {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 8]], "p": {"v": 0}},
                {"id": "R1", "type": "res", "pins": [[0, 0], [4, 0]], "p": {"r": 1000}},
                {"id": "R2", "type": "res", "pins": [[4, 0], [4, 8]], "p": {"r": 1000}},
                {"id": "G1", "type": "gnd", "pins": [[0, 8]]}
            ]),
            json!([[0, 8, 4, 8]]),
            json!([{"name": "OUT", "at": [4, 0]}]),
        );
        let c = bs_engine::load(&j).unwrap();
        let r = bs_engine::noise::noise(&c, "OUT", "V1", 1e3, 1e4, 2, &Default::default()).unwrap();
        let tk = t.map(|t| t + CTOK).unwrap_or(TNOM);
        let want = (4.0 * 1.38064852e-23 * tk * 500.0).sqrt();
        assert!((r.onoise[0] / want - 1.0).abs() < 1e-9, "{t:?}: {} V/rtHz, hand {want}", r.onoise[0]);
    }
}

/// HU2: an IGBT (collector diode plus level-1 channel, the same deck the ngspice export writes) follows `sim.temp`. It
/// ignored it unless it self-heated: Vce(sat) at 10 A stayed 2.0296 V at -40, 27 and 125 degC where ngspice (`.temp`) gives
/// 1.7347, 2.0296 and 2.5461 V.
#[test]
fn igbt_vce_follows_the_circuit_temperature_like_ngspice() {
    let at = |t: f64| {
        let j = doc(
            Some(t),
            json!([
                {"id": "I1", "type": "idc", "pins": [[0, 0], [0, 4]], "p": {"i": 10.0}},
                {"id": "Q1", "type": "igbt", "pins": [[4, 0], [6, 2], [4, 4]]},
                {"id": "V1", "type": "vdc", "pins": [[8, 0], [8, 4]], "p": {"v": 15.0}},
                {"id": "G1", "type": "gnd", "pins": [[0, 4]]},
                {"id": "G2", "type": "gnd", "pins": [[8, 4]]}
            ]),
            json!([[0, 0, 4, 0], [0, 4, 4, 4], [8, 4, 4, 4]]),
            json!([{"name": "A", "at": [4, 0]}, {"name": "G", "at": [6, 2]}, {"name": "G", "at": [8, 0]}]),
        );
        node(&j, "A")
    };
    for (t, ngspice) in [(-40.0, 1.734742649601709), (27.0, 2.029550622361497), (125.0, 2.54607671437613)] {
        let got = at(t);
        assert!((got - ngspice).abs() < 2e-3, "{t} degC: engine {got} V, ngspice {ngspice} V");
    }
}
