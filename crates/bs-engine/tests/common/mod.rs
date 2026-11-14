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
        ps.push(format!("{{\"id\":\"{}\",\"type\":\"{}\"{},\"pins\":[{}],\"p\":{}}}", id, ty.split(':').next().unwrap(), ty.split_once(':').map(|(_, v)| format!(",\"variant\":\"{v}\"")).unwrap_or_default(), pp.join(","), if p.is_empty() { "{}" } else { p }));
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

pub fn wave<'a>(w: &'a Waves, name: &str) -> &'a [f64] {
    &w.get(name).unwrap_or_else(|| panic!("no series {name}: {:?}", w.series.iter().map(|s| &s.name).collect::<Vec<_>>())).values
}

pub fn wave_at(w: &Waves, name: &str, t: f64) -> f64 {
    let s = wave(w, name);
    let k = w.t.partition_point(|&x| x < t);
    if k == 0 {
        return s[0];
    }
    if k >= w.t.len() {
        return s[s.len() - 1];
    }
    let (t0, t1) = (w.t[k - 1], w.t[k]);
    s[k - 1] + (s[k] - s[k - 1]) * (t - t0) / (t1 - t0)
}

/// Times where a series crosses `level` going up.
pub fn rising_crossings(w: &Waves, name: &str, level: f64) -> Vec<f64> {
    let s = wave(w, name);
    let mut out = Vec::new();
    for k in 1..s.len() {
        if s[k - 1] < level && s[k] >= level {
            let f = (level - s[k - 1]) / (s[k] - s[k - 1]);
            out.push(w.t[k - 1] + f * (w.t[k] - w.t[k - 1]));
        }
    }
    out
}

pub fn avg_between(w: &Waves, name: &str, t0: f64, t1: f64) -> f64 {
    let s = wave(w, name);
    let mut acc = 0.0;
    for k in 1..w.t.len() {
        let (a, b) = (w.t[k - 1].max(t0), w.t[k].min(t1));
        if b > a {
            acc += 0.5 * (s[k - 1] + s[k]) * (b - a);
        }
    }
    acc / (t1 - t0)
}

/// Like `net`, with variants set before validation.
pub fn net_var(parts: &[(&str, &str, &[&str], &str)], variants: &[(&str, &str)]) -> Circuit {
    let mut c = net_unchecked_raw(parts);
    for (id, v) in variants {
        for p in c.file.parts.iter_mut() {
            if p.id == *id {
                p.variant = Some(v.to_string());
            }
        }
    }
    match bs_engine::from_file(c.file) {
        Ok(c) => c,
        Err(d) => panic!("{d:#?}"),
    }
}

fn net_unchecked_raw(parts: &[(&str, &str, &[&str], &str)]) -> Circuit {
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
    parse(&json).unwrap()
}
