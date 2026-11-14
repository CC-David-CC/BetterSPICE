//! ngspice export of the behavioural logic parts (devices/logic.rs): not, and, or, nand, nor, xor, dff, counter4, jkff,
//! tff, dlatch, srlatch, as XSPICE digital primitives between an adc_bridge and a dac_bridge.
//!
//! The engine's electrical model, and how each piece goes out:
//! - inputs read high above vdd/2 and draw no current: an adc_bridge with `in_low = in_high = vdd/2` (no load either);
//! - the logic itself: XSPICE gates and flip-flops (d_dff, d_jkff, d_tff, d_dlatch); the counter is four d_tff in a
//!   synchronous chain; where the engine defines a case XSPICE leaves unknown (set and reset of a flip-flop together,
//!   S = R = 1 of the latch) a few gates around the primitive give the engine's answer;
//! - every output edge starts tpd/2 after the input crossing and lasts tpd: the digital path delays add up to tpd/2,
//!   the dac_bridge ramps 0..1 linearly over tpd, and a B source maps the ramp through the engine's smoothstep
//!   (devices/num.rs) to 0..vdd, so the edge has the engine's shape, not only its timing;
//! - the output is that source behind `rout` to the pin (the engine's Norton source, ground referenced);
//! - power-up state: q low, counter 0 (`ic = 0`), like the engine.

use super::{comment_text, elem, num};
use crate::circuit::Part;

/// Delay of one internal digital stage (XSPICE needs a delay above zero): small next to any tpd (>= 10 ps).
const EPS: f64 = 1e-12;

/// The logic kinds this file exports.
pub(crate) fn is_logic(kind: &str) -> bool {
    matches!(kind, "not" | "and" | "or" | "nand" | "nor" | "xor" | "dff" | "counter4" | "jkff" | "tff" | "dlatch" | "srlatch")
}

/// Input and output pin counts (devices/logic.rs `Logic::new`, docs/DEVICES.md pin order).
fn pins(kind: &str) -> (usize, usize) {
    match kind {
        "not" => (1, 1),
        "dff" | "dlatch" | "srlatch" => (2, 2),
        "jkff" => (5, 2),
        "tff" => (4, 2),
        "counter4" => (1, 4),
        _ => (2, 1),
    }
}

/// Write part `p` (a logic kind, `is_logic`) to `out` / `models`; `n(k)` is the SPICE node of pin k.
pub(crate) fn export(p: &Part, n: &dyn Fn(usize) -> String, out: &mut String, models: &mut String) {
    let id = &comment_text(&p.id);
    let kind = p.kind.as_str();
    let vdd = p.num("vdd", 5.0);
    let tpd = p.num("tpd", 1e-8).max(1e-11);
    let rout = p.num("rout", 50.0).max(1e-3);
    let (ni, no) = pins(kind);
    if p.nets.len() < ni + no {
        out.push_str(&format!("* {id} ({kind}): {} of {} pins connected, left out\n", p.nets.len(), ni + no));
        return;
    }
    let a = elem(id, 'A');
    // digital and internal node names, private to this part
    let d = |s: &str| format!("{}_{s}", a.to_ascii_lowercase());
    let i = |k: usize| d(&format!("i{k}"));
    let o = |k: usize| d(&format!("o{k}"));
    let m = |s: &str| format!("{a}_{s}");
    out.push_str(&format!(
        "* {id} ({kind}): XSPICE digital, threshold {} V, outputs 0 / {} V behind {} ohm, edges {} s after the input over {} s\n",
        num(0.5 * vdd),
        num(vdd),
        num(rout),
        num(0.5 * tpd),
        num(tpd)
    ));
    // analog inputs -> digital
    let ins: Vec<String> = (0..ni).map(n).collect();
    let dins: Vec<String> = (0..ni).map(i).collect();
    out.push_str(&format!("{a}_ADC [{}] [{}] {}\n", ins.join(" "), dins.join(" "), m("adc")));
    // the engine reads high strictly above vdd/2; the adc_bridge reads high at in_high itself, so in_high sits one part in
    // 1e12 above (an input exactly at vdd/2, a DC sweep point, then reads low in both)
    let vth = 0.5 * vdd;
    let hi = vth + (vth.abs() * 1e-12).max(1e-15);
    models.push_str(&format!(".model {} adc_bridge(in_low={} in_high={} rise_delay={e} fall_delay={e})\n", m("adc"), num(vth), num(hi), e = num(EPS)));
    // The adc_bridge reads its input at ngspice's accepted time points and does not look for the crossing between two
    // of them, so an edge came late by up to one time step (1.9 ns at a 2 ns max step, more at the long steps of a slow
    // circuit); the engine locates the crossing. A sentinel per input makes ngspice find it too: a 1 pF capacitor on its
    // own node (nothing in the circuit sees it), charged to tanh((v - vdd/2) / (0.01 vdd)) by a B source. Its charge
    // jumps at the crossing, so the truncation-error control shortens the step that would jump over it until the step
    // lands on it (the gate delay then comes out within 0.03 ns of tpd at reltol 1e-6, 1.9 ns off without). Sharper
    // sentinels (tanh over 0.001 vdd, or 10 pF) made ngspice stall on a switching circuit (solenoid-pwm-hold).
    let w = num((1e-2 * vdd.abs()).max(1e-6));
    for (k, net) in ins.iter().enumerate() {
        if net == "0" || ins[..k].contains(net) {
            continue;
        }
        let s = d(&format!("s{k}"));
        out.push_str(&format!("{}_S{k} {s} 0 V = tanh((V({net}) - {})/{w})\n", elem(id, 'B'), num(0.5 * vdd)));
        out.push_str(&format!("{}_S{k} {s} 0 1e-12\n", elem(id, 'C')));
    }
    // the logic: every path from an input crossing to the dac adds up to tpd/2
    let half = 0.5 * tpd;
    let gate = |models: &mut String, name: &str, prim: &str, delay: f64| {
        models.push_str(&format!(".model {} {prim}(rise_delay={d} fall_delay={d})\n", m(name), d = num(delay.max(EPS))));
    };
    // a constant low (unused set / reset pins) and high (a counter stage that always toggles)
    let low = |out: &mut String, models: &mut String| {
        out.push_str(&format!("{a}_LO {} {}\n", d("lo"), m("lo")));
        models.push_str(&format!(".model {} d_pulldown\n", m("lo")));
        d("lo")
    };
    let ff_model = |models: &mut String, name: &str, prim: &str, delay: f64, data: bool| {
        let dl = num(delay.max(EPS));
        let first = if data { format!("data_delay={dl} enable_delay={dl}") } else { format!("clk_delay={dl}") };
        models.push_str(&format!(".model {} {prim}({first} set_delay={dl} reset_delay={dl} ic=0 rise_delay={e} fall_delay={e})\n", m(name), e = num(EPS)));
    };
    match kind {
        "not" => {
            out.push_str(&format!("{a}_G {} {} {}\n", i(0), o(0), m("g")));
            gate(models, "g", "d_inverter", half - EPS);
        }
        "and" | "or" | "nand" | "nor" | "xor" => {
            out.push_str(&format!("{a}_G [{} {}] {} {}\n", i(0), i(1), o(0), m("g")));
            gate(models, "g", &format!("d_{kind}"), half - EPS);
        }
        "dff" => {
            // d, clk -> q, qn; no set / reset pins
            let lo = low(out, models);
            out.push_str(&format!("{a}_FF {} {} {lo} {lo} {} {} {}\n", i(0), i(1), o(0), o(1), m("ff")));
            ff_model(models, "ff", "d_dff", half - 2.0 * EPS, false);
        }
        "dlatch" => {
            // d, en -> q, qn: transparent while en is high
            let lo = low(out, models);
            out.push_str(&format!("{a}_FF {} {} {lo} {lo} {} {} {}\n", i(0), i(1), o(0), o(1), m("ff")));
            ff_model(models, "ff", "d_dlatch", half - 2.0 * EPS, true);
        }
        "jkff" | "tff" => {
            // jkff: j, clk, k, set, rst; tff: t, clk, set, rst. Set and reset are asynchronous and active high. The engine
            // with both active: q and qn both high, the stored bit kept and clock edges ignored. XSPICE has no answer for
            // that (unknown), so the primitive gets set = s & !r, reset = r & !s, and its j / k / t inputs masked by !s
            // (with s alone active they do not matter, with both they read 00 = hold); q and qn are ORed with s & r.
            let jk = kind == "jkff";
            let (ks, kr) = if jk { (3, 4) } else { (2, 3) };
            let (s, r) = (i(ks), i(kr));
            let e = |models: &mut String, name: &str, prim: &str| gate(models, name, prim, EPS);
            out.push_str(&format!("{a}_GS [{s} ~{r}] {} {}\n", d("s"), m("and")));
            out.push_str(&format!("{a}_GR [~{s} {r}] {} {}\n", d("r"), m("and")));
            out.push_str(&format!("{a}_GC {} {} {}\n", i(1), d("c"), m("buf")));
            out.push_str(&format!("{a}_GJ [{} ~{s}] {} {}\n", i(0), d("j"), m("and")));
            if jk {
                out.push_str(&format!("{a}_GK [{} ~{s}] {} {}\n", i(2), d("k"), m("and")));
                out.push_str(&format!("{a}_FF {} {} {} {} {} {} {} {}\n", d("j"), d("k"), d("c"), d("s"), d("r"), d("q"), d("qn"), m("ff")));
            } else {
                out.push_str(&format!("{a}_FF {} {} {} {} {} {} {}\n", d("j"), d("c"), d("s"), d("r"), d("q"), d("qn"), m("ff")));
            }
            e(models, "and", "d_and");
            e(models, "buf", "d_buffer");
            e(models, "or", "d_or");
            // input stage EPS, primitive delay + its output EPS, output OR EPS
            ff_model(models, "ff", if jk { "d_jkff" } else { "d_tff" }, half - 4.0 * EPS, false);
            out.push_str(&format!("{a}_GB [{s} {r}] {} {}\n", d("sr"), m("both")));
            gate(models, "both", "d_and", half - 2.0 * EPS);
            out.push_str(&format!("{a}_OQ [{} {}] {} {}\n", d("q"), d("sr"), o(0), m("or")));
            out.push_str(&format!("{a}_ON [{} {}] {} {}\n", d("qn"), d("sr"), o(1), m("or")));
        }
        "srlatch" => {
            // s, r -> q, qn (the NOR pair): a d_dlatch with data = s & !r and enable = s | r (r wins the stored bit, so
            // the input released last wins and a release of both together leaves it reset); q and qn both low while
            // s = r = 1: q is the stored bit (0 then), qn is ANDed with !(s & r)
            let lo = low(out, models);
            out.push_str(&format!("{a}_GD [{} ~{}] {} {}\n", i(0), i(1), d("d"), m("and")));
            out.push_str(&format!("{a}_GE [{} {}] {} {}\n", i(0), i(1), d("en"), m("or")));
            out.push_str(&format!("{a}_FF {} {} {lo} {lo} {} {} {}\n", d("d"), d("en"), d("q"), d("qn"), m("ff")));
            out.push_str(&format!("{a}_OQ {} {} {}\n", d("q"), o(0), m("buf")));
            out.push_str(&format!("{a}_GB [{} {}] {} {}\n", i(0), i(1), d("nsr"), m("both")));
            out.push_str(&format!("{a}_ON [{} {}] {} {}\n", d("qn"), d("nsr"), o(1), m("and")));
            gate(models, "and", "d_and", EPS);
            gate(models, "or", "d_or", EPS);
            gate(models, "buf", "d_buffer", EPS);
            ff_model(models, "ff", "d_dlatch", half - 4.0 * EPS, true);
            gate(models, "both", "d_nand", half - 2.0 * EPS);
        }
        _ => {
            // counter4: clk -> q0..q3, counts up on the rising clock edge; four toggle flip-flops on the one clock,
            // stage k toggling while q0..q(k-1) are all high (synchronous: all bits change together)
            let lo = low(out, models);
            out.push_str(&format!("{a}_HI {} {}\n", d("hi"), m("hi")));
            models.push_str(&format!(".model {} d_pullup\n", m("hi")));
            for k in 0..4 {
                let t = match k {
                    0 => d("hi"),
                    1 => o(0),
                    _ => {
                        let prev: Vec<String> = (0..k).map(o).collect();
                        out.push_str(&format!("{a}_GT{k} [{}] {} {}\n", prev.join(" "), d(&format!("t{k}")), m("and")));
                        d(&format!("t{k}"))
                    }
                };
                out.push_str(&format!("{a}_FF{k} {t} {} {lo} {lo} {} {} {}\n", i(0), o(k), d(&format!("n{k}")), m("ff")));
            }
            gate(models, "and", "d_and", EPS);
            ff_model(models, "ff", "d_tff", half - 2.0 * EPS, false);
        }
    }
    // input capacitance (the engine puts it from each input to ground)
    if p.num("cin", 0.0) > 0.0 {
        for k in 0..ni {
            out.push_str(&format!("{}_CI{k} {} 0 {}\n", elem(id, 'C'), n(k), num(p.num("cin", 0.0))));
        }
    }
    // digital -> 0..1 ramp over tpd -> smoothstep to 0..vdd -> rout -> pin
    let douts: Vec<String> = (0..no).map(o).collect();
    let us: Vec<String> = (0..no).map(|k| d(&format!("u{k}"))).collect();
    out.push_str(&format!("{a}_DAC [{}] [{}] {}\n", douts.join(" "), us.join(" "), m("dac")));
    models.push_str(&format!(".model {} dac_bridge(out_low=0 out_high=1 out_undef=0.5 t_rise={t} t_fall={t})\n", m("dac"), t = num(tpd)));
    for k in 0..no {
        let pin = n(ni + k);
        let v = d(&format!("v{k}"));
        let u = format!("min(max(V({}), 0), 1)", us[k]);
        // output levels vol / voh (0 and vdd unless the part sets them)
        let (vol, voh) = if p.has("voh") || p.has("vol") { (p.num("vol", 0.0), p.num("voh", vdd)) } else { (0.0, vdd) };
        if vol == 0.0 {
            out.push_str(&format!("{}_O{k} {v} 0 V = {}*({u})*({u})*(3 - 2*({u}))\n", elem(id, 'B'), num(voh)));
        } else {
            out.push_str(&format!("{}_O{k} {v} 0 V = {} + {}*({u})*({u})*(3 - 2*({u}))\n", elem(id, 'B'), num(vol), num(voh - vol)));
        }
        out.push_str(&format!("{}_O{k} {v} {pin} {}\n", elem(id, 'R'), num(rout)));
    }
}

/// Nets that only logic inputs touch (an open set / reset pin, a dangling wire): the engine holds such a net at 0 V
/// and the input reads low; in ngspice nothing would define its voltage (no element stamps it), so it gets a 1 GOhm
/// tie to ground, which carries no current and keeps it at 0 V. `names` are the SPICE net names.
pub(crate) fn open_input_ties(c: &crate::circuit::Circuit, names: &[String], out: &mut String) {
    let mut seen = vec![0usize; c.nets.len()];
    let mut only_inputs = vec![true; c.nets.len()];
    for p in &c.parts {
        let ni = if is_logic(&p.kind) { pins(&p.kind).0 } else { 0 };
        for (k, &n) in p.nets.iter().enumerate() {
            if n < seen.len() {
                seen[n] += 1;
                only_inputs[n] &= k < ni;
            }
        }
    }
    for (n, net) in c.nets.iter().enumerate().skip(1) {
        // every pin of the net is among the parts given (a deck without some of them, like the accurate run's
        // vendor-less rest, sees fewer and leaves the net alone)
        if seen[n] > 0 && only_inputs[n] && seen[n] == net.pins.len() {
            out.push_str(&format!("R_LOGIC_OPEN_{} {} 0 1e9\n", names[n], names[n]));
        }
    }
}
