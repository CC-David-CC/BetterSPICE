// AC currents of diodes and LEDs: I(D1) comes with the AC result (small-signal conductance + junction capacitance
// at the operating point) and equals the current of the resistor in series with it, from its node voltages.
use bs_engine::analysis;

fn phasor(s: &bs_engine::types::AcSeries, k: usize) -> (f64, f64) {
    let m = 10f64.powf(s.mag_db[k] / 20.0);
    let p = s.phase_deg[k].to_radians();
    (m * p.cos(), m * p.sin())
}

#[test]
fn diode_and_led_ac_current_equals_series_resistor_current() {
    for kind in ["diode", "led"] {
        let json = format!(
            r#"{{"bsc":1,"name":"d","parts":[
          {{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":3}}}},
          {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":220}}}},
          {{"id":"D1","type":"{kind}","pins":[[4,0],[4,4]],"p":{{}}}},
          {{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[[0,4,4,4]],"labels":[{{"name":"IN","at":[0,0]}},{{"name":"A","at":[4,0]}}]}}"#
        );
        let c = bs_engine::load(&json).unwrap();
        let r = analysis::ac(&c, "V1", 10.0, 1e9, 5).unwrap_or_else(|e| panic!("{kind}: {e:?}"));
        let get = |n: &str| r.series.iter().find(|s| s.name == n).unwrap_or_else(|| panic!("{kind}: no {n} in {:?}", r.series.iter().map(|s| &s.name).collect::<Vec<_>>()));
        let (vin, va, id) = (get("V(IN)"), get("V(A)"), get("I(D1)"));
        for k in 0..r.f.len() {
            let (a, b) = (phasor(vin, k), phasor(va, k));
            let ir = ((a.0 - b.0) / 220.0, (a.1 - b.1) / 220.0);
            let i = phasor(id, k);
            let err = ((ir.0 - i.0).powi(2) + (ir.1 - i.1).powi(2)).sqrt();
            assert!(err <= 1e-6 * (ir.0.hypot(ir.1)) + 1e-12, "{kind} at {} Hz: I(D1) {i:?} vs I(R1) {ir:?}", r.f[k]);
        }
        // a forward-biased diode conducts: its small-signal current is well above the floor
        assert!(id.mag_db[0] > -80.0, "{kind}: {}", id.mag_db[0]);
    }
}
