//! A blown fuse stays open through an edit of any other value, also when the part carries an explicit `blown: 0` (a fuse
//! that was saved "Starts blown" and replaced keeps it); it closes on Replace or when "Starts blown" is taken off.
use crate::common;
use bs_engine::*;
use common::*;

fn circ(p: &str) -> Circuit {
    net_var(&[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("RL", "res", &["v", "a"], r#"{"r":1}"#), ("X1", "fuse", &["a", "0"], p)], &[("X1", "fast")])
}
fn va(l: &Live) -> f64 {
    let a = l.frame().net_names.iter().position(|n| n == "a").unwrap();
    l.frame().node_v[a]
}

#[test]
fn an_edit_of_another_key_keeps_a_blown_fuse_open() {
    for p in [r#"{"irated":1}"#, r#"{"irated":1,"blown":0}"#] {
        let mut l = Live::new(&circ(p)).unwrap();
        // closed and cold at the operating point (DEVICES_EXT A8, beta D28), melted after about 51 ms at 4.5 A
        l.advance(0.1, 1e9);
        assert!(va(&l) > 4.99, "{p}: blown {}", va(&l));
        l.set_param("X1", "t_amb", 30.0).unwrap();
        l.advance(1e-3, 1e9);
        assert!(va(&l) > 4.99, "{p}: still open after a t_amb edit: {}", va(&l));
    }
}

#[test]
fn starts_blown_taken_off_closes_it() {
    let mut l = Live::new(&circ(r#"{"irated":1,"blown":1}"#)).unwrap();
    l.advance(1e-3, 1e9);
    assert!(va(&l) > 4.99);
    l.set_param("X1", "blown", 0.0).unwrap();
    l.advance(1e-3, 1e9);
    assert!(va(&l) < 0.5, "{}", va(&l));
}
