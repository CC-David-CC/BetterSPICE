//! HX4-9: an operating point whose discrete devices keep switching (W_DC_CYCLE: a 555 astable, a latch, a comparator
//! with hysteresis) reported pin currents and powers of a different device state than the one the node voltages were
//! solved with: the settle loop stopped after `accept` flipped the states, without solving again. `bspice op
//! oscillators/555-astable.bsc` gave U1 out +0.709 A (the LED resistor takes 11.4 mA out of that net), dis +0.900 A,
//! vcc 3.6 mA (the source supplies 14.98 mA) and 13.2 W for the 555. The currents must obey Kirchhoff at every net and
//! each power must be the sum of v * i over the part's pins.
use bs_engine::analysis::op;

fn check(file: &str) -> bool {
    let json = std::fs::read_to_string(format!("{}/../../examples/{file}", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let c = bs_engine::load(&json).unwrap();
    let r = op(&c).unwrap_or_else(|d| panic!("{file}: {} {}", d[0].code, d[0].message));
    let cycle = r.diags.iter().any(|d| d.code == "W_DC_CYCLE");
    let n = r.node_v.len();
    let mut sum = vec![0.0f64; n];
    let mut big = vec![0.0f64; n];
    for (k, p) in c.parts.iter().enumerate() {
        let mut pw = 0.0;
        for (j, &net) in p.nets.iter().enumerate() {
            let i = r.pin_i[k].get(j).copied().unwrap_or(0.0);
            sum[net] += i;
            big[net] = big[net].max(i.abs());
            pw += r.node_v[net] * i;
        }
        assert!((pw - r.power[k]).abs() <= 1e-9 + 1e-9 * pw.abs(), "{file}: power of {} {} vs sum v*i {}", p.id, r.power[k], pw);
    }
    // net 0 (ground) is left out: a ground symbol carries no current of its own
    for net in 1..n {
        assert!(sum[net].abs() <= 1e-9 + 1e-6 * big[net], "{file}: the pin currents into net {} ({}) sum to {} A, not 0 (largest {} A)", net, c.nets[net].name, sum[net], big[net]);
    }
    cycle
}

#[test]
fn kirchhoff_holds_at_an_operating_point_that_keeps_switching() {
    let mut cycles = 0;
    for f in [
        "oscillators/555-astable.bsc",
        "timing/555-astable-duty-below-50-percent-steering-diode.bsc",
        "latches-and-flip-flops/master-slave-d-flip-flop.bsc",
        "logic-families/cmos-d-latch-transmission-gates.bsc",
        "control-systems/bang-bang-thermostat-hysteresis.bsc",
    ] {
        cycles += check(f) as usize;
    }
    // the case the test is about must be there
    assert!(cycles >= 2, "only {cycles} of the circuits had W_DC_CYCLE");
}

#[test]
fn the_555_astable_operating_point_currents_match_the_hand_values() {
    let json = std::fs::read_to_string(format!("{}/../../examples/oscillators/555-astable.bsc", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let c = bs_engine::load(&json).unwrap();
    let r = op(&c).unwrap();
    let k = c.parts.iter().position(|p| p.id == "U1").unwrap();
    let v = |net: usize| r.node_v[net];
    let u = &c.parts[k];
    // out (pin 2) drives R1 (470 ohm) and the LED: the current into the pin is minus R1's current
    let r1 = c.parts.iter().position(|p| p.id == "R1").unwrap();
    let i_r1 = (v(c.parts[r1].nets[0]) - v(c.parts[r1].nets[1])) / 470.0;
    assert!((r.pin_i[k][2] + i_r1).abs() < 1e-9, "U1 out {} A, R1 carries {} A", r.pin_i[k][2], i_r1);
    // vcc (pin 7) takes what V1 supplies, less RA's few nA
    let v1 = c.parts.iter().position(|p| p.id == "V1").unwrap();
    assert!((r.pin_i[k][7] + r.pin_i[v1][0]).abs() < 1e-7, "U1 vcc {} A, V1 {} A", r.pin_i[k][7], r.pin_i[v1][0]);
    // a 555 at 9 V dissipates tens of milliwatts here, not watts
    assert!(r.power[k] > 0.0 && r.power[k] < 0.2, "U1 power {} W", r.power[k]);
    let _ = u;
}
