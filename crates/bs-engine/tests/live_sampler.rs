//! Scope rows taken inside the step loop: what the live worker reads instead of returning from the engine per row.
use bs_engine::Live;

fn sine_rc() -> Live {
    let doc = r#"{"bsc":1,"name":"t","sim":{"dt":1e-6,"speed":1e-3,"vRange":10},
      "parts":[{"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":5,"freq":1000}},
               {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
               {"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{"c":1e-7}},
               {"id":"G","type":"gnd","pins":[[0,4]]},{"id":"G2","type":"gnd","pins":[[4,4]]}],
      "wires":[],"labels":[],"probes":[]}"#;
    let c = bs_engine::load(doc).expect("loads");
    Live::new(&c).expect("runs")
}

fn take(l: &mut Live) -> Vec<f64> {
    let mut out = vec![0.0; l.sampled_len()];
    assert_eq!(l.take_samples(&mut out), out.len());
    assert_eq!(l.sampled_len(), 0);
    out
}

#[test]
fn no_sampler_no_rows() {
    let mut l = sine_rc();
    l.advance(1e-4, 1e6);
    assert_eq!(l.sampled_len(), 0);
}

#[test]
fn a_bin_shorter_than_a_step_gives_a_row_per_step() {
    let mut l = sine_rc();
    let net = l.frame().node_v.len() as i32 - 1;
    l.set_sampler(&[net], &[], 1e-12);
    let r = l.advance(1e-4, 1e6);
    let rows = take(&mut l);
    assert_eq!(rows.len() / 2, r.steps as usize);
    assert!(rows.chunks(2).zip(rows.chunks(2).skip(1)).all(|(a, b)| b[0] > a[0]), "times go up");
    // the last row is the state the frame shows
    assert_eq!(rows[rows.len() - 2], l.frame().t);
    assert_eq!(rows[rows.len() - 1], l.frame().node_v[net as usize]);
}

#[test]
fn a_longer_bin_folds_steps_into_pairs_that_keep_the_extremes() {
    let every = {
        let mut l = sine_rc();
        let net = l.frame().node_v.len() as i32 - 1;
        l.set_sampler(&[net], &[], 1e-12);
        l.advance(2e-3, 1e6);
        take(&mut l)
    };
    let mut l = sine_rc();
    let net = l.frame().node_v.len() as i32 - 1;
    l.set_sampler(&[net], &[], 5e-5);
    l.advance(2e-3, 1e6);
    let rows = take(&mut l);
    assert!(rows.len() < every.len() / 4, "{} rows against {}", rows.len() / 2, every.len() / 2);
    assert!(rows.len() >= 2 * 2 * 30, "{} rows", rows.len() / 2);
    assert!(rows.chunks(2).zip(rows.chunks(2).skip(1)).all(|(a, b)| b[0] >= a[0]), "times do not go back");
    let range = |r: &[f64]| r.chunks(2).fold((f64::MAX, f64::MIN), |(lo, hi), x| (lo.min(x[1]), hi.max(x[1])));
    let (a, b) = (range(&every), range(&rows));
    let span = a.1 - a.0;
    assert!(span > 0.1);
    assert!((a.1 - b.1).abs() < span * 0.01 && (a.0 - b.0).abs() < span * 0.01, "every step {a:?}, folded {b:?}");
}

#[test]
fn a_part_current_column_matches_the_frame() {
    let mut l = sine_rc();
    let r1 = l.circuit().parts.iter().position(|p| p.id == "R1").unwrap() as u32;
    l.set_sampler(&[], &[r1], 1e-12);
    l.advance(1e-4, 1e6);
    let rows = take(&mut l);
    assert_eq!(rows[rows.len() - 1], l.frame().pin_i[r1 as usize][0]);
}
