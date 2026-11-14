//! ngspice export of the extension parts that are plain networks or one nonlinear branch (devices/ext/*): the supercapacitor,
//! the feed-through capacitor, the ferrite bead, crystals and ceramic resonators, and the varistor. Each is the same
//! network the engine builds, element for element. What the engine adds on top that a netlist has no place for is left out and
//! said so in the card's comment: the ferrite's bias derating (it follows the DC current, quasi-statically), the start-up kick of
//! a crystal (an EMF in the first half period, which is not a property of the part), the varistor's energy account.

use super::{comment_text, elem, num};
use crate::circuit::Part;
use crate::math::CrMath as _;
use std::f64::consts::PI;

pub(crate) fn is_ext_network(p: &Part) -> bool {
    match p.kind.as_str() {
        "cap" => p.variant.as_deref() == Some("supercap"),
        "cap3" | "ferrite" | "xtal" | "resonator" | "mov" => true,
        _ => false,
    }
}

/// Write `p` (an `is_ext_network` part); `n(k)` is the SPICE node of pin k. Returns false when it wrote nothing.
pub(crate) fn export(p: &Part, n: &dyn Fn(usize) -> String, out: &mut String) {
    let id = comment_text(&p.id);
    let need = match p.kind.as_str() {
        "cap3" => 3,
        "resonator" => 2,
        _ => 2,
    };
    if p.nets.len() < need {
        out.push_str(&format!("* {id} ({}): {} of {need} pins connected, left out\n", p.kind, p.nets.len()));
        return;
    }
    let r = |t: &str, a: &str, b: &str, v: f64, out: &mut String| out.push_str(&format!("{} {a} {b} {}\n", elem(&format!("{id}_{t}"), 'R'), num(v)));
    let c = |t: &str, a: &str, b: &str, v: f64, out: &mut String| out.push_str(&format!("{} {a} {b} {}\n", elem(&format!("{id}_{t}"), 'C'), num(v)));
    let l = |t: &str, a: &str, b: &str, v: f64, out: &mut String| out.push_str(&format!("{} {a} {b} {}\n", elem(&format!("{id}_{t}"), 'L'), num(v)));
    let nd = |t: &str| format!("{}_{t}", elem(&id, 'X').to_ascii_lowercase());
    match p.kind.as_str() {
        "cap" => {
            // main branch ESR + C, slow branch R2 + C2, leakage (devices/ext/board.rs Supercap)
            let cv = p.num("c", 1.0);
            let esr = p.num("esr", 0.1).max(1e-6);
            let (a, b) = (n(0), n(1));
            out.push_str(&format!("* {id} (supercapacitor): ESR + C, slow branch R2 + C2, leakage\n"));
            let (n1, n2) = (nd("esr"), nd("slow"));
            r("esr", &a, &n1, esr, out);
            c("c", &n1, &b, cv, out);
            r("r2", &a, &n2, p.num("r2", 10.0 * esr), out);
            c("c2", &n2, &b, p.num("c2", 0.1 * cv), out);
            let rl = p.num("rleak", f64::INFINITY);
            if rl.is_finite() {
                r("leak", &a, &b, rl, out);
            }
        }
        "cap3" => {
            // in - [R/2 L/2] - mid - [R/2 L/2] - out, C from mid to the third pin (board.rs Cap3)
            let (rr, ll) = (p.num("rdc", 0.01), p.num("l_thru", 2e-9));
            let cv = p.num("c", 100e-9);
            out.push_str(&format!("* {id} (feed-through capacitor): the through path split in halves with the capacitor at the middle\n"));
            let (m1, mid, m2) = (nd("a"), nd("mid"), nd("b"));
            r("r1", &n(0), &m1, 0.5 * rr, out);
            l("l1", &m1, &mid, 0.5 * ll, out);
            r("r2", &mid, &m2, 0.5 * rr, out);
            l("l2", &m2, &n(1), 0.5 * ll, out);
            c("c", &mid, &n(2), cv, out);
        }
        "ferrite" => {
            // dcr, then L || Rp || Cp (board.rs Ferrite) at zero DC bias
            let z = p.num("z100", 600.0);
            let lv = z / (2.0 * PI * 100e6);
            let fsrf = p.num("f_srf", 1e9);
            let m = nd("bead");
            out.push_str(&format!("* {id} (ferrite bead): exported at zero DC bias; the engine derates L and Rp with the DC current\n"));
            r("dcr", &n(0), &m, p.num("dcr", 0.15).max(1e-6), out);
            l("l", &m, &n(1), lv, out);
            r("rp", &m, &n(1), 1.5 * z, out);
            c("cp", &m, &n(1), 1.0 / ((2.0 * PI * fsrf).cr_powi(2) * lv), out);
        }
        "xtal" | "resonator" => {
            // Butterworth-Van Dyke: ESR and Lm in series with Cm, C0 across (osc.rs Bvd)
            let xtal = p.kind == "xtal";
            let var = p.variant.as_deref();
            let (freq, esr, c0, cm, cl) = if xtal {
                (p.num("freq", 16e6), p.num("esr", 40.0), p.num("c0", 3e-12), p.num("cm", 7e-15), p.num("cl", 18e-12))
            } else {
                let cl_int = p.num("cl_int", 15e-12);
                (p.num("freq", 8e6), p.num("rm", 10.0), p.num("c0", 20e-12), p.num("cm", 2e-12), 0.5 * cl_int)
            };
            let ppm = if xtal { p.num("ppm", 0.0) } else { 0.0 };
            let fs = freq * (1.0 + ppm * 1e-6) / (1.0 + cm / (2.0 * (c0 + cl)));
            let lm = 1.0 / ((2.0 * PI * fs).cr_powi(2) * cm);
            let three = !xtal && var != Some("2pin");
            let (a, b) = if three { (n(0), n(2)) } else { (n(0), n(1)) };
            out.push_str(&format!("* {id} ({}): BVD model, series resonance {} Hz; the engine's start-up kick is not exported\n", p.kind, num(fs)));
            let (m, mm) = (nd("rm"), nd("lm"));
            r("esr", &a, &m, esr, out);
            l("lm", &m, &mm, lm, out);
            c("cm", &mm, &b, cm, out);
            c("c0", &a, &b, c0, out);
            // case and load capacitors: (pin, pin, value) with the engine's 1 nS leakage across each
            let mut extra: Vec<(usize, usize, f64)> = Vec::new();
            if xtal && var == Some("4pin") {
                let cc = p.num("ccase", 0.5e-12);
                extra.push((0, 2, cc));
                extra.push((1, 3, cc));
            }
            if three {
                let cl_int = p.num("cl_int", 15e-12);
                extra.push((0, 1, cl_int));
                extra.push((2, 1, cl_int));
            }
            for (k, &(x, y, v)) in extra.iter().enumerate() {
                if x < p.nets.len() && y < p.nets.len() {
                    c(&format!("x{k}"), &n(x), &n(y), v, out);
                    r(&format!("g{k}"), &n(x), &n(y), 1e9, out);
                }
            }
        }
        _ => {
            // varistor: rb in series, then i = 1 mA sign(v) (|v|/v1)^alpha + 1 pS v across the core, C across the part (prot.rs Mov,
            // exponent cut at 80 as there; ngspice's exp() is linear above 14, so it goes through sp_exp_capped)
            let (v1, alpha, rb, cv) = (p.num("v1ma", 470.0), p.num("alpha", 30.0), p.num("r_bulk", 1.0), p.num("c", 100e-12));
            let m = nd("core");
            out.push_str(&format!("* {id} (varistor): bulk resistance, power-law branch, capacitance (the energy account is the engine's)\n"));
            r("rb", &n(0), &m, rb, out);
            let vv = format!("(V({m}) - {})", if n(1) == "0" { "0".to_string() } else { format!("V({})", n(1)) });
            out.push_str(&format!(
                "{} {m} {} I = ({vv} > 0 ? 1 : -1)*1e-3*{} + 1e-12*{vv}\n",
                elem(&format!("{id}_i"), 'B'),
                n(1),
                crate::export::sp_exp_capped(&format!("{}*ln(max(abs({vv}), 1e-30)/{})", num(alpha), num(v1)), 80.0)
            ));
            c("c", &n(0), &n(1), cv, out);
        }
    }
}
