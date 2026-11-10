// Fixes from the 2026-10-27 simulation review: picked transient series, label rank with power flags.
use bs_engine::*;

const RC: &str = r#"{"bsc":1,"parts":[
  {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
  {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
  {"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{"c":1e-7}},
  {"id":"G","type":"gnd","pins":[[0,4]]}],
  "wires":[[0,4,4,4]],"labels":[{"name":"OUT","at":[4,0]}]}"#;

/// tran_keep records only the kept series, with the same values as a full run.
#[test]
fn tran_keep_matches_full_run() {
    let c = load(RC).unwrap();
    let names = analysis::series_names(&c);
    let full = analysis::tran(&c, 2e-3, 1e-5).unwrap();
    assert_eq!(names, full.series.iter().map(|s| s.name.clone()).collect::<Vec<_>>());
    let k = names.iter().position(|n| n == "V(OUT)").unwrap();
    let mut keep = vec![false; names.len()];
    keep[k] = true;
    let w = analysis::tran_keep(&c, 2e-3, 1e-5, &analysis::SimOptions::default(), Some(&keep)).unwrap();
    assert_eq!(w.t, full.t);
    assert_eq!(w.series[k].values, full.series[k].values);
    assert!(w.series.iter().enumerate().all(|(i, s)| i == k || s.values.is_empty()));
}

/// A label with rank -1 joins nets but never names one, also in a file with power flags (flattened by hier.rs).
#[test]
fn rank_minus_one_label_does_not_name_the_net() {
    let json = r#"{"bsc":1,"parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
      {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
      {"id":"R2","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],
      "wires":[[4,4,8,4],[0,4,4,4]],
      "labels":[{"name":"OUT","at":[4,0]},{"name":"~aux:R1:1","at":[4,0],"rank":-1},{"name":"~aux:R1:1","at":[8,0],"rank":-1}],
      "power":[{"net":"VCC","at":[0,0]}]}"#;
    let c = load(json).unwrap();
    let n = c.net_at([8, 0]).unwrap();
    assert_eq!(c.net_at([4, 0]), Some(n));
    assert_eq!(c.net_name(n), "OUT");
}

/// dc_sweep_keep returns only the kept series, with the same values as a full sweep (SIM-21).
#[test]
fn dc_sweep_keep_matches_full_sweep() {
    let c = load(RC.replace("vsin", "vdc").as_str()).unwrap();
    let names = analysis::series_names(&c);
    let full = analysis::dc_sweep(&c, "V1", 0.0, 1.0, 0.1).unwrap();
    let k = names.iter().position(|n| n == "I(R1)").unwrap();
    let mut keep = vec![false; names.len()];
    keep[k] = true;
    let w = analysis::dc_sweep_keep(&c, "V1", 0.0, 1.0, 0.1, &analysis::SimOptions::default(), Some(&keep)).unwrap();
    assert_eq!(w.t, full.t);
    assert_eq!(w.series.len(), 1);
    assert_eq!(w.series[0].name, "I(R1)");
    assert_eq!(w.series[0].values, full.series[k].values);
}

/// tran_thin: the probes are those of tran_keep, and the coarse copy of every series holds, in each time slice, the
/// lowest and highest value the full run had there (peak detect), on its own shorter time axis.
#[test]
fn tran_thin_keeps_each_slice_extremes() {
    let c = load(RC).unwrap();
    let names = analysis::series_names(&c);
    let full = analysis::tran(&c, 2e-3, 1e-6).unwrap();
    let k = names.iter().position(|n| n == "V(OUT)").unwrap();
    let mut keep = vec![false; names.len()];
    keep[k] = true;
    let o = analysis::SimOptions::default();
    let (w, thin) = analysis::tran_thin(&c, 2e-3, 1e-6, &o, Some(&keep), 50).unwrap();
    assert_eq!(w.t, full.t);
    assert_eq!(w.series[k].values, full.series[k].values);
    let th = thin.expect("thin copy");
    assert!(th.t.len() <= 2 * 51 && th.t.len() >= 50, "{} points", th.t.len());
    assert!(th.t.windows(2).all(|p| p[1] >= p[0]), "time ascends");
    for (s, f) in th.series.iter().zip(&full.series) {
        assert_eq!(s.name, f.name);
        assert_eq!(s.values.len(), th.t.len());
        // overall extremes are kept exactly
        let mx = |v: &[f64]| v.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let mn = |v: &[f64]| v.iter().cloned().fold(f64::INFINITY, f64::min);
        assert_eq!(mx(&s.values), mx(&f.values), "{}", s.name);
        assert_eq!(mn(&s.values), mn(&f.values), "{}", s.name);
        // every slice point is a value the full run had at a time inside that slice
        for (i, &v) in s.values.iter().enumerate() {
            let w0 = (th.t[i] / (2e-3 / 50.0)).floor();
            let ok = full.t.iter().zip(&f.values).any(|(&t, &x)| (t / (2e-3 / 50.0)).floor() == w0 && x == v);
            assert!(ok, "{} point {i} = {v} is not a value of its slice", s.name);
        }
    }
}
