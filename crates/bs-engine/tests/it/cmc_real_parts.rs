//! `cmc` from the typical-impedance graphs of three real Bourns chokes (tests/data/cmc_real_parts.json: numbers read off the graphs,
//! approximate, no datasheet text). The datasheet does not say how its impedances are measured; the evidence (rated L, rated DCR, the
//! 10 MHz table value) fits "one winding, the other winding driven alike (common mode) or shorted (differential)", so `zcm` is entered as
//! read and `zdm` as twice the reading (the part's `zdm` is the pair in series, opposed). A row at 100 kHz and 10 kHz from the rated
//! inductance (`zcm = 2 w L`) can be added: without it the table starts at 1 MHz and the low-frequency end is an extrapolation.
use crate::common;
use bs_engine::devices::ext::cmc_curve as cc;
use common::*;
use serde_json::{json, Value};
use std::f64::consts::PI;

fn data() -> Value {
    serde_json::from_str(include_str!("../data/cmc_real_parts.json")).unwrap()
}
/// The part's parameters: curves as read (zcm) / doubled (zdm); `anchor` adds the rows from the rated inductance; dcr = 0.6 x rated max.
fn params(p: &Value, anchor: bool) -> Value {
    let rows = |k: &str, scale: f64| -> Vec<Value> { p[k].as_array().unwrap().iter().map(|r| json!([r[0], r[1].as_f64().unwrap() * scale])).collect() };
    let mut cm = rows("zcm_read", 1.0);
    if anchor {
        let l = p["rated_l_uH"].as_f64().unwrap() * 1e-6;
        let mut a: Vec<Value> = [1e4, 1e5].iter().map(|&f| json!([f, 2.0 * 2.0 * PI * f * l])).collect();
        a.append(&mut cm);
        cm = a;
    }
    json!({ "dcr": 0.6 * p["rated_dcr_max_ohm"].as_f64().unwrap(), "k": 0.995, "zcm": cm, "zdm": rows("zdm_read", 2.0) })
}
fn model_for(p: &Value, anchor: bool) -> Result<cc::CmcModel, String> {
    let mut pr = params(p, anchor);
    pr["k"] = json!(0.995);
    let c = net_unchecked(&[("L1", "cmc", &["a1", "b1", "a2", "b2"], &pr.to_string()), ("R1", "res", &["a1", "0"], "{}"), ("R2", "res", &["b1", "0"], "{}"), ("R3", "res", &["a2", "0"], "{}"), ("R4", "res", &["b2", "0"], "{}")]).unwrap_or_else(|d| panic!("{d:?}"));
    cc::model_of(c.part("L1").unwrap())
}

#[test]
fn real_parts_fit_and_report() {
    let d = data();
    for p in d["parts"].as_array().unwrap() {
        for anchor in [false, true] {
            let name = p["name"].as_str().unwrap();
            let m = match model_for(p, anchor) {
                Ok(m) => m,
                Err(e) => {
                    eprintln!("NUM {name} anchor={anchor}: REFUSED {e}");
                    continue;
                }
            };
            let l_rated = p["rated_l_uH"].as_f64().unwrap() * 1e-6;
            let l_at = |f: f64| m.zcm_at(f).0 / (2.0 * 2.0 * PI * f); // (|Z| of one winding) / (2 w)
            let dm = m.dm_fit.as_ref().unwrap();
            eprintln!(
                "NUM {name} anchor={anchor}: CM {} cells rms {:.2} dB max {:.2} dB between {:.1} dB at {:.3e} Hz | DM {} cells rms {:.2} max {:.2} between {:.1} at {:.3e} | L(10k) {:.3} L(100k) {:.3} L(1M) {:.3} of rated {:.3} uH | rdc {:.4}",
                m.zm.len(), m.cm_fit.rms_db, m.cm_fit.max_db, m.cm_fit.between_db, m.cm_fit.between_f,
                m.zo.len(), dm.rms_db, dm.max_db, dm.between_db, dm.between_f,
                l_at(1e4) * 1e6, l_at(1e5) * 1e6, l_at(1e6) * 1e6, l_rated * 1e6, m.rdc
            );
            assert!(m.cm_fit.rms_db < 1.0 && m.cm_fit.max_db < 2.5, "{name}: common-mode fit rms {:.2} max {:.2} dB", m.cm_fit.rms_db, m.cm_fit.max_db);
            assert!(m.cm_fit.between_db < 6.0, "{name}: swings {:.1} dB between points", m.cm_fit.between_db);
            if name.starts_with("SRF4530A") {
                assert!(dm.rms_db < 1.2, "{name}: differential fit rms {:.2} dB", dm.rms_db);
            } else {
                // the SRF1206A differential impedance peaks (14 kohm per winding pair at 130 MHz) far above its common-mode impedance there
                // (about 1 kohm): a differential-only branch (zd) builds the peak. Before it existed the fit was 6.7 dB rms and 18.5 dB at
                // the peak (the differential target was limited to 0.8 of the common-mode impedance)
                assert!(!m.zd.is_empty(), "{name}: no differential-only branch");
                assert!(dm.rms_db < 1.0 && dm.max_db < 2.0, "{name}: differential fit rms {:.2} max {:.2} dB", dm.rms_db, dm.max_db);
            }
            if anchor {
                assert!((l_at(1e5) / l_rated - 1.0).abs() < 0.06, "{name}: L at 100 kHz {:.3} uH against rated {:.3}", l_at(1e5) * 1e6, l_rated * 1e6);
            } else {
                // without the rows from the rated inductance the table starts at 1 MHz and the low end is an extrapolation of the 1 MHz value
                assert!(l_at(1e5) / l_rated < 0.85, "{name}: ratio {:.2}", l_at(1e5) / l_rated);
            }
        }
    }
}

/// The simulated choke (AC sweep of the engine's own network, a 1 kohm source into the windings in series, opposed) reproduces the SRF1206A-102Y
/// differential peak as read from the graph, and the common-mode curve beside it stays where it was.
#[test]
fn srf1206a_differential_peak_in_an_ac_sweep() {
    let d = data();
    let p = d["parts"].as_array().unwrap().iter().find(|p| p["name"].as_str().unwrap().starts_with("SRF1206A")).unwrap();
    let prm = params(p, true);
    let sweep = |differential: bool, fs: &[f64]| -> Vec<f64> {
        let pins: &[&str] = if differential { &["x", "m", "0", "m"] } else { &["x", "0", "x", "0"] };
        let c = net(&[("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1e5}"#), ("RS", "res", &["in", "x"], r#"{"r":1000}"#), ("L1", "cmc", pins, &prm.to_string())]);
        fs.iter()
            .map(|&f| {
                // one point at exactly f: the resonance is steep, the nearest point of a log grid is a few per cent of the peak away
                let r = bs_engine::analysis::ac(&c, "V1", f, f * 1.000001, 1).unwrap();
                let s = r.get("V(x)").unwrap();
                let k = (0..r.f.len()).min_by(|&a, &b| (r.f[a] / f).ln().abs().partial_cmp(&(r.f[b] / f).ln().abs()).unwrap()).unwrap();
                assert!((r.f[k] / f - 1.0).abs() < 1e-5, "sweep grid {} vs {}", r.f[k], f);
                let (m, ph) = (10f64.powf(s.mag_db[k] / 20.0), s.phase_deg[k].to_radians());
                let (hr, hi) = (m * ph.cos(), m * ph.sin());
                let (dr, di) = (1.0 - hr, -hi);
                let den = dr * dr + di * di;
                let (zr, zi) = (1000.0 * (hr * dr + hi * di) / den, 1000.0 * (hi * dr - hr * di) / den);
                let z = zr.hypot(zi);
                if differential { z } else { 2.0 * z }
            })
            .collect()
    };
    let rows = p["zdm_read"].as_array().unwrap();
    let fs: Vec<f64> = rows.iter().map(|r| r[0].as_f64().unwrap()).filter(|f| *f >= 3e6).collect();
    let dm = sweep(true, &fs);
    let m = model_for(p, true).unwrap();
    let mut worst = 0.0f64;
    for (k, &f) in fs.iter().enumerate() {
        let table = 2.0 * rows.iter().find(|r| r[0].as_f64().unwrap() == f).unwrap()[1].as_f64().unwrap();
        let e = 20.0 * (dm[k] / table).log10();
        eprintln!("NUM SRF1206A differential {f:.3e} Hz: table {table:.0} ohm, simulated {:.0} ohm, {e:+.2} dB", dm[k]);
        worst = worst.max(e.abs());
        assert!((dm[k] / m.zdm_at(f).0 - 1.0).abs() < 0.03, "{f}: sweep {} model {}", dm[k], m.zdm_at(f).0);
    }
    assert!(worst < 2.0, "worst differential error {worst:.2} dB (it was 16.6 dB at the peak without the differential-only branch)");
    let cm = sweep(false, &fs);
    for (k, &f) in fs.iter().enumerate() {
        assert!((cm[k] / m.zcm_at(f).0 - 1.0).abs() < 0.03, "{f}: common-mode sweep {} model {}", cm[k], m.zcm_at(f).0);
    }
}
