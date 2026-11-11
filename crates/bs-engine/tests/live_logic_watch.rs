//! Nets on the logic analyzer, thresholded on every engine step (Live::set_logic): every edge the engine computes is
//! caught at the time the voltage crosses the threshold, however coarse the scope rows are.
use bs_engine::Live;

fn live(src: &str, dt: f64) -> (Live, i32) {
    let doc = format!(
        r#"{{"bsc":1,"name":"t","sim":{{"dt":{dt},"speed":1e-3,"vRange":10}},
      "parts":[{src},
               {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}},
               {{"id":"G","type":"gnd","pins":[[0,4]]}},{{"id":"G2","type":"gnd","pins":[[4,0]]}}],
      "wires":[],"labels":[],"probes":[]}}"#
    );
    let c = bs_engine::load(&doc).expect("loads");
    let l = Live::new(&c).expect("runs");
    let net = *l.frame().net_of_point.get("0,0").expect("net at 0,0") as i32;
    (l, net)
}

fn edges(l: &mut Live) -> Vec<(f64, usize, f64)> {
    l.take_logic().chunks(3).map(|x| (x[0], x[1] as usize, x[2])).collect()
}

#[test]
fn a_sine_crosses_the_threshold_where_the_formula_says() {
    // 5 V sine at 1 kHz against 2.5 V: rises at 1/12 ms, falls at 5/12 ms, every period
    let (mut l, net) = live(r#"{"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":5,"freq":1000}}"#, 1e-6);
    l.set_logic(&[net], &[2.5]);
    l.advance(3e-3, 1e6);
    let e = edges(&mut l);
    assert_eq!(e[0], (0.0, 0, 0.0), "the level at the start");
    let ch: Vec<_> = e[1..].to_vec();
    assert_eq!(ch.len(), 6, "{ch:?}");
    for (k, (t, c, v)) in ch.iter().enumerate() {
        let want = (k / 2) as f64 * 1e-3 + if k % 2 == 0 { 1.0 / 12.0 } else { 5.0 / 12.0 } * 1e-3;
        assert_eq!(*c, 0);
        assert_eq!(*v, if k % 2 == 0 { 1.0 } else { 0.0 });
        assert!((t - want).abs() < 2e-9, "edge {k} at {t}, want {want}");
    }
    assert!(edges(&mut l).is_empty(), "the log drains");
}

#[test]
fn pulses_shorter_than_a_scope_bin_are_all_caught() {
    // 2 us pulses every 10 us; scope rows folded in 50 us bins cannot show them one by one, the watch must
    let (mut l, net) = live(r#"{"id":"V1","type":"vpulse","pins":[[0,0],[0,4]],"p":{"v1":0,"v2":3.3,"delay":1e-6,"rise":1e-8,"fall":1e-8,"width":2e-6,"period":1e-5}}"#, 1e-6);
    l.set_sampler(&[net], &[], 5e-5);
    l.set_logic(&[net], &[1.65]);
    l.advance(1e-4 - 1e-7, 1e6);
    let e = edges(&mut l);
    let rises: Vec<f64> = e.iter().filter(|x| x.2 == 1.0).map(|x| x.0).collect();
    let falls: Vec<f64> = e.iter().filter(|x| x.2 == 0.0 && x.0 > 0.0).map(|x| x.0).collect();
    assert_eq!(rises.len(), 10, "{e:?}");
    assert_eq!(falls.len(), 10, "{e:?}");
    for k in 0..10 {
        let r = 1e-6 + k as f64 * 1e-5 + 0.5e-8;
        assert!((rises[k] - r).abs() < 1e-9, "rise {k} at {}, want {r}", rises[k]);
        // SPICE pulse: the flat top lasts `width`, so the fall crosses half way down at rise / 2 + width + fall / 2 later
        let f = r + 0.5e-8 + 2e-6 + 0.5e-8;
        assert!((falls[k] - f).abs() < 1e-9, "fall {k} at {}, want {f}", falls[k]);
    }
    // an empty list stops the watch
    l.set_logic(&[], &[]);
    l.advance(5e-5, 1e6);
    assert!(l.take_logic().is_empty());
}
