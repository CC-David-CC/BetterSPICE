use crate::common;
use bs_engine::analysis;
use bs_engine::*;

fn ladder_json(n: usize) -> String {
    // n series resistors with a shunt resistor at every node, V1 at the head
    let mut parts = vec![r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,2]],"p":{"v":5}}"#.to_string(), r#"{"id":"G","type":"gnd","pins":[[0,-2]]}"#.to_string()];
    let mut wires = vec![r#"[0,0,0,-2]"#.to_string()];
    for k in 0..n {
        let x = 4 * (k as i32);
        parts.push(format!(r#"{{"id":"RS{k}","type":"res","pins":[[{x},2],[{},2]],"p":{{"r":10}}}}"#, x + 4));
        parts.push(format!(r#"{{"id":"RP{k}","type":"res","pins":[[{},2],[{},6]],"p":{{"r":1000}}}}"#, x + 4, x + 4));
        parts.push(format!(r#"{{"id":"C{k}","type":"cap","pins":[[{},6],[{},10]],"p":{{"c":1e-9}}}}"#, x + 4, x + 4));
        wires.push(format!("[{},10,{},-2]", x + 4, x + 4));
    }
    format!(r#"{{"bsc":1,"parts":[{}],"wires":[{}]}}"#, parts.join(","), wires.join(","))
}

#[test]
fn big_ladder_op_and_tran_time() {
    for n in [6000usize] {
        let c = load(&ladder_json(n)).unwrap();
        let t0 = std::time::Instant::now();
        let o = analysis::op(&c).unwrap();
        let t_op = t0.elapsed();
        assert!(t_op.as_secs_f64() < 30.0, "operating point of {} nets took {t_op:?} (ordering must be near-linear)", c.nets.len());
        let (mn, mx) = o.node_v.iter().fold((f64::MAX, f64::MIN), |a, &v| (a.0.min(v), a.1.max(v)));
        assert!(mn >= -5.0 - 1e-9 && mx <= 1e-9 && mn.is_finite(), "node voltages out of range: {mn} .. {mx}");
        let t1 = std::time::Instant::now();
        let w = analysis::tran(&c, 1e-6, 1e-7).unwrap();
        println!("n = {n}: nets {} op {:?} tran({} pts) {:?}", c.nets.len(), t_op, w.t.len(), t1.elapsed());
    }
}
