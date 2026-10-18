//! ngspice netlist export for the exact device class (verification).
//!
//! Every exact-class part is written with all of its parameters explicit,
//! so ngspice defaults never differ from ours. Parts of the approximate
//! class (op-amps, power blocks, logic, controllers) are written as comments.

use crate::circuit::{Circuit, Part};

/// SPICE node name of a net: "0" for ground, else a sanitized net name.
pub fn spice_net_name(c: &Circuit, n: usize) -> String {
    if n == 0 {
        return "0".into();
    }
    let raw = &c.nets[n].name;
    let mut s: String = raw.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '_' { ch } else { '_' }).collect();
    if s.is_empty() || s == "0" || s.eq_ignore_ascii_case("gnd") {
        s = format!("n{n}");
    }
    // nets are unique by construction; names could collide after sanitizing
    let dup = c.nets.iter().enumerate().any(|(k, o)| {
        k != n && k != 0 && o.name.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '_' { ch } else { '_' }).collect::<String>() == s
    });
    if dup {
        s = format!("{s}_{n}");
    }
    s
}

fn num(x: f64) -> String {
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
    for p in &c.parts {
        part_lines(c, p, &mut out, &mut models, ac_source == Some(p.id.as_str()));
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

fn part_lines(c: &Circuit, p: &Part, out: &mut String, models: &mut String, ac: bool) {
    let n = |k: usize| spice_net_name(c, p.nets[k]);
    let id = &p.id;
    match p.kind.as_str() {
        "gnd" => {}
        "res" => out.push_str(&format!("{} {} {} {}\n", elem(id, 'R'), n(0), n(1), num(p.num("r", 1000.0)))),
        "pot" => {
            let r = p.num("r", 1e4);
            let pos = p.num("pos", 0.5).clamp(0.0, 1.0);
            out.push_str(&format!("{}A {} {} {}\n", elem(id, 'R'), n(0), n(2), num((r * pos).max(1e-3))));
            out.push_str(&format!("{}B {} {} {}\n", elem(id, 'R'), n(2), n(1), num((r * (1.0 - pos)).max(1e-3))));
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
        "vdc" | "vsin" | "vpulse" | "vpwl" | "battery" => {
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
        "idc" | "isin" => {
            // ours: current leaves + into the circuit; SPICE: it leaves n-
            out.push_str(&format!("{} {} {} {}\n", elem(id, 'I'), n(1), n(0), source_spec(p, ac)));
        }
        "vcvs" => out.push_str(&format!("{} {} {} {} {} {}\n", elem(id, 'E'), n(0), n(1), n(2), n(3), num(p.num("gain", 1.0)))),
        "vccs" => out.push_str(&format!("{} {} {} {} {} {}\n", elem(id, 'G'), n(0), n(1), n(2), n(3), num(p.num("gm", 1e-3)))),
        "diode" | "led" => {
            let md = crate::devices::semi::DiodeModel::from_part(p, p.kind == "led");
            let mname = format!("DM_{}", elem(id, 'D'));
            out.push_str(&format!("{} {} {} {}\n", elem(id, 'D'), n(0), n(1), mname));
            let bv = match md.bv {
                Some(b) => format!(" BV={} IBV={}", num(b), num(md.ibv)),
                None => String::new(),
            };
            models.push_str(&format!(
                ".model {} D(IS={} N={} RS={} CJO={} VJ={} M={} FC={} TT={}{})\n",
                mname,
                num(md.is),
                num(md.n),
                num(md.rs),
                num(md.cj0),
                num(md.vj),
                num(md.m),
                num(md.fc),
                num(md.tt),
                bv
            ));
        }
        "npn" | "pnp" => {
            let mname = format!("QM_{}", elem(id, 'Q'));
            out.push_str(&format!("{} {} {} {} {}\n", elem(id, 'Q'), n(0), n(1), n(2), mname));
            let vaf = p.num("vaf", f64::INFINITY);
            let vaf = if vaf.is_finite() { format!(" VAF={}", num(vaf)) } else { String::new() };
            models.push_str(&format!(
                ".model {} {}(IS={} BF={} BR={} RB={} CJE={} CJC={} VJE={} MJE={} VJC={} MJC={} FC={}{})\n",
                mname,
                p.kind.to_ascii_uppercase(),
                num(p.num("is", 1e-14)),
                num(p.num("bf", 100.0)),
                num(p.num("br", 1.0)),
                num(p.num("rb", 0.0)),
                num(p.num("cje", 0.0)),
                num(p.num("cjc", 0.0)),
                num(p.num("vje", 0.75)),
                num(p.num("mje", 0.33)),
                num(p.num("vjc", 0.75)),
                num(p.num("mjc", 0.33)),
                num(p.num("fc", 0.5)),
                vaf
            ));
        }
        "nmos" | "pmos" => {
            let pm = p.kind == "pmos";
            let dep = p.variant.as_deref() == Some("dep");
            let mut vto = p.num("vto", if pm { -2.0 } else { 2.0 });
            if dep {
                vto = if pm { vto.abs() } else { -vto.abs() };
            }
            let mut kp = p.num("kp", 0.1);
            if !p.has("kp") && p.has("rds_on") {
                kp = 1.0 / (p.num("rds_on", 0.1).max(1e-6) * (10.0 - vto.abs()).max(1.0));
            }
            let b = if p.nets.len() >= 4 { n(3) } else { n(2) };
            let mname = format!("MM_{}", elem(id, 'M'));
            out.push_str(&format!("{} {} {} {} {} {} L=100u W=100u\n", elem(id, 'M'), n(0), n(1), n(2), b, mname));
            models.push_str(&format!(
                ".model {} {}(LEVEL=1 VTO={} KP={} LAMBDA={} GAMMA={} PHI={} IS=1e-14)\n",
                mname,
                if pm { "PMOS" } else { "NMOS" },
                num(vto),
                num(kp),
                num(p.num("lambda", 0.01)),
                num(p.num("gamma", 0.0)),
                num(p.num("phi", 0.6))
            ));
            let power = matches!(p.variant.as_deref(), Some("power" | "gan" | "sic"));
            if p.num("bodyDiode", if power { 1.0 } else { 0.0 }) != 0.0 {
                let (a, k) = if pm { (n(0), n(2)) } else { (n(2), n(0)) };
                out.push_str(&format!("{}_BODY {} {} DBODY_{}\n", elem(id, 'D'), a, k, elem(id, 'M')));
                models.push_str(&format!(".model DBODY_{} D(IS=1e-12 N=1)\n", elem(id, 'M')));
            }
            if p.num("cgs", 0.0) > 0.0 {
                out.push_str(&format!("{}_GS {} {} {}\n", elem(id, 'C'), n(1), n(2), num(p.num("cgs", 0.0))));
            }
            if p.num("cgd", 0.0) > 0.0 {
                out.push_str(&format!("{}_GD {} {} {}\n", elem(id, 'C'), n(1), n(0), num(p.num("cgd", 0.0))));
            }
        }
        "njf" | "pjf" => {
            let pj = p.kind == "pjf";
            let mname = format!("JM_{}", elem(id, 'J'));
            out.push_str(&format!("{} {} {} {} {}\n", elem(id, 'J'), n(0), n(1), n(2), mname));
            models.push_str(&format!(
                ".model {} {}(VTO={} BETA={} LAMBDA={} IS={})\n",
                mname,
                if pj { "PJF" } else { "NJF" },
                // ngspice JFET VTO is in n-channel convention (negative for depletion PJF too)
                num(if pj { -p.num("vto", 2.0) } else { p.num("vto", -2.0) }),
                num(p.num("beta", 1e-3)),
                num(p.num("lambda", 0.0)),
                num(p.num("is", 1e-14))
            ));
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
        Wave::Sin { amp, freq, offset, phase } => {
            format!("DC {}{} SIN({} {} {} 0 0 {})", num(offset + amp * (phase.to_radians()).sin()), ac, num(offset), num(amp), num(freq), num(phase))
        }
        Wave::Pulse { v1, v2, delay, rise, fall, width, period } => {
            format!("DC {}{} PULSE({} {} {} {} {} {} {})", num(v1), ac, num(v1), num(v2), num(delay), num(rise), num(fall), num(width), num(period))
        }
        Wave::Pwl(pts) => {
            let s: Vec<String> = pts.iter().map(|(t, v)| format!("{} {}", num(*t), num(*v))).collect();
            format!("DC {}{} PWL({})", num(pts[0].1), ac, s.join(" "))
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
