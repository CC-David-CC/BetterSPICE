//! ngspice netlist export for the exact device class (verification).
//!
//! Every exact-class part is written with all of its parameters explicit,
//! so ngspice defaults never differ from ours. Parts of the approximate
//! class (op-amps, power blocks, logic, controllers) are written as comments.

use crate::circuit::{Circuit, Part};

/// SPICE node name of a net: "0" for ground, else a sanitized net name.
pub fn spice_net_name(c: &Circuit, n: usize) -> String {
    spice_net_names(c).swap_remove(n)
}

/// `spice_net_name` of every net at once (linear time; a board has thousands of nets and
/// tens of thousands of pins, so a scan per pin would be quadratic). Nets are unique by
/// construction, but names can collide after sanitizing, and ngspice node names are
/// case-insensitive ("Out" and "OUT" would silently be one node): colliding nets get `_<id>`.
pub fn spice_net_names(c: &Circuit) -> Vec<String> {
    use std::collections::HashMap;
    let clean = |raw: &str| -> String { raw.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '_' { ch } else { '_' }).collect() };
    let cleaned: Vec<String> = c.nets.iter().map(|n| clean(&n.name)).collect();
    let mut count: HashMap<String, usize> = HashMap::new();
    for s in cleaned.iter().skip(1) {
        *count.entry(s.to_ascii_lowercase()).or_insert(0) += 1;
    }
    (0..c.nets.len())
        .map(|n| {
            if n == 0 {
                return "0".to_string();
            }
            let mut s = cleaned[n].clone();
            if s.is_empty() || s == "0" || s.eq_ignore_ascii_case("gnd") {
                s = format!("n{n}");
            }
            if count.get(&cleaned[n].to_ascii_lowercase()).copied().unwrap_or(0) > 1 {
                s = format!("{s}_{n}");
            }
            s
        })
        .collect()
}

pub(crate) fn num(x: f64) -> String {
    if x == 0.0 {
        "0".into()
    } else {
        format!("{x:e}")
    }
}

fn elem(id: &str, prefix: char) -> String {
    let up = id.to_ascii_uppercase();
    let clean: String = up.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '_' { ch } else { '_' }).collect();
    if clean.starts_with(prefix) {
        clean
    } else {
        format!("{prefix}{clean}")
    }
}

/// Write an ngspice netlist (no analysis lines; append `.op`, `.tran`, ... and `.end`).
pub fn to_spice(c: &Circuit) -> String {
    to_spice_ac(c, None)
}

/// Like `to_spice`, with `AC 1` on the source `ac_source` (for `.ac`).
pub fn to_spice_ac(c: &Circuit, ac_source: Option<&str>) -> String {
    let mut out = String::new();
    let title = if c.file.name.is_empty() { "BetterSPICE export".to_string() } else { c.file.name.clone() };
    out.push_str(&format!("* {title}\n* exported by bs-engine for ngspice\n"));
    let mut models = String::new();
    let names = spice_net_names(c);
    for p in &c.parts {
        part_lines(&names, p, &mut out, &mut models, ac_source == Some(p.id.as_str()));
    }
    out.push_str(&models);
    out
}

/// Netlist with analysis lines and `.end`, e.g. `to_spice_deck(c, &[".op"])`.
pub fn to_spice_deck(c: &Circuit, analyses: &[&str]) -> String {
    let mut s = to_spice(c);
    let uic = crate::analysis::needs_uic(c);
    for a in analyses {
        s.push_str(a);
        // the engine starts a transient with ic like ngspice's uic
        if uic && a.trim_start().to_ascii_lowercase().starts_with(".tran") && !a.to_ascii_lowercase().contains("uic") {
            s.push_str(" uic");
        }
        s.push('\n');
    }
    s.push_str(".end\n");
    s
}

fn part_lines(names: &[String], p: &Part, out: &mut String, models: &mut String, ac: bool) {
    let n = |k: usize| names[p.nets[k]].clone();
    let id = &p.id;
    match p.kind.as_str() {
        // the first symbol of an isolated ground domain carries the barrier to the main ground
        "gnd" if p.has("_iso") => {
            out.push_str(&format!("{}_ISO {} 0 {}\n", elem(id, 'R'), n(0), num(p.num("r_iso", crate::circuit::ISO_R_DEFAULT))));
            let c = p.num("c_iso", crate::circuit::ISO_C_DEFAULT);
            if c > 0.0 {
                out.push_str(&format!("{}_ISO {} 0 {}\n", elem(id, 'C'), n(0), num(c)));
            }
        }
        "gnd" => {}
        "res" => out.push_str(&format!("{} {} {} {}\n", elem(id, 'R'), n(0), n(1), num(p.num("r", 1000.0)))),
        "pot" => {
            let (ra, rb) = crate::devices::passive::pot_split(p.variant.as_deref(), p.num("r", 1e4), p.num("pos", 0.5), p.num("r_end", 0.005 * p.num("r", 1e4)).max(0.0));
            out.push_str(&format!("{}A {} {} {}\n", elem(id, 'R'), n(0), n(2), num(ra)));
            out.push_str(&format!("{}B {} {} {}\n", elem(id, 'R'), n(2), n(1), num(rb)));
        }
        "cap" => {
            let esr = p.num("esr", 0.0);
            let top = if esr > 0.0 {
                let mid = format!("{}_esr", elem(id, 'C'));
                out.push_str(&format!("{}_ESR {} {} {}\n", elem(id, 'R'), n(0), mid, num(esr)));
                mid
            } else {
                n(0)
            };
            let ic = if p.has("ic") { format!(" IC={}", num(p.num("ic", 0.0))) } else { String::new() };
            out.push_str(&format!("{} {} {} {}{}\n", elem(id, 'C'), top, n(1), num(p.num("c", 1e-6)), ic));
        }
        "wireseg" => match crate::devices::wireseg::as_ind(p) {
            // a plain wire is its series resistance and self-inductance (devices/wireseg.rs)
            Ok(q) => {
                let mid = format!("{}_dcr", elem(id, 'L'));
                out.push_str(&format!("{}_DCR {} {} {}
", elem(id, 'R'), mid, n(1), num(q.num("dcr", 0.0))));
                out.push_str(&format!("{} {} {} {}
", elem(id, 'L'), n(0), mid, num(q.num("l", 1e-6))));
            }
            Err(d) => out.push_str(&format!("* {} (wireseg): {}
", id, d.message)),
        },
        "ind" => {
            let dcr = p.num("dcr", 0.0);
            let bot = if dcr > 0.0 {
                let mid = format!("{}_dcr", elem(id, 'L'));
                out.push_str(&format!("{}_DCR {} {} {}\n", elem(id, 'R'), mid, n(1), num(dcr)));
                mid
            } else {
                n(1)
            };
            let ic = if p.has("ic") { format!(" IC={}", num(p.num("ic", 0.0))) } else { String::new() };
            out.push_str(&format!("{} {} {} {}{}\n", elem(id, 'L'), n(0), bot, num(p.num("l", 1e-3)), ic));
        }
        "xfmr" => {
            let lp = p.num("lp", 1e-3);
            let ratio = p.num("ratio", 1.0);
            let k = p.num("k", 0.999).clamp(0.0, 0.999999);
            let (l1, l2) = (format!("{}_P", elem(id, 'L')), format!("{}_S", elem(id, 'L')));
            // the engine's windings carry 1 uOhm (keeps a source across a winding well posed): export it
            let (m1, m2) = (format!("{}_p", elem(id, 'X')), format!("{}_s", elem(id, 'X')));
            out.push_str(&format!("{}_RP {} {} 1e-6\n", elem(id, 'R'), n(0), m1));
            out.push_str(&format!("{}_RS {} {} 1e-6\n", elem(id, 'R'), n(2), m2));
            out.push_str(&format!("{} {} {} {}\n", l1, m1, n(1), num(lp)));
            out.push_str(&format!("{} {} {} {}\n", l2, m2, n(3), num(lp * ratio * ratio)));
            out.push_str(&format!("{} {} {} {}\n", elem(id, 'K'), l1, l2, num(k)));
        }
        "switch" => {
            let r = if p.num("closed", 1.0) != 0.0 { p.num("ron", 0.01) } else { p.num("roff", 1e9) };
            out.push_str(&format!("{} {} {} {}\n", elem(id, 'R'), n(0), n(1), num(r)));
        }
        "vdc" | "vsin" | "vpulse" | "vpwl" | "vfunc" | "vsquare" | "battery" => {
            let spec = source_spec(p, ac);
            let name = elem(id, 'V');
            if p.kind == "battery" && p.num("r", 0.05) > 0.0 {
                let mid = format!("{}_int", name);
                out.push_str(&format!("{} {} {} {}\n", name, mid, n(1), spec));
                out.push_str(&format!("{}_R {} {} {}\n", elem(id, 'R'), n(0), mid, num(p.num("r", 0.05))));
            } else {
                out.push_str(&format!("{} {} {} {}\n", name, n(0), n(1), spec));
            }
        }
        "idc" | "isin" | "ifunc" => {
            // ours: current leaves + into the circuit; SPICE: it leaves n-
            out.push_str(&format!("{} {} {} {}\n", elem(id, 'I'), n(1), n(0), source_spec(p, ac)));
        }
        "vcvs" => out.push_str(&format!("{} {} {} {} {} {}\n", elem(id, 'E'), n(0), n(1), n(2), n(3), num(p.num("gain", 1.0)))),
        "vccs" => out.push_str(&format!("{} {} {} {} {} {}\n", elem(id, 'G'), n(0), n(1), n(2), n(3), num(p.num("gm", 1e-3)))),
        // H / F name a voltage source: the sense port becomes a 0 V source from s+ to s- (current into s+ is positive)
        "ccvs" | "cccs" => {
            let vs = elem(&format!("{id}_sense"), 'V');
            out.push_str(&format!("{} {} {} 0\n", vs, n(2), n(3)));
            let (pre, val) = if p.kind == "ccvs" { ('H', p.num("rt", 1000.0)) } else { ('F', p.num("gain", 1.0)) };
            out.push_str(&format!("{} {} {} {} {}\n", elem(id, pre), n(0), n(1), vs, num(val)));
        }
        "diode" | "led" => {
            let md = crate::devices::semi::DiodeModel::from_part(p, p.kind == "led");
            let mname = format!("DM_{}", elem(id, 'D'));
            out.push_str(&format!("{} {} {} {}{}
", elem(id, 'D'), n(0), n(1), mname, md.spice_instance()));
            models.push_str(&format!(".model {} D({})
", mname, md.spice_params()));
        }
        "npn" | "pnp" => {
            let md = crate::devices::semi::BjtModel::from_part(p);
            let mname = format!("QM_{}", elem(id, 'Q'));
            // prebias: R1 in series with the base, R2 from the inner base to the emitter (devices/semi/bjt.rs PreBias)
            let base = if p.variant.as_deref() == Some("prebias") {
                let bi = format!("{}_bi", elem(id, 'Q'));
                out.push_str(&format!("{}_R1 {} {} {}\n", elem(id, 'R'), n(1), bi, num(p.num("r1", 10e3).max(1e-3))));
                let r2 = p.num("r2", 10e3);
                if r2 > 0.0 {
                    out.push_str(&format!("{}_R2 {} {} {}\n", elem(id, 'R'), bi, n(2), num(r2)));
                }
                bi
            } else {
                n(1)
            };
            out.push_str(&format!("{} {} {} {} {}{}
", elem(id, 'Q'), n(0), base, n(2), mname, md.spice_instance()));
            models.push_str(&format!(".model {} {}({})
", mname, p.kind.to_ascii_uppercase(), md.spice_params()));
        }
        "nmos" | "pmos" if crate::devices::semi::is_vdmos(p) => {
            let md = crate::devices::semi::VdmosModel::from_part(p);
            let mname = format!("MV_{}", elem(id, 'M'));
            out.push_str(&format!("{} {} {} {} {}{}
", elem(id, 'M'), n(0), n(1), n(2), mname, md.spice_instance()));
            models.push_str(&format!(".model {} VDMOS({})
", mname, md.spice_params()));
        }
        "nmos" | "pmos" => {
            let md = crate::devices::semi::MosModel::from_part(p);
            let pm = md.pmos;
            let b = if p.nets.len() >= 4 { n(3) } else { n(2) };
            let mname = format!("MM_{}", elem(id, 'M'));
            out.push_str(&format!("{} {} {} {} {} {}{}
", elem(id, 'M'), n(0), n(1), n(2), b, mname, md.spice_instance()));
            models.push_str(&format!(".model {} {}({})
", mname, if pm { "PMOS" } else { "NMOS" }, md.spice_params()));
            if md.body {
                let (a, k) = if pm { (n(0), n(2)) } else { (n(2), n(0)) };
                out.push_str(&format!("{}_BODY {} {} DBODY_{}
", elem(id, 'D'), a, k, elem(id, 'M')));
                models.push_str(&format!(".model DBODY_{} D(IS=1e-12 N=1)
", elem(id, 'M')));
            }
            if md.cgs_ext > 0.0 {
                out.push_str(&format!("{}_GS {} {} {}
", elem(id, 'C'), n(1), n(2), num(md.cgs_ext)));
            }
            if md.cgd_ext > 0.0 {
                out.push_str(&format!("{}_GD {} {} {}
", elem(id, 'C'), n(1), n(0), num(md.cgd_ext)));
            }
        }
        "njf" | "pjf" => {
            let md = crate::devices::semi::JfetModel::from_part(p);
            let mname = format!("JM_{}", elem(id, 'J'));
            out.push_str(&format!("{} {} {} {} {}{}
", elem(id, 'J'), n(0), n(1), n(2), mname, md.spice_instance()));
            models.push_str(&format!(".model {} {}({})
", mname, if md.pjf { "PJF" } else { "NJF" }, md.spice_params()));
        }
        "tline" | "tline_diff" => {
            let nets: Vec<String> = (0..p.nets.len()).map(n).collect();
            crate::devices::ext::tline::spice(p, &elem(id, 'X'), &nets, out, models);
        }
        other => {
            let nets: Vec<String> = (0..p.nets.len()).map(n).collect();
            out.push_str(&format!("* {} ({}) on {}: approximate-class model, not exported\n", id, other, nets.join(" ")));
        }
    }
}

fn source_spec(p: &Part, ac_on: bool) -> String {
    use crate::devices::sources::Wave;
    let ac = if ac_on { " AC 1" } else { "" };
    match Wave::from_part(p) {
        Wave::Dc(v) => format!("DC {}{}", num(v), ac),
        Wave::Sin { amp, freq, offset, phase, delay } => {
            // SPICE wants TD >= 0: a negative delay (a phase-shifted function generator) is a phase
            let (td, phase) = if delay < 0.0 { (0.0, (phase - 360.0 * freq * delay).rem_euclid(360.0)) } else { (delay, phase) };
            format!("DC {}{} SIN({} {} {} {} 0 {})", num(offset + amp * (phase.to_radians()).sin()), ac, num(offset), num(amp), num(freq), num(td), num(phase))
        }
        Wave::Pulse { v1, v2, delay, rise, fall, width, period } => {
            // SPICE wants TD >= 0: a phase-shifted function generator (negative delay) starts at the same point of its period
            let delay = if delay < 0.0 { delay.rem_euclid(period) } else { delay };
            format!("DC {}{} PULSE({} {} {} {} {} {} {})", num(v1), ac, num(v1), num(v2), num(delay), num(rise), num(fall), num(width), num(period))
        }
        Wave::Pwl { pts, td, rep } => {
            let s: Vec<String> = pts.iter().map(|(t, v)| format!("{} {}", num(*t), num(*v))).collect();
            let r = rep.map_or(String::new(), |r| format!(" r={}", num(r)));
            let d = if td != 0.0 { format!(" td={}", num(td)) } else { String::new() };
            format!("DC {}{} PWL({}){}{}", num(pts[0].1), ac, s.join(" "), r, d)
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn exports_exact_devices() {
        let json = r#"{"bsc":1,"name":"t","parts":[
          {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
          {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
          {"id":"D1","type":"diode","pins":[[4,0],[4,4]],"p":{"bv":5.1}},
          {"id":"I1","type":"idc","pins":[[4,0],[4,4]],"p":{"i":1e-3}},
          {"id":"U1","type":"opamp","pins":[[4,0],[4,4],[6,0]]},
          {"id":"G","type":"gnd","pins":[[0,4]]}],
          "wires":[[0,4,4,4]],"labels":[{"name":"OUT","at":[4,0]}]}"#;
        let c = crate::parse(json).unwrap();
        let s = crate::export::to_spice_deck(&c, &[".op"]);
        assert!(s.contains("R1 N_0_0 OUT 1e3"), "{s}");
        assert!(s.contains("V1 N_0_0 0 DC 0 SIN(0 1e0 1e3 0 0 0)"), "{s}");
        assert!(s.contains("D1 OUT 0 DM_D1"), "{s}");
        assert!(s.contains("BV=5.1e0"), "{s}");
        assert!(s.contains("I1 0 OUT DC 1e-3"), "{s}");
        assert!(s.contains("* U1 (opamp)"), "{s}");
        assert!(s.trim_end().ends_with(".end"));
    }
}
