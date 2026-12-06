//! RV2-6 (0.8.0): a MOSFET with every terminal held by a source and a strong reverse body bias.
//!
//! NMOS level 1 (vto 0.4, L 2u, W 50u, nsub 1e17, tox 50n, uo 300), drain on 0.4 V through 1 nOhm, gate 5 V, source at
//! ground, bulk at -3 V. ngspice-47 on the exported deck gives I(VDD) = -3.387e-4 A (drain at +0.4 V) and +4.797e-4 A
//! (drain at -0.4 V, reverse mode), and for levels 2 and 3 of the same card the currents in the table below (ngspice-47,
//! the deck's LEVEL changed). Before the fix the engine gave I(VDD) = 0 at +0.4 V (and 4.029e-4 A as the MOSFET's own
//! drain pin current) and the wrong sign at -0.4 V, after 2 Newton iterations. The closed form agrees: vth = 0.4 + gamma
//! (sqrt(phi + 3) - sqrt(phi)) = 3.17 V with gamma 2.638 and phi 0.814 from nsub and tox, and Id = beta (1 + lambda vds)
//! ((vgs - vth) vds - vds^2 / 2) = 3.387e-4 A.
use crate::common;
use bs_engine::analysis::op;
use common::*;

const CARD: &str = r#""level":LV,"vto":0.4,"l":0.000002,"w":0.00005,"nsub":100000000000000000,"tox":5e-8,"uo":300,"lambda":0.01"#;

fn id(level: u32, vd: f64, vb: f64) -> (f64, u32) {
    let card = format!("{{{}}}", CARD.replace("LV", &level.to_string()));
    let c = net(&[
        ("VDD", "vdc", &["n0", "0"], &format!("{{\"v\":{vd}}}")),
        ("RD", "res", &["n0", "d"], r#"{"r":1e-9}"#),
        ("M1", "nmos:4pin", &["d", "g", "0", "b"], &card),
        ("VG", "vdc", &["g", "0"], r#"{"v":5}"#),
        ("VB", "vdc", &["b", "0"], &format!("{{\"v\":{vb}}}")),
    ]);
    let r = op(&c).unwrap();
    let k = r.part_ids.iter().position(|p| p == "VDD").unwrap();
    (r.pin_i[k][0], r.iters)
}

#[test]
fn fixed_terminals_with_reverse_body_bias_match_ngspice() {
    // (level, vd, vb, ngspice I(VDD) as the current into the source's + pin)
    let cases = [
        (1, 0.4, -3.0, -3.387331962585449e-4),
        (1, -0.4, -3.0, 4.796981811523437e-4),
        (2, 0.4, -3.0, -3.111362457275390e-4),
        (2, -0.4, -3.0, 4.506111145019531e-4),
        (3, 0.4, -3.0, -3.232955932617187e-4),
        (3, -0.4, -3.0, 4.630088806152344e-4),
    ];
    for (lv, vd, vb, want) in cases {
        let (got, it) = id(lv, vd, vb);
        eprintln!("level {lv} vd {vd} vb {vb}: {got:e} in {it} iterations, ngspice {want:e}");
        assert!((got - want).abs() < 1e-3 * want.abs() + 1e-9, "level {lv} vd {vd} vb {vb}: {got:e}, ngspice {want:e}");
    }
}
