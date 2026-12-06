//! buzzer and speaker networks (DEVICES_EXT A22, A23).
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;
use std::f64::consts::PI;

/// |Z| at f with a 1 A AC current source.
fn z_at(c: &Circuit, f: f64) -> f64 {
    let r = analysis::ac(c, "I1", f, f, 1).unwrap();
    10f64.powf(r.get("V(a)").unwrap().mag_db[0] / 20.0)
}

fn with_i(kind: &str, variant: Option<&str>, params: &str) -> Circuit {
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![("I1", "idc", &["a", "0"], r#"{"i":0}"#), ("X1", kind, &["a", "0"], params), ("RP", "res", &["a", "0"], r#"{"r":1e9}"#)];
    match variant {
        Some(v) => net_var(&parts, &[("X1", v)]),
        None => net(&parts),
    }
}

#[test]
fn speaker_thiele_small_impedance() {
    let c = with_i("speaker", None, "{}");
    // DC: re = 0.8 z = 6.4; at fs: re + Res = 6.4 + 6.4 * 3 / 0.8 (le adds j 0.094 ohm)
    let res: f64 = 6.4 * 3.0 / 0.8;
    let zfs = ((6.4 + res).powi(2) + (2.0 * PI * 150.0 * 0.1e-3).powi(2)).sqrt();
    assert!(close(z_at(&c, 150.0), zfs, 1e-3), "{}", z_at(&c, 150.0));
    assert!(close(z_at(&c, 1.0), 6.4, 1e-2), "{}", z_at(&c, 1.0));
    // well above fs: re + j w le
    let z10k = (6.4f64.powi(2) + (2.0 * PI * 1e4 * 0.1e-3).powi(2)).sqrt();
    assert!(close(z_at(&c, 1e4), z10k, 2e-2), "{} {z10k}", z_at(&c, 1e4));
}

#[test]
fn speaker_power_rating() {
    let c = net(&[("V1", "vsin", &["a", "0"], r#"{"amp":7,"freq":1000}"#), ("X1", "speaker", &["a", "0"], "{}")]);
    let w = analysis::tran(&c, 0.1, 2e-5).unwrap();
    assert!(w.diags.iter().any(|d| d.code == "W_RATING" && d.message.starts_with("X1 power ")), "{:?}", w.diags);
}

#[test]
fn buzzers() {
    // magnetic: r + j w l + Rm at f0
    let c = with_i("buzzer", None, "{}");
    let w0 = 2.0 * PI * 2700.0;
    let z = ((16.0f64 + 16.0).powi(2) + (w0 * 1.5e-3).powi(2)).sqrt();
    assert!(close(z_at(&c, 2700.0), z, 1e-3), "{} {z}", z_at(&c, 2700.0));
    // piezo: impedance minimum at the motional resonance f0
    let c = with_i("buzzer", Some("piezo"), "{}");
    let fs: Vec<f64> = (0..400).map(|k| 3600.0 + 2.0 * k as f64).collect();
    let zs: Vec<f64> = fs.iter().map(|&f| z_at(&c, f)).collect();
    let k = (0..zs.len()).min_by(|&a, &b| zs[a].partial_cmp(&zs[b]).unwrap()).unwrap();
    // hand BVD: C0 = 20 nF || (Rm + j w Lm + 1 / (j w Cm)), Cm = C0 / 5, Lm = 1 / (w0^2 Cm), Rm = w0 Lm / 8
    let (c0, cm) = (20e-9, 4e-9);
    let w0 = 2.0 * PI * 4000.0;
    let lm = 1.0 / (w0 * w0 * cm);
    let rm = w0 * lm / 8.0;
    let zh = |f: f64| {
        let w = 2.0 * PI * f;
        let (zr, zi) = (rm, w * lm - 1.0 / (w * cm));
        // y = j w c0 + 1 / z
        let d = zr * zr + zi * zi;
        let (yr, yi) = (zr / d, -zi / d + w * c0);
        1.0 / (yr * yr + yi * yi).sqrt()
    };
    let kh = (0..fs.len()).min_by(|&a, &b| zh(fs[a]).partial_cmp(&zh(fs[b])).unwrap()).unwrap();
    assert_eq!(k, kh, "{} vs {}", fs[k], fs[kh]);
    assert!(close(zs[k], zh(fs[k]), 1e-3));
    // active: polarised resistor above v_min
    let op = |v: f64| {
        let vp = format!(r#"{{"v":{v}}}"#);
        let c = net_var(&[("V1", "vdc", &["a", "0"], &vp), ("X1", "buzzer", &["a", "0"], "{}")], &[("X1", "active")]);
        let op = analysis::op(&c).unwrap();
        op.pin_i[op.part_ids.iter().position(|p| p == "X1").unwrap()][0]
    };
    assert!(close(op(5.0), 30e-3, 1e-3), "{}", op(5.0));
    assert!(op(2.0).abs() < 1e-4 && op(-5.0).abs() < 1e-6, "{} {}", op(2.0), op(-5.0));
}

/// A bridge-tied class D amplifier driving a speaker, shut down (SD low) while 0.1 A flows in the voice coil: E_SINGULAR
/// at the SD edge. The outputs went to 1 GOhm with nowhere for the coil current to go but the leak (a kick of kV, and
/// the class D supply model turned it into an absurd supply current). The output stage's body diodes now take it back
/// to the supply: the outputs stay within the rails +- 0.6 V, the coil current dies within microseconds, and the run
/// goes on in shutdown (DEVICES_EXT audioamp).
#[test]
fn btl_shutdown_into_a_speaker_keeps_its_outputs_clamped() {
    let c = net_var(
        &[
            ("VS", "vdc", &["vdd", "0"], r#"{"v":3.7}"#),
            ("VIN", "vsin", &["in", "0"], r#"{"amp":0.1,"freq":1000}"#),
            ("VSD", "vpwl", &["sd", "0"], r#"{"points":[[0,3.7],[0.004,3.7],[0.0041,0],[0.006,0]]}"#),
            ("U1", "audioamp", &["in", "0", "op", "on", "vdd", "0", "sd"], r#"{"gain":12,"rail":0.3,"iq":0.004}"#),
            ("SP", "speaker", &["op", "on"], r#"{"z":8}"#),
        ],
        &[("U1", "btl")],
    );
    let w = analysis::tran(&c, 0.006, 2.5e-5).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(w.diags.iter().all(|d| !d.is_error()), "{:?}", w.diags);
    let (op, on, isp) = (wave(&w, "V(op)"), wave(&w, "V(on)"), wave(&w, "I(SP)"));
    // on: the speaker carries the tone (1.2 V peak across it, about 0.1 A)
    let before = w.t.iter().zip(isp).filter(|(t, _)| **t > 0.002 && **t < 0.004).map(|(_, i)| i.abs()).fold(0.0, f64::max);
    assert!(before > 0.05, "speaker current before shutdown {before}");
    for (k, &t) in w.t.iter().enumerate() {
        assert!(op[k] > -0.7 && op[k] < 4.4 && on[k] > -0.7 && on[k] < 4.4, "outputs {} / {} V at {t}", op[k], on[k]);
    }
    // shut down: no current in the speaker 0.2 ms after SD fell
    let after = w.t.iter().zip(isp).filter(|(t, _)| **t > 0.0045).map(|(_, i)| i.abs()).fold(0.0, f64::max);
    assert!(after < 1e-6, "speaker current in shutdown {after}");
}
