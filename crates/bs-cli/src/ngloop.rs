//! Loop gain in ngspice: the double injection run as two `.ac` sweeps of a deck whose break source carries `AC 1`,
//! the second with 1 A AC injected into the break source's + node as well (the difference is the current injection
//! alone). Used for circuits with vendor models (their subcircuits only run in ngspice) and as the reference the
//! engine's loop gain is checked against (crates/bs-cli/tests/loopgain_ref.rs).
use crate::diag::DiagJson;
#[cfg(feature = "engine")]
use serde_json::{json, Value};

fn ng_err(e: bs_ngspice::NgError) -> Vec<DiagJson> {
    vec![crate::ngspice::diag_from(&e)]
}

/// Complex vectors of one `.ac` run.
pub type AcVectors = Vec<Vec<(f64, f64)>>;

/// Run `deck` (with or without `.end`) plus `extra` lines and `.ac dec <ppd> <f1> <f2>`; returns the frequencies and
/// the complex vectors `names` (node names as ngspice spells them, `v1#branch` for a branch current).
pub fn ng_ac(deck: &str, extra: &[String], f1: f64, f2: f64, ppd: u32, names: &[String]) -> Result<(Vec<f64>, AcVectors), Vec<DiagJson>> {
    let ng = bs_ngspice::NgSpice::get(None).map_err(ng_err)?;
    let mut s = ng.session();
    let mut lines: Vec<String> = deck.lines().map(|l| l.to_string()).filter(|l| !l.trim().eq_ignore_ascii_case(".end")).collect();
    lines.extend(extra.iter().cloned());
    lines.push(format!(".ac dec {ppd} {f1:e} {f2:e}"));
    lines.push(".end".into());
    s.load_netlist(&lines).map_err(ng_err)?;
    s.run().map_err(ng_err)?;
    let plot = s.current_plot();
    let f: Vec<f64> = s.vector_complex(&format!("{plot}.frequency")).map_err(ng_err)?.into_iter().map(|x| x.0).collect();
    let mut out = vec![];
    for n in names {
        out.push(s.vector_complex(&format!("{plot}.{}", n.to_ascii_lowercase())).map_err(ng_err)?);
    }
    Ok((f, out))
}

/// 1 / (1 + T) per frequency (+ side forward) from a deck whose break source `elem` (ngspice element name) carries
/// AC 1, its + node `node`: run A gives v+, run B (plus 1 A into `node`) minus run A gives the branch current of the
/// current injection.
pub fn ng_loop(deck: &str, elem: &str, node: &str, f1: f64, f2: f64, ppd: u32) -> Result<(Vec<f64>, Vec<(f64, f64)>), Vec<DiagJson>> {
    let names = vec![node.to_string(), format!("{}#branch", elem)];
    let inj = |ac: u32| vec![format!("ILOOPINJ 0 {node} DC 0 AC {ac}")];
    let (f, a) = ng_ac(deck, &inj(0), f1, f2, ppd, &names)?;
    let (_, b) = ng_ac(deck, &inj(1), f1, f2, ppd, &names)?;
    let s = (0..f.len())
        .map(|i| {
            let (vp, ia, ib) = (a[0][i], a[1][i], b[1][i]);
            (vp.0 + 1.0 - (ib.0 - ia.0), vp.1 - (ib.1 - ia.1))
        })
        .collect();
    Ok((f, s))
}

/// Loop gain of a circuit with vendor models: the two injections as two runs of the app's own accurate AC sweep
/// (bs_models simulate_accurate: the vendor files in ngspice, the converted text when ngspice rejects the raw one,
/// PSpice for encrypted models) on the circuit with the break source and a 0 A current source into its + node added:
/// run A drives the break source (voltage injection), run B the current source (current injection). The result is in
/// the engine's shape (bs_engine::loopgain::LoopGainResult as JSON) with `engine: "ngspice"`; the crossings are
/// interpolated between the sweep points (log frequency).
#[cfg(feature = "engine")]
pub fn accurate_loopgain(c: &bs_engine::Circuit, base: &std::path::Path, at: &str, f1: f64, f2: f64, ppd: u32) -> Result<Value, Vec<DiagJson>> {
    use bs_engine::loopgain as lg;
    use bs_engine::num::C64;
    let conv = crate::sim::conv_diags;
    lg::check_sweep(f1, f2, ppd).map_err(conv)?;
    let bp = lg::place_break(c, at).map_err(conv)?;
    let (si, _p, _m) = lg::break_nets(&bp).map_err(conv)?;
    let c2 = &bp.circuit;
    // the current injection: a 0 A source from a ground of its own into the break source's + pin
    let taken = |s: &str| c2.parts.iter().any(|p| p.id.eq_ignore_ascii_case(s));
    let iid = (1..).map(|k| if k == 1 { "ILOOPINJ".to_string() } else { format!("ILOOPINJ{k}") }).find(|s| !taken(s)).unwrap_or_default();
    let gid = (1..).map(|k| format!("GLOOPINJ{k}")).find(|s| !taken(s)).unwrap_or_default();
    let mut g = [-20_000_000, -20_000_000];
    while c2.net_at(g).is_some() {
        g[0] -= 1;
    }
    let mut file = c2.file.clone();
    let mut ip = serde_json::Map::new();
    ip.insert("i".into(), json!(0.0));
    file.parts.push(bs_engine::PartDef { id: iid.clone(), kind: "idc".into(), pins: vec![c2.parts[si].pins[0], g], p: ip, ..Default::default() });
    file.parts.push(bs_engine::PartDef { id: gid, kind: "gnd".into(), pins: vec![g], ..Default::default() });
    // a net without a plain name (N@x,y) comes back from ngspice under a spelling of its own: name it
    let pn = &c2.nets[c2.parts[si].nets[0]].name;
    if !pn.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_') {
        let name = (1..).map(|k| format!("LOOP_INJ{k}")).find(|s| !c2.nets.iter().any(|n| n.name.eq_ignore_ascii_case(s))).unwrap_or_default();
        file.labels.push(bs_engine::LabelDef { name, at: c2.parts[si].pins[0], extra: Default::default() });
    }
    let c3 = bs_engine::from_file(file).map_err(conv)?;
    let text = serde_json::to_string(&c3.file).map_err(|e| vec![DiagJson::error("E_INTERNAL", format!("The loop-gain circuit could not be written: {e}."), "Report the circuit file.")])?;
    let pnet = c3.parts[c3.part_index(&bp.source).unwrap_or(si)].nets[0];
    let vname = format!("V({})", c3.nets[pnet].name);
    let iname = format!("I({})", bp.source);
    let run = |src: &str| -> Result<Value, Vec<DiagJson>> {
        let params = json!({"source": src, "fStart": f1, "fStop": f2, "ptsPerDec": ppd});
        crate::mcp::accurate_simulate(&text, "ac", &params, base).map_err(|e| serde_json::from_value::<Vec<DiagJson>>(e.clone()).unwrap_or_else(|_| vec![DiagJson::error("E_NGSPICE", e.to_string(), "Check the vendor models.")]))
    };
    let ra = run(&bp.source)?;
    // the second run in a fresh ngspice process: a vendor deck whose raw text ngspice rejected (the run fell back to the
    // converted text) leaves this process's ngspice unable to load it again (the LM5116 buck: "Undefined parameter")
    let rb = bs_ngspice::in_fresh_workers(|| run(&iid))?;
    let series = |r: &Value, name: &str| -> Result<Vec<C64>, Vec<DiagJson>> {
        let s = r["series"].as_array().and_then(|a| a.iter().find(|s| s["name"].as_str().is_some_and(|x| x.eq_ignore_ascii_case(name)))).ok_or_else(|| {
            let have: Vec<&str> = r["series"].as_array().map(|a| a.iter().filter_map(|s| s["name"].as_str()).collect()).unwrap_or_default();
            vec![DiagJson::error("E_INTERNAL", format!("The loop-gain run has no {name} (it has {}).", have.join(", ")), "Report the circuit file. Break the loop at a 0 V source in series meanwhile.")]
        })?;
        let m: Vec<f64> = serde_json::from_value(s["mag_db"].clone()).unwrap_or_default();
        let p: Vec<f64> = serde_json::from_value(s["phase_deg"].clone()).unwrap_or_default();
        Ok(m.iter().zip(&p).map(|(m, p)| if *m <= -300.0 { C64::new(0.0, 0.0) } else { let a = 10f64.powf(m / 20.0); C64::new(a * p.to_radians().cos(), a * p.to_radians().sin()) }).collect())
    };
    let f: Vec<f64> = serde_json::from_value(ra["f"].clone()).unwrap_or_default();
    let (vp, ib) = (series(&ra, &vname)?, series(&rb, &iname)?);
    let s: Vec<C64> = vp.iter().zip(&ib).map(|(&v, &i)| lg::inv_one_plus_t(v, i)).collect();
    let flip = lg::reversed(&s);
    let mut r = lg::from_samples(&f, &s, flip, None);
    lg::describe(&mut r, &bp, at, flip);
    let mut v = serde_json::to_value(&r).unwrap_or(Value::Null);
    let mut diags: Vec<Value> = ra.get("diags").and_then(|x| x.as_array()).cloned().unwrap_or_default();
    if let Some(a) = v.get("diags").and_then(|x| x.as_array()) {
        diags.extend(a.iter().cloned());
    }
    v["diags"] = json!(diags);
    v["analysis"] = json!("loopgain");
    v["engine"] = json!("ngspice");
    Ok(v)
}
