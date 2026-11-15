// E15: stop and restart. A transient is cancelled at 100 different moments (a fixed pseudo-random series, so a failure reproduces);
// every cancelled run ends with "Simulation cancelled." (or has already finished), and the run after it gives exactly the
// numbers of a run that was never cancelled. Own test binary: cancel() stops every run of the process.
use bs_engine::analysis::run_state;
use std::time::{Duration, Instant};

const RC: &str = r#"{"bsc":1,"name":"rc","parts":[
  {"id":"V1","type":"vpulse","pins":[[0,0],[0,4]],"p":{"v1":0,"v2":1,"period":2e-5}},
  {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
  {"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{"c":1e-9}},
  {"id":"D1","type":"diode","pins":[[4,0],[8,0]],"p":{}},
  {"id":"R2","type":"res","pins":[[8,0],[8,4]],"p":{"r":2200}},
  {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,4,4],[4,4,8,4]],"labels":[]}"#;

fn digest(w: &bs_engine::types::Waves) -> (usize, Vec<u64>) {
    // every number exactly: the bits of t and of every series, folded
    let mut h = vec![w.t.len() as u64];
    let fold = |v: &[f64]| v.iter().fold(0xcbf29ce484222325u64, |a, x| (a ^ x.to_bits()).wrapping_mul(0x100000001b3));
    h.push(fold(&w.t));
    for s in &w.series {
        h.push(fold(&s.values));
    }
    (w.series.len(), h)
}

#[test]
fn cancel_at_100_moments_then_the_same_answer_as_an_uncancelled_run() {
    let c = bs_engine::load(RC).unwrap();
    let t0 = Instant::now();
    let reference = bs_engine::analysis::tran(&c, 4e-3, 2e-7).expect("reference run");
    let ref_ms = t0.elapsed().as_millis().max(5) as u64;
    let want = digest(&reference);
    assert!(reference.t.len() > 1000, "{}", reference.t.len());
    // a fixed series: xorshift, delays from 0 to about 1.2 times the whole run
    let mut x = 0x2545F4914F6CDD1Du64;
    let (mut cancelled, mut finished_first) = (0, 0);
    for k in 0..100 {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        let delay_us = x % (ref_ms * 1200);
        let c2 = c.clone();
        let h = std::thread::spawn(move || bs_engine::analysis::tran(&c2, 4e-3, 2e-7));
        std::thread::sleep(Duration::from_micros(delay_us));
        run_state::cancel();
        let r = h.join().expect("the run thread does not panic");
        match r {
            Err(e) => {
                assert_eq!(e[0].message, "Simulation cancelled.", "cancel {k} at {delay_us} us: {e:?}");
                cancelled += 1;
            }
            Ok(w) => {
                // finished before the cancel arrived: the answer is the right one
                assert_eq!(digest(&w), want, "cancel {k} at {delay_us} us came too late and the answer differs");
                finished_first += 1;
            }
        }
        // nothing is left behind: idle, and the run after it is the uncancelled answer
        assert!(run_state::progress().is_none(), "cancel {k}: still running");
        let again = bs_engine::analysis::tran(&c, 4e-3, 2e-7).unwrap_or_else(|e| panic!("run after cancel {k} at {delay_us} us: {e:?}"));
        assert_eq!(digest(&again), want, "run after cancel {k} at {delay_us} us is not the uncancelled answer");
    }
    assert!(cancelled >= 30, "the cancels did not land inside a run ({cancelled} of 100, {finished_first} too late)");
    eprintln!("100 cancels: {cancelled} stopped a run, {finished_first} came after the end; every later run equals the reference");
}
