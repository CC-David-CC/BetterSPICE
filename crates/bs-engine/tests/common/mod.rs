#![allow(dead_code)]
use bs_engine::*;

pub fn read(name: &str) -> String {
    std::fs::read_to_string(format!("{}/tests/circuits/{}", env!("CARGO_MANIFEST_DIR"), name)).unwrap()
}

pub fn load_file(name: &str) -> Circuit {
    match load(&read(name)) {
        Ok(c) => c,
        Err(d) => panic!("{name}: {d:#?}"),
    }
}

/// Build a circuit from a compact part list: (id, type, pins, params JSON).
/// Pins are given as net labels: each distinct name gets a grid point with a
/// label; "0" is ground.
pub fn net(parts: &[(&str, &str, &[&str], &str)]) -> Circuit {
    let mut names: Vec<String> = Vec::new();
    let mut pts = Vec::new();
    let mut labels = Vec::new();
    let mut ps = Vec::new();
    let mut x = 0;
    let mut gnd_done = false;
    for (id, ty, pins, p) in parts {
        let mut pp = Vec::new();
        for pn in pins.iter() {
            x += 1;
            let pt = [x * 2, 0];
            pp.push(format!("[{},{}]", pt[0], pt[1]));
            labels.push(format!("{{\"name\":\"{}\",\"at\":[{},{}]}}", pn, pt[0], pt[1]));
            if !names.contains(&pn.to_string()) {
                names.push(pn.to_string());
            }
            pts.push(pt);
            if *pn == "0" && !gnd_done {
                gnd_done = true;
                ps.push(format!("{{\"id\":\"GND\",\"type\":\"gnd\",\"pins\":[[{},{}]]}}", pt[0], pt[1]));
            }
        }
        ps.push(format!("{{\"id\":\"{}\",\"type\":\"{}\",\"pins\":[{}],\"p\":{}}}", id, ty, pp.join(","), if p.is_empty() { "{}" } else { p }));
    }
    let json = format!("{{\"bsc\":1,\"name\":\"t\",\"parts\":[{}],\"wires\":[],\"labels\":[{}]}}", ps.join(","), labels.join(","));
    match load(&json) {
        Ok(c) => c,
        Err(d) => panic!("{d:#?}"),
    }
}

pub fn net_unchecked(parts: &[(&str, &str, &[&str], &str)]) -> Result<Circuit, Vec<Diag>> {
    let mut labels = Vec::new();
    let mut ps = Vec::new();
    let mut x = 0;
    let mut gnd_done = false;
    for (id, ty, pins, p) in parts {
        let mut pp = Vec::new();
        for pn in pins.iter() {
            x += 1;
            let pt = [x * 2, 0];
            pp.push(format!("[{},{}]", pt[0], pt[1]));
            if !pn.is_empty() {
                labels.push(format!("{{\"name\":\"{}\",\"at\":[{},{}]}}", pn, pt[0], pt[1]));
            }
            if *pn == "0" && !gnd_done {
                gnd_done = true;
                ps.push(format!("{{\"id\":\"GND\",\"type\":\"gnd\",\"pins\":[[{},{}]]}}", pt[0], pt[1]));
            }
        }
        ps.push(format!("{{\"id\":\"{}\",\"type\":\"{}\",\"pins\":[{}],\"p\":{}}}", id, ty, pp.join(","), if p.is_empty() { "{}" } else { p }));
    }
    let json = format!("{{\"bsc\":1,\"name\":\"t\",\"parts\":[{}],\"wires\":[],\"labels\":[{}]}}", ps.join(","), labels.join(","));
    load(&json)
}

pub fn v(op: &OpResult, name: &str) -> f64 {
    let i = op.net_names.iter().position(|n| n == name).unwrap_or_else(|| panic!("no net {name}"));
    op.node_v[i]
}

pub fn close(a: f64, b: f64, tol: f64) -> bool {
    (a - b).abs() <= tol * (1.0 + b.abs())
}
