//! An astable multivibrator of generic transistors (no model: no junction capacitance) in the live view. Each switch is
//! a jump of state with no solution near the old one at a small step: Newton cycled, the step fell to 1e-15 s and the run
//! stopped with E_SINGULAR at 23.5 ms (from LTspice's examples/Educational/astable.asc, generic NPNs). ngspice runs it at
//! 1.14 kHz; Simulate now gives 1138.5 / 1148.6 Hz against ngspice's 1138.1 / 1152.7 Hz.
use bs_engine::Live;

const ASTABLE: &str = r##"{"bsc":1,"name":"generic astable","parts":[{"id":"R1","type":"res","pins":[[-35,49],[-35,54]],"p":{"r":2000.0}},{"id":"R2","type":"res","pins":[[-6,49],[-6,54]],"p":{"r":2000.0}},{"id":"R3","type":"res","pins":[[-30,56],[-30,61]],"p":{"r":101000.0}},{"id":"R4","type":"res","pins":[[-14,56],[-14,61]],"p":{"r":100000.0}},{"id":"C1","type":"cap","pins":[[-23,64],[-27,64]],"p":{"c":1e-08}},{"id":"C2","type":"cap","pins":[[-15,64],[-19,64]],"p":{"c":1e-08}},{"id":"V1","type":"vdc","pins":[[-45,50],[-45,55]],"p":{"v":5.0}},{"id":"Q1","type":"npn","pins":[[-6,61],[-10,64],[-6,67]],"p":{}},{"id":"Q2","type":"npn","pins":[[-35,61],[-31,64],[-35,67]],"p":{}},{"id":"#FLG1","type":"gnd","pins":[[-6,68]],"p":{}},{"id":"#FLG2","type":"gnd","pins":[[-35,68]],"p":{}},{"id":"#FLG3","type":"gnd","pins":[[-45,57]],"p":{}}],"wires":[[-35,48,-45,48],[-6,48,-35,48],[-35,49,-35,48],[-6,49,-6,48],[-45,50,-45,48],[-35,55,-35,54],[-30,55,-35,55],[-23,55,-30,55],[-14,55,-19,55],[-6,55,-6,54],[-6,55,-14,55],[-30,56,-30,55],[-14,56,-14,55],[-45,57,-45,55],[-35,61,-35,55],[-6,61,-6,55],[-30,64,-30,61],[-30,64,-31,64],[-27,64,-30,64],[-23,64,-19,55],[-19,64,-23,55],[-14,64,-14,61],[-14,64,-15,64],[-10,64,-14,64],[-35,68,-35,67],[-6,68,-6,67]],"labels":[]}"##;

#[test]
fn generic_astable_runs_in_the_live_view() {
    let c = bs_engine::load(ASTABLE).unwrap();
    let mut l = Live::new(&c).unwrap();
    let mut t = 0.0;
    for _ in 0..400 {
        let r = l.advance(1e-4, 1e9);
        t = r.t;
        let errs: Vec<String> = r.diags.iter().filter(|d| d.is_error()).map(|d| format!("{} {}", d.code, d.message)).collect();
        assert!(errs.is_empty(), "stopped at {t} s: {errs:?}");
        assert!(!r.stopped, "stopped at {t} s");
    }
    assert!(t > 0.039, "reached only {t} s");
}
