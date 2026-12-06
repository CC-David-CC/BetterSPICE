//! `cmc` characterised from impedance curves: the fit, the phase rebuilt from the magnitude, the refusal of bad tables, and the
//! network run in AC and in time against the entered points. The reference tables are SYNTHETIC: generated here from a known
//! network (they are not datasheet readings), so that the fit can be checked against a truth.
use crate::common;
use bs_engine::devices::ext::cmc_curve as cc;
use bs_engine::*;
use common::*;
use serde_json::json;
use std::f64::consts::PI;

/// The "true" choke of the synthetic tables: a broad common-mode resonance near 5 MHz (0.8 mH, 2.4 kohm peak) and a second one near 70 MHz, a
/// differential path with its own resonance, 50 mohm of copper.
fn truth() -> (f64, Vec<cc::Cell>, Vec<cc::Cell>) {
    let cell = |l: f64, f_res: f64, r: f64| cc::Cell { r, l, c: 1.0 / ((2.0 * PI * f_res).powi(2) * l) };
    (0.05, vec![cell(1.5e-6, 200e6, 250.0)], vec![cell(0.4e-3, 5e6, 1200.0), cell(1.5e-6, 70e6, 80.0)])
}
fn cz(c: &cc::Cell, w: f64) -> (f64, f64) {
    let (g, b) = (1.0 / c.r, w * c.c - 1.0 / (w * c.l));
    let d = g * g + b * b;
    (g / d, -b / d)
}
fn z_cm(f: f64) -> (f64, f64) {
    let (rdc, zo, zm) = truth();
    let w = 2.0 * PI * f;
    let (mut re, mut im) = (rdc, 0.0);
    for c in &zo {
        let z = cz(c, w);
        re += z.0;
        im += z.1;
    }
    for c in &zm {
        let z = cz(c, w);
        re += 2.0 * z.0;
        im += 2.0 * z.1;
    }
    (re, im)
}
fn z_dm(f: f64) -> (f64, f64) {
    let (rdc, zo, _) = truth();
    let w = 2.0 * PI * f;
    let (mut re, mut im) = (rdc, 0.0);
    for c in &zo {
        let z = cz(c, w);
        re += z.0;
        im += z.1;
    }
    (2.0 * re, 2.0 * im)
}
fn grid(n: usize, f0: f64, f1: f64) -> Vec<f64> {
    (0..n).map(|k| f0 * (f1 / f0).powf(k as f64 / (n - 1) as f64)).collect()
}
/// `ppd` points per decade from 1e4 Hz: exactly the frequencies of an AC sweep with that density.
fn dgrid(ppd: u32, decades: f64) -> Vec<f64> {
    (0..=(decades * ppd as f64) as u32).map(|k| 1e4 * 10f64.powf(k as f64 / ppd as f64)).collect()
}
fn rows_mag(zf: fn(f64) -> (f64, f64), fs: &[f64]) -> serde_json::Value {
    json!(fs.iter().map(|&f| { let z = zf(f); json!([f, z.0.hypot(z.1)]) }).collect::<Vec<_>>())
}
fn rows_rx(zf: fn(f64) -> (f64, f64), fs: &[f64]) -> serde_json::Value {
    json!(fs.iter().map(|&f| { let z = zf(f); json!([f, z.0.hypot(z.1), z.0, z.1]) }).collect::<Vec<_>>())
}

fn part(extra: serde_json::Value) -> Circuit {
    let mut p = json!({ "dcr": 0.05, "k": 0.995 });
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    net_unchecked(&[("L1", "cmc", &["a1", "b1", "a2", "b2"], &p.to_string()), ("R1", "res", &["a1", "0"], "{}"), ("R2", "res", &["b1", "0"], "{}"), ("R3", "res", &["a2", "0"], "{}"), ("R4", "res", &["b2", "0"], "{}")]).unwrap_or_else(|d| panic!("{d:?}"))
}
fn model(c: &Circuit) -> Result<cc::CmcModel, String> {
    cc::model_of(c.part("L1").unwrap())
}

#[test]
fn the_fit_finds_a_passive_network_for_a_magnitude_only_table() {
    let fs = grid(30, 1e4, 3e8);
    let c = part(json!({ "zcm": rows_mag(z_cm, &fs) }));
    let m = model(&c).unwrap();
    eprintln!("NUM fit magnitude only: {} cells, rms {:.3} dB, max {:.3} dB, phase rms {:.1} deg", m.zm.len(), m.cm_fit.rms_db, m.cm_fit.max_db, m.cm_fit.phase_rms_deg);
    assert!(m.cm_fit.min_phase, "the phase is rebuilt from the magnitude");
    assert!(m.cm_fit.rms_db < 1.5 && m.cm_fit.max_db < 5.0, "rms {} max {}", m.cm_fit.rms_db, m.cm_fit.max_db);
    // every element is positive and finite: passive, poles in the left half plane
    for c in m.zm.iter().chain(&m.zo) {
        assert!(c.r > 0.0 && c.l > 0.0 && c.c > 0.0 && c.r.is_finite() && c.l.is_finite() && c.c.is_finite(), "{c:?}");
    }
    // the fitted network against the truth at 10 frequencies in between the table's points
    let mut worst = 0.0f64;
    for f in grid(10, 3e4, 1e8) {
        let t = z_cm(f);
        let (z, _) = m.zcm_at(f);
        worst = worst.max((20.0 * (z / t.0.hypot(t.1)).log10()).abs());
    }
    eprintln!("NUM fit magnitude only: worst error between points {worst:.2} dB");
    assert!(worst < 4.0, "{worst}");
}

#[test]
fn rx_rows_give_the_phase_directly_and_fit_better() {
    let fs = grid(30, 1e4, 3e8);
    let m = model(&part(json!({ "zcm": rows_rx(z_cm, &fs), "zdm": rows_rx(z_dm, &fs) }))).unwrap();
    let d = m.dm_fit.as_ref().unwrap();
    eprintln!("NUM fit with R and X: cm {} cells rms {:.3} dB max {:.3} dB phase rms {:.2} deg; dm {} cells rms {:.3} dB phase rms {:.2} deg", m.zm.len(), m.cm_fit.rms_db, m.cm_fit.max_db, m.cm_fit.phase_rms_deg, m.zo.len(), d.rms_db, d.phase_rms_deg);
    assert!(!m.cm_fit.min_phase && !d.min_phase);
    assert!(m.cm_fit.rms_db < 0.5 && m.cm_fit.phase_rms_deg < 6.0 && d.rms_db < 0.5, "{} {}", m.cm_fit.rms_db, m.cm_fit.phase_rms_deg);
}

#[test]
fn the_phase_of_a_minimum_phase_impedance_is_rebuilt_from_its_magnitude() {
    let fs = grid(60, 1e3, 1e9);
    let z: Vec<f64> = fs.iter().map(|&f| { let t = z_cm(f); t.0.hypot(t.1) }).collect();
    let ph = cc::min_phase(&fs, &z);
    let mut worst = 0.0f64;
    let mut n = 0;
    for (k, &f) in fs.iter().enumerate() {
        if f < 1e4 || f > 3e8 {
            continue;
        }
        let t = z_cm(f);
        worst = worst.max((ph[k] - t.1.atan2(t.0)).abs() * 180.0 / PI);
        n += 1;
    }
    eprintln!("NUM minimum phase: worst phase error {worst:.1} deg over {n} points between 10 kHz and 300 MHz");
    assert!(worst < 12.0, "{worst}");
    // a pure inductor and a pure resistor
    let f2 = grid(20, 1e3, 1e8);
    let ind = cc::min_phase(&f2, &f2.iter().map(|f| 2.0 * PI * f * 1e-3).collect::<Vec<_>>());
    assert!(ind.iter().all(|p| (p.to_degrees() - 90.0).abs() < 3.0), "{ind:?}");
    let res = cc::min_phase(&f2, &vec![50.0; 20]);
    assert!(res.iter().all(|p| p.to_degrees().abs() < 1.0));
}

#[test]
fn bad_tables_are_refused_with_a_message() {
    let fs = grid(12, 1e4, 1e8);
    let good: Vec<serde_json::Value> = fs.iter().map(|&f| json!([f, 100.0 + f / 1e5])).collect();
    let err = |rows: serde_json::Value| -> String {
        let mut p = json!({ "dcr": 0.05 });
        p["zcm"] = rows;
        match net_unchecked(&[("L1", "cmc", &["a1", "b1", "a2", "b2"], &p.to_string()), ("R1", "res", &["a1", "0"], "{}"), ("R2", "res", &["b1", "0"], "{}"), ("R3", "res", &["a2", "0"], "{}"), ("R4", "res", &["b2", "0"], "{}")]) {
            Err(d) => d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | "),
            Ok(c) => model(&c).err().unwrap_or_default(),
        }
    };
    assert!(err(json!(good[..4])).contains("At least 5"), "too few");
    let mut v = good.clone();
    v[5] = json!([fs[3], 200.0]);
    assert!(err(json!(v)).contains("does not rise"), "non-monotonic frequency");
    let mut v = good.clone();
    v[2] = json!([fs[2], 0.0]);
    assert!(err(json!(v)).contains("above 0 ohm"), "zero impedance");
    let mut v = good.clone();
    v[2] = json!([fs[2], -5.0]);
    assert!(err(json!(v)).contains("above 0 ohm"), "negative impedance");
    let mut v = good.clone();
    v[0] = json!([-1.0, 5.0]);
    assert!(err(json!(v)).contains("above 0 Hz"), "negative frequency");
    let short: Vec<serde_json::Value> = [1e4, 1.5e4, 2.2e4, 3.3e4, 5e4].iter().map(|&f| json!([f, 100.0 + f / 1e3])).collect();
    assert!(err(json!(short)).contains("decade"), "less than a decade");
    let mut v = good.clone();
    v[3] = json!([fs[3], 100.0, -50.0, 80.0]);
    assert!(err(json!(v)).contains("negative"), "negative R");
    let mut v = good.clone();
    v[3] = json!([fs[3], 100.0, 500.0, 500.0]);
    assert!(err(json!(v)).contains("do not match"), "R and X inconsistent with |Z|");
    assert!(err(json!("a table")).contains("list of rows"));
    // the engine's own check says the same, as E_PARAM
    assert!(err(json!([[1e4, 10.0]])).contains("At least 5"));
}

#[test]
fn no_curve_leaves_the_part_as_it_was() {
    // the default choke: L 1 mH, k 0.995, DCR 0.05 -> Zcm = jw L (1 + k) per winding: same circuit through the AC sweep
    let z = sweep(json!({ "l": 1e-3, "dcr": 0.05, "k": 0.995 }), false, &[1e5])[0];
    // Zcm = 0.05 + j w L (1 + k) = 0.05 + j 1253.2
    let want = 0.05f64.hypot(2.0 * PI * 1e5 * 1e-3 * 1.995);
    assert!((z - want).abs() / want < 1e-3, "{z} vs {want}");
}

/// Impedance of the part from an AC sweep: a 1 kohm source resistor into the part, Z = Rs H / (1 - H) with the complex divider ratio
/// H = V(x) / V(in). The part is driven in common mode (both windings from x to ground: the pair is Zcm / 2) or in series
/// differential mode (the pair is Zdm).
fn sweep(extra: serde_json::Value, differential: bool, fs: &[f64]) -> Vec<f64> {
    let mut p = json!({ "dcr": 0.05 });
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    let pins: &[&str] = if differential { &["x", "m", "0", "m"] } else { &["x", "0", "x", "0"] };
    let c = net(&[("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1e5}"#), ("RS", "res", &["in", "x"], r#"{"r":1000}"#), ("L1", "cmc", pins, &p.to_string())]);
    let r = analysis::ac(&c, "V1", fs[0], fs[fs.len() - 1] * 1.0001, 6).unwrap();
    let s = r.get("V(x)").unwrap();
    fs.iter()
        .map(|&f| {
            let k = (0..r.f.len()).min_by(|&a, &b| (r.f[a] / f).ln().abs().partial_cmp(&(r.f[b] / f).ln().abs()).unwrap()).unwrap();
            assert!((r.f[k] / f - 1.0).abs() < 1e-6, "sweep grid {} vs {}", r.f[k], f);
            let (m, ph) = (10f64.powf(s.mag_db[k] / 20.0), s.phase_deg[k].to_radians());
            let (hr, hi) = (m * ph.cos(), m * ph.sin());
            let (dr, di) = (1.0 - hr, -hi);
            let den = dr * dr + di * di;
            let (zr, zi) = (1000.0 * (hr * dr + hi * di) / den, 1000.0 * (hi * dr - hr * di) / den);
            let z = zr.hypot(zi);
            if differential { z } else { 2.0 * z }
        })
        .collect()
}

#[test]
fn ac_sweep_of_the_simulated_choke_matches_the_entered_curves() {
    let fs = dgrid(6, 4.45);
    let extra = json!({ "zcm": rows_rx(z_cm, &fs), "zdm": rows_rx(z_dm, &fs) });
    let cm = sweep(extra.clone(), false, &fs);
    let dm = sweep(extra, true, &fs);
    let m = model(&part(json!({ "zcm": rows_rx(z_cm, &fs), "zdm": rows_rx(z_dm, &fs) }))).unwrap();
    eprintln!("NUM AC common mode (entered | simulated | error dB):");
    let (mut w_cm, mut w_dm) = (0.0f64, 0.0f64);
    for k in (0..fs.len()).step_by(3) {
        let t = z_cm(fs[k]);
        let td = z_dm(fs[k]);
        let (a, b) = (t.0.hypot(t.1), td.0.hypot(td.1));
        let (e1, e2) = (20.0 * (cm[k] / a).log10(), 20.0 * (dm[k] / b).log10());
        eprintln!("NUM   {:>10.4e} Hz  cm {:>9.3} | {:>9.3} | {:+.2} dB    dm {:>9.3} | {:>9.3} | {:+.2} dB", fs[k], a, cm[k], e1, b, dm[k], e2);
        w_cm = w_cm.max(e1.abs());
        w_dm = w_dm.max(e2.abs());
    }
    // the sweep reproduces the fitted model exactly (the same network) and the fit stays within the stated error of the table
    for k in 0..fs.len() {
        let z = m.zcm_at(fs[k]).0;
        assert!((cm[k] / z - 1.0).abs() < 0.02, "f {}: sweep {} model {}", fs[k], cm[k], z);
    }
    assert!(w_cm < 1.5 && w_dm < 1.5, "worst error cm {w_cm:.2} dB dm {w_dm:.2} dB");
    eprintln!("NUM AC worst error: cm {w_cm:.2} dB, dm {w_dm:.2} dB; fit rms cm {:.2} dB dm {:.2} dB", m.cm_fit.rms_db, m.dm_fit.as_ref().unwrap().rms_db);
}

#[test]
fn common_mode_current_does_not_see_the_differential_path_and_vice_versa() {
    let fs = grid(30, 1e4, 3e8);
    let extra = json!({ "zcm": rows_rx(z_cm, &fs), "zdm": rows_rx(z_dm, &fs) });
    // at 100 kHz the common-mode impedance is about 630 ohm (1 mH) and the differential one a few ohm
    let cm = sweep(extra.clone(), false, &[1e5])[0];
    let dm = sweep(extra, true, &[1e5])[0];
    assert!(cm > 200.0 && dm < 5.0 && cm / dm > 50.0, "cm {cm} dm {dm}");
}

#[test]
fn inductance_against_dc_current_is_fitted_from_the_table() {
    // L(I) of a made-up curve: 1 mH falling to 0.2 mH with I0 = 2 A, n = 4
    let t = cc::LiCurve { l0: 1e-3, ls: 0.2e-3, i0: 2.0, n: 4.0, rms_pct: 0.0 };
    let rows: Vec<_> = [0.0, 0.25, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 4.0, 6.0].iter().map(|&i| json!([i, t.l_of(i)])).collect();
    let f = cc::fit_li(&json!(rows)).unwrap();
    eprintln!("NUM L(I) fit: L0 {:.4e} Ls {:.4e} I0 {:.3} n {} rms {:.2} %", f.l0, f.ls, f.i0, f.n, f.rms_pct);
    assert!(f.rms_pct < 3.0, "{}", f.rms_pct);
    for &i in &[0.5, 2.0, 4.0] {
        assert!((f.l_of(i) / t.l_of(i) - 1.0).abs() < 0.05, "i {i}");
    }
    assert!(cc::fit_li(&json!([[1.0, 1e-3], [0.5, 1e-3], [2.0, 1e-3], [3.0, 1e-3]])).is_err());
}

#[test]
fn the_inductance_curve_makes_the_choke_saturate_with_dc_current() {
    // L(I) per winding: 1 mH at 0 A, 0.54 mH at 2 A, towards 0.2 mH (I0 2 A, n 4); the table of the curve above
    let t = cc::LiCurve { l0: 1e-3, ls: 0.2e-3, i0: 2.0, n: 4.0, rms_pct: 0.0 };
    let li: Vec<_> = [0.0, 0.25, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 4.0, 6.0].iter().map(|&i| json!([i, t.l_of(i)])).collect();
    let fs = grid(30, 1e4, 3e8);
    let z_at = |bias: f64| -> f64 {
        let mut p = json!({ "dcr": 0.05, "zcm": rows_rx(z_cm, &fs), "zdm": rows_rx(z_dm, &fs) });
        p["lidc"] = json!(li);
        let mut parts: Vec<(&str, &str, &[&str], String)> = vec![("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1e5}"#.into()), ("RS", "res", &["in", "x"], r#"{"r":1000}"#.into()), ("L1", "cmc", &["x", "0", "x", "0"], p.to_string())];
        if bias != 0.0 {
            parts.push(("IB", "idc", &["0", "x"], format!("{{\"i\":{bias}}}")));
        }
        let refs: Vec<(&str, &str, &[&str], &str)> = parts.iter().map(|(a, b, c, d)| (*a, *b, *c, d.as_str())).collect();
        let c = net(&refs);
        let r = analysis::ac(&c, "V1", 1e5, 1e5, 1).unwrap();
        let s = r.get("V(x)").unwrap();
        let (m, ph) = (10f64.powf(s.mag_db[0] / 20.0), s.phase_deg[0].to_radians());
        let (hr, hi) = (m * ph.cos(), m * ph.sin());
        let (dr, di) = (1.0 - hr, -hi);
        let den = dr * dr + di * di;
        1000.0 * ((hr * dr + hi * di) / den).hypot((hi * dr - hr * di) / den) * 2.0
    };
    let z0 = z_at(0.0);
    eprintln!("NUM saturation (|Zcm| at 100 kHz, ratio to 0 A against L(I)/L0 at the winding current):");
    for (total, iw) in [(2.0, 1.0), (4.0, 2.0), (8.0, 4.0)] {
        let z = z_at(total);
        let want = t.l_of(iw) / t.l_of(0.0);
        eprintln!("NUM   {iw} A per winding: |Z| {z:.1} ohm = {:.3} of {z0:.1}; L(I)/L0 = {want:.3}", z / z0);
        assert!((z / z0 - want).abs() < 0.12 * want.max(0.3), "{iw} A: {} vs {want}", z / z0);
    }
}

#[test]
fn a_sparse_table_that_leaves_a_notch_between_its_points_is_reported() {
    // eleven points read off a plot (|Z| only): good at the points, but the fitted curve can swing between them: the report
    // says by how much and where, so that the UI can ask for more points there
    let pts: [(f64, f64); 11] = [(1e5, 480.0), (2e5, 950.0), (5e5, 2000.0), (1e6, 2900.0), (2e6, 3300.0), (5e6, 3100.0), (1e7, 2400.0), (2e7, 1500.0), (5e7, 800.0), (1e8, 550.0), (3e8, 400.0)];
    let rows: Vec<_> = pts.iter().map(|&(f, z)| json!([f, z])).collect();
    let m = model(&part(json!({ "zcm": rows }))).unwrap();
    let mut worst = 0.0f64;
    for w in pts.windows(2) {
        for k in 1..12 {
            let t = k as f64 / 12.0;
            let f = w[0].0 * (w[1].0 / w[0].0).powf(t);
            let target = (w[0].1.ln() * (1.0 - t) + w[1].1.ln() * t).exp();
            worst = worst.max((20.0 * (m.zcm_at(f).0 / target).log10()).abs());
        }
    }
    eprintln!("NUM sparse table: {} cells, rms {:.2} dB at the points; between points up to {:.1} dB near {:.3e} Hz (reported {:.1} dB)", m.zm.len(), m.cm_fit.rms_db, worst, m.cm_fit.between_f, m.cm_fit.between_db);
    assert!(m.cm_fit.rms_db < 1.0);
    // what is reported is what is there
    assert!((m.cm_fit.between_db - worst).abs() < 0.2, "reported {} actual {worst}", m.cm_fit.between_db);
    // the UI warns above 6 dB: the dense table of the other tests shows the same effect, measured the same way
    let fs = grid(30, 1e4, 3e8);
    let dense = model(&part(json!({ "zcm": rows_mag(z_cm, &fs) }))).unwrap();
    eprintln!("NUM dense table: up to {:.1} dB between points near {:.3e} Hz", dense.cm_fit.between_db, dense.cm_fit.between_f);
    assert!(dense.cm_fit.between_db.is_finite());
}
