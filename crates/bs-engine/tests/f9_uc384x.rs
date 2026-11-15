//! beta D15: the `uc384x` controller, the live view's stand-in for vendor UC3842 / UC3843 subcircuits.
//! References: the RC charge of the RT/CT oscillator (closed form), the datasheet's current-sense threshold
//! (V(COMP) - 1.4 V) / 3 up to 1 V, and the UVLO thresholds.

fn bench(vcc: f64, extra: &str, p: &str) -> String {
    // pins COMP FB CS RTCT GND OUT VCC VREF on their own points, nets by label
    format!(
        r#"{{"bsc":1,"name":"uc","parts":[
        {{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":{vcc}}}}},
        {{"id":"G1","type":"gnd","pins":[[0,4]]}},
        {{"id":"U1","type":"uc384x","pins":[[10,0],[10,2],[10,4],[10,6],[10,8],[14,0],[14,2],[14,4]],"p":{{{p}}}}},
        {{"id":"G2","type":"gnd","pins":[[10,8]]}},
        {{"id":"RT","type":"res","pins":[[20,0],[20,4]],"p":{{"r":10000}}}},
        {{"id":"CT","type":"cap","pins":[[22,0],[22,4]],"p":{{"c":1.5e-9}}}},
        {{"id":"G3","type":"gnd","pins":[[22,4]]}},
        {{"id":"CR","type":"cap","pins":[[24,0],[24,4]],"p":{{"c":1e-7}}}},
        {{"id":"G4","type":"gnd","pins":[[24,4]]}},
        {{"id":"RG","type":"res","pins":[[26,0],[26,4]],"p":{{"r":1000}}}},
        {{"id":"G5","type":"gnd","pins":[[26,4]]}}{extra}],
        "wires":[],"labels":[
        {{"name":"VCC","at":[0,0]}},{{"name":"VCC","at":[14,2]}},
        {{"name":"COMP","at":[10,0]}},{{"name":"FB","at":[10,2]}},{{"name":"CS","at":[10,4]}},{{"name":"RTCT","at":[10,6]}},
        {{"name":"OUT","at":[14,0]}},{{"name":"VREF","at":[14,4]}},
        {{"name":"VREF","at":[20,0]}},{{"name":"RTCT","at":[20,4]}},{{"name":"RTCT","at":[22,0]}},{{"name":"VREF","at":[24,0]}},{{"name":"OUT","at":[26,0]}}],
        "probes":[]}}"#
    )
}

fn series<'a>(w: &'a bs_engine::types::Waves, n: &str) -> &'a [f64] {
    &w.series.iter().find(|s| s.name == n).unwrap_or_else(|| panic!("no {n}")).values
}

/// Rising crossings of `level` after `t0`.
fn crossings(t: &[f64], v: &[f64], level: f64, t0: f64) -> Vec<f64> {
    (1..t.len()).filter(|&k| t[k] > t0 && v[k - 1] < level && v[k] >= level).map(|k| t[k - 1] + (t[k] - t[k - 1]) * (level - v[k - 1]) / (v[k] - v[k - 1])).collect()
}

#[test]
fn oscillator_period_is_the_rc_charge_plus_the_discharge() {
    // FB low: COMP at its high clamp, the output runs at the oscillator's duty. A fast discharge (50 mA, 1 ns lag)
    // leaves the charge time RT CT ln((Vref - lo) / (Vref - hi)) as the period.
    let p = r#""idis":0.05,"osc_tau":1e-9,"osc_td":0,"ref_rout":0.01"#;
    let c = bs_engine::load(&bench(12.0, "", p)).unwrap();
    let w = bs_engine::analysis::tran(&c, 4e-4, 2e-8).unwrap();
    let rt = series(&w, "V(RTCT)");
    let up = crossings(&w.t, rt, 2.0, 2e-4);
    let per = (up[up.len() - 1] - up[0]) / (up.len() - 1) as f64;
    // the fall from 2.8 V to 1.1 V at 50 mA less the 0.4 mA of RT takes 51 ns, and the 1 ns lag lets it fall a little
    // further: the charge from about 1.05 V
    let charge = 1e4 * 1.5e-9 * ((5.0f64 - 1.1) / (5.0 - 2.8)).ln();
    assert!((per - charge).abs() < 0.03 * charge, "period {per:e} s, charge time {charge:e} s");
    // the reference is up and the output switches
    let vr = series(&w, "V(VREF)");
    assert!((vr[vr.len() - 1] - 5.0).abs() < 1e-3, "VREF {}", vr[vr.len() - 1]);
    let out = series(&w, "V(OUT)");
    assert!(crossings(&w.t, out, 5.0, 2e-4).len() >= 5, "the output does not switch");
}

#[test]
fn below_uvlo_the_output_stays_low_and_the_reference_off() {
    let c = bs_engine::load(&bench(8.0, "", "")).unwrap();
    let w = bs_engine::analysis::tran(&c, 2e-4, 5e-8).unwrap();
    let out = series(&w, "V(OUT)");
    let vr = series(&w, "V(VREF)");
    assert!(out.iter().all(|&v| v < 0.1), "output high below UVLO: {:?}", out.iter().cloned().fold(0.0f64, f64::max));
    assert!(vr.iter().all(|&v| v < 0.1), "VREF up below UVLO");
}

#[test]
fn current_sense_ends_the_pulse_at_comp_minus_1v4_over_3() {
    // COMP held at 2.9 V by a source through 1 ohm (threshold 0.5 V), CS a ramp of 1 V per 10 us from the start of
    // each cycle (RTCT itself, divided): the pulse ends when CS reaches 0.5 V
    let extra = r#",
        {"id":"VC","type":"vdc","pins":[[30,0],[30,4]],"p":{"v":2.9}},{"id":"G6","type":"gnd","pins":[[30,4]]},
        {"id":"RC","type":"res","pins":[[32,0],[32,4]],"p":{"r":1}},
        {"id":"VS","type":"vpwl","pins":[[34,0],[34,4]],"p":{"points":[[0,0],[1e-3,100]]}},{"id":"G7","type":"gnd","pins":[[34,4]]}"#;
    let mut doc: serde_json::Value = serde_json::from_str(&bench(12.0, extra, r#""tpd":0"#)).unwrap();
    let l = doc["labels"].as_array_mut().unwrap();
    l.push(serde_json::json!({"name":"VCOMP","at":[30,0]}));
    l.push(serde_json::json!({"name":"VCOMP","at":[32,0]}));
    l.push(serde_json::json!({"name":"COMP","at":[32,4]}));
    // CS = a slow ramp: the first pulse after 5 us of CS = 0.5 V (t = 5 us) never starts again
    l.push(serde_json::json!({"name":"CS","at":[34,0]}));
    let c = bs_engine::load(&doc.to_string()).unwrap();
    let w = bs_engine::analysis::tran(&c, 2e-5, 2e-8).unwrap();
    let out = series(&w, "V(OUT)");
    let cs = series(&w, "V(CS)");
    // the output is low from the moment CS passes the 0.5 V threshold (+ 2 mV) on, and was high before it
    let k_th = cs.iter().position(|&v| v > 0.502).unwrap();
    let was_on = out[..k_th].iter().any(|&v| v > 5.0);
    let off_after = out.iter().zip(&w.t).filter(|(_, &t)| t > w.t[k_th] + 1e-7).all(|(&v, _)| v < 1.0);
    assert!(was_on && off_after, "on before {was_on}, off after CS {} V at {} s: {off_after}", cs[k_th], w.t[k_th]);
}

#[test]
fn a_vendor_uc3843_runs_live_as_its_stand_in_and_says_so() {
    let doc = r#"{"bsc":1,"name":"x","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":12}},{"id":"G1","type":"gnd","pins":[[0,4]]},
        {"id":"U1","type":"subckt","pins":[[10,0],[10,2],[10,4],[10,6],[10,8],[14,0],[14,2],[14,4]],
         "p":{"model":"uc3843","lib":"x.sub","pinout":"Err:l Vfb:l Ifb:l Osc:l Com:b Out:r Vcc:t Ref:r",
              "equiv":{"type":"uc384x","pins":[0,1,2,3,4,5,6,7],"p":{},"approx":true,"how":"a UC384x controller"}}},
        {"id":"G2","type":"gnd","pins":[[10,8]]}],"wires":[],
        "labels":[{"name":"VCC","at":[0,0]},{"name":"VCC","at":[14,2]}],"probes":[]}"#;
    let c = bs_engine::load(doc).unwrap();
    // the live engine builds it and steps it
    let mut l = bs_engine::Live::new(&c).unwrap();
    l.advance(1e-5, 1e9);
    let mut d = vec![];
    bs_engine::devices::subckt::diags(&c.parts.iter().find(|p| p.id == "U1").unwrap(), &mut d);
    assert_eq!(d.len(), 1);
    assert_eq!(d[0].code, "W_LIVE_GENERIC");
    assert!(d[0].message.contains("approximation: a UC384x controller"), "{}", d[0].message);
}
