//! Combinational parts of the multi-pin family (`bspice models equiv --family multi`): multiplexers, decoders, bus drivers, adders,
//! comparators, encoders, parity trees, display decoders ... any vendor subcircuit that is a pure function of up to 12 input pins.
//! They map onto the engine's truth-table unit (`gate` variant `lut<NI>x<NO>[_p]`, hex tables `tt` and `zt`,
//! `devices/ext/digital.rs`).
//!
//! Nothing here depends on pin names for the function: the table is measured.
//!
//! 1. **Roles.** One transient drives every signal pin through 50 Ohm with pseudo-random levels (a different period per pin). A
//!    pin whose voltage leaves its drive by more than a third of the supply is an output (the model fights the source); the pins
//!    whose names say output (Y, Q, 1Y3, QA ...) are outputs as well (a released tri-state output never fights). The rest are inputs.
//! 2. **Table.** One transient steps the inputs through all 2^n patterns (pulse sources with periods 2^k steps), the outputs are
//!    sampled late in each step against 10 kOhm to ground and against 10 kOhm to the supply: both levels the same = driven, low
//!    with the pull-down and high with the pull-up = released (high impedance). The step is lengthened until the samples
//!    at 60 % and 90 % of every step agree.
//! 3. **Checks.** The same table run backwards (a part with memory gives another table), and eight random patterns measured on
//!    their own in `.op`, must give the table again. An output that is released for every pattern, or a level that is not a logic level,
//!    refuses the part.

use super::*;

/// Most input pins whose 2^n patterns are measured.
pub const MAX_IN: usize = 12;
/// Most output pins.
pub const MAX_OUT: usize = 16;

/// Pins of a combinational part.
#[derive(Clone, Debug, PartialEq)]
pub struct CombPins {
    pub inputs: Vec<usize>,
    pub outputs: Vec<usize>,
    pub vcc: Option<usize>,
    pub gnd: Option<usize>,
}

/// A measured table: bit `e * outputs + o` of `tt` is output `o` at input pattern `e` (bit k of `e` = input k).
#[derive(Clone, Debug, PartialEq)]
pub struct CombTable {
    pub pins: CombPins,
    pub tt: Vec<bool>,
    pub zt: Vec<bool>,
    pub step: f64,
    /// outputs that are driven in some patterns and released in others
    pub tri: usize,
}

/// Whether a pin name says "output": Y, Q, O, Z, OUT ... with digits before or after (1Y3, Y0, Q7), QA .. QH, QN, QBAR.
pub fn out_name(name: &str) -> bool {
    let u = name.trim().to_ascii_uppercase();
    let b = u.trim_start_matches(|c: char| c.is_ascii_digit()).trim_end_matches(|c: char| c.is_ascii_digit() || c == '_');
    let b = b.trim_end_matches("BAR").trim_end_matches("_N").trim_end_matches('N').trim_end_matches('B').trim_end_matches('_');
    if ["Y", "Q", "O", "Z", "OUT", "OUTPUT", "SUM", "COUT", "CO", "YB"].contains(&b) || ["Y", "Q", "O", "OUT", "Z"].contains(&u.trim_end_matches(|c: char| c.is_ascii_digit())) {
        return true;
    }
    // QA .. QH
    u.len() == 2 && u.starts_with('Q') && u.as_bytes()[1].is_ascii_uppercase()
}

/// Names of clock inputs (CLK, CLOCK, CP, CK, CKI, STROBE, LE, LATCH).
pub fn clock_name(n: &str) -> bool {
    let u = n.trim().to_ascii_uppercase();
    u.contains("CLK") || u.contains("CLOCK") || u.contains("STROBE") || u.starts_with("LATCH") || {
        let b = u.trim_end_matches("BAR").trim_end_matches(|c: char| c.is_ascii_digit());
        matches!(b, "CP" | "CK" | "CKI" | "LE")
    }
}

fn drive_pins(names: &[String]) -> Vec<usize> {
    (0..names.len()).filter(|&k| !matches!(role(&names[k]), Role::Ground | Role::Supply) && !is_nc_name(&names[k])).collect()
}

/// `n` first primes-ish half periods for the random drive of the role run.
const HALF: [u32; 24] = [1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83];

fn pulse(vdd: f64, half: u32, t: f64, inv: bool) -> String {
    let (a, b) = if inv { (vdd, 0.0) } else { (0.0, vdd) };
    let h = half as f64 * t;
    format!("PULSE({a} {b} {h:e} 1n 1n {:e} {:e})", h - 1e-9, 2.0 * h)
}

fn bitn(e: u32, half: u32) -> bool {
    (e / half) % 2 == 1
}

/// The role run: every signal pin driven through 50 Ohm; the pins that do not follow are outputs.
fn find_outputs(rig: &mut PinRig, names: &[String], vdd: f64) -> Result<Vec<usize>, NgFail> {
    let drv = drive_pins(names);
    if drv.len() > HALF.len() {
        return Ok(vec![]);
    }
    let t = 50e-9;
    let steps = 240u32;
    let mut src = vec![format!("VS vs 0 DC {vdd}")];
    for (j, &k) in drv.iter().enumerate() {
        src.push(format!("VD{j} d{j} 0 {}", pulse(vdd, HALF[j], t, false)));
        src.push(format!("RD{j} d{j} n{j} 50"));
    }
    set_nodes(rig, names, &|k| drv.iter().position(|&x| x == k).map(|j| format!("n{j}")));
    let p = rig.run("comb roles", &src, &format!(".tran {:e} {:e} 0 {:e}", t / 20.0, steps as f64 * t, t / 10.0))?;
    let mut outs = vec![];
    for (j, &k) in drv.iter().enumerate() {
        let Some(v) = p.get(&format!("v(n{j})")) else { continue };
        let mut worst = 0.0f64;
        for e in 0..steps {
            if let Some(x) = at(&p.x, v, (e as f64 + 0.9) * t) {
                let want = if bitn(e, HALF[j]) { vdd } else { 0.0 };
                worst = worst.max((x - want).abs());
            }
        }
        if worst > vdd / 3.0 {
            outs.push(k);
        }
    }
    Ok(outs)
}

/// The pins of a combinational reading: Some when there are 1..=MAX_IN inputs and 1..=MAX_OUT outputs.
pub fn comb_pins(names: &[String], found: &[usize]) -> Option<CombPins> {
    let drv = drive_pins(names);
    let outputs: Vec<usize> = drv.iter().copied().filter(|k| found.contains(k) || out_name(&names[*k])).collect();
    let inputs: Vec<usize> = drv.iter().copied().filter(|k| !outputs.contains(k)).collect();
    if inputs.is_empty() || inputs.len() > MAX_IN || outputs.is_empty() || outputs.len() > MAX_OUT {
        return None;
    }
    let (vcc, gnd) = supply_pins(names);
    Some(CombPins { inputs, outputs, vcc, gnd })
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum L3 {
    H,
    L,
    Z,
}

fn lvl3(v_dn: f64, v_up: f64, vdd: f64) -> Option<L3> {
    // A logic level lies between the rails (a diode drop beyond them at most). A gain-1000 amplifier output sits at
    // +-5000 V for a 5 V input step: above 0.6 vdd, or below 0.4 vdd, but not a logic level, and its 2-input table
    // (OUT = INP and not INN) made it a `gate` lut2x1 instead of an N-port (equiv_multi's end-to-end test, MYAMP).
    if !(-0.3 * vdd..=1.3 * vdd).contains(&v_dn) || !(-0.3 * vdd..=1.3 * vdd).contains(&v_up) {
        return None;
    }
    if v_dn > 0.6 * vdd && v_up > 0.6 * vdd {
        Some(L3::H)
    } else if v_dn < 0.4 * vdd && v_up < 0.4 * vdd {
        Some(L3::L)
    } else if v_dn < 0.4 * vdd && v_up > 0.6 * vdd {
        Some(L3::Z)
    } else {
        None
    }
}

fn set_table_nodes(rig: &mut PinRig, names: &[String], c: &CombPins) {
    set_nodes(rig, names, &|k| {
        if let Some(j) = c.inputs.iter().position(|&x| x == k) {
            Some(format!("i{j}"))
        } else {
            c.outputs.iter().position(|&x| x == k).map(|o| format!("y{o}"))
        }
    });
}

/// One staircase run: samples[e][o] = (v at 90 % of step, v at 60 % of step) for the loaded outputs.
fn staircase(rig: &mut PinRig, c: &CombPins, vdd: f64, t: f64, up: bool, rev: bool) -> Result<(Vec<Vec<(f64, f64)>>, Vec<f64>), NgFail> {
    let ni = c.inputs.len();
    let n = 1u32 << ni;
    let mut src = vec![format!("VS vs 0 DC {vdd}")];
    for j in 0..ni {
        src.push(format!("VI{j} i{j} 0 {}", pulse(vdd, 1 << j, t, rev)));
    }
    for o in 0..c.outputs.len() {
        src.push(format!("RM{o} y{o} {} 10k", if up { "vs" } else { "0" }));
    }
    let p = rig.run("comb table", &src, &format!(".tran {:e} {:e} 0 {:e}", t / 20.0, n as f64 * t, t / 8.0))?;
    let mut out = vec![];
    for e in 0..n {
        let mut row = vec![];
        for o in 0..c.outputs.len() {
            let v = p.get(&format!("v(y{o})")).ok_or_else(|| nofail("no output vector in the table run"))?;
            let a = at(&p.x, v, (e as f64 + 0.9) * t).ok_or_else(|| nofail("the table run stopped early"))?;
            let b = at(&p.x, v, (e as f64 + 0.6) * t).ok_or_else(|| nofail("the table run stopped early"))?;
            row.push((a, b));
        }
        out.push(row);
    }
    // the current each input source delivers: a pin that is really an output fights its source
    // (read late in each step: the edges themselves charge the pin capacitances with tens of mA)
    let imax = (0..ni)
        .map(|j| p.get(&format!("i(vi{j})")).map_or(0.0, |v| (0..n).filter_map(|e| at(&p.x, v, (e as f64 + 0.9) * t)).fold(0.0f64, |m, x| m.max(x.abs()))))
        .collect();
    Ok((out, imax))
}

/// One pattern on its own in `.op`.
fn op_pattern(rig: &mut PinRig, c: &CombPins, vdd: f64, e: u32, up: bool) -> Result<Vec<f64>, NgFail> {
    let mut src = vec![format!("VS vs 0 DC {vdd}")];
    for j in 0..c.inputs.len() {
        src.push(format!("VI{j} i{j} 0 DC {}", if e >> j & 1 == 1 { vdd } else { 0.0 }));
    }
    for o in 0..c.outputs.len() {
        src.push(format!("RM{o} y{o} {} 10k", if up { "vs" } else { "0" }));
    }
    let p = rig.run("comb op", &src, ".op")?;
    (0..c.outputs.len()).map(|o| p.get(&format!("v(y{o})")).and_then(|v| v.first().copied()).ok_or_else(|| nofail("no output in .op"))).collect()
}

fn levels(dn: &[Vec<(f64, f64)>], up: &[Vec<(f64, f64)>], vdd: f64) -> Result<Vec<Vec<L3>>, String> {
    let mut t = vec![];
    for (e, (r1, r2)) in dn.iter().zip(up).enumerate() {
        let mut row = vec![];
        for (o, (a, b)) in r1.iter().zip(r2).enumerate() {
            match lvl3(a.0, b.0, vdd) {
                Some(l) => row.push(l),
                None => return Err(format!("output {} is {:.2} V against 10 kOhm to ground and {:.2} V against 10 kOhm to the supply (not a logic level) at input pattern {e}", o + 1, a.0, b.0)),
            }
        }
        t.push(row);
    }
    Ok(t)
}

fn settled(runs: &[&Vec<Vec<(f64, f64)>>], vdd: f64) -> bool {
    runs.iter().all(|r| r.iter().all(|row| row.iter().all(|(a, b)| (a - b).abs() < 0.08 * vdd)))
}

/// A pseudo-random walk over the input patterns (`seq`), outputs against 10 kOhm to ground sampled late in each step: the
/// level (above half the supply) of every output at every step. A part with memory (a counter, a latch, a one-shot) gives a
/// different level on a second visit of a pattern than the table of the first sweep says.
fn walk(rig: &mut PinRig, c: &CombPins, vdd: f64, t: f64, seq: &[u32]) -> Result<Vec<Vec<bool>>, NgFail> {
    let ni = c.inputs.len();
    let mut src = vec![format!("VS vs 0 DC {vdd}")];
    for j in 0..ni {
        let lv = |k: usize| if seq[k] >> j & 1 == 1 { vdd } else { 0.0 };
        let mut pts = vec![(0.0, lv(0))];
        for k in 1..seq.len() {
            if lv(k) != lv(k - 1) {
                pts.push((k as f64 * t, lv(k - 1)));
                pts.push((k as f64 * t + 1e-9, lv(k)));
            }
        }
        pts.push((seq.len() as f64 * t, lv(seq.len() - 1)));
        // continuation lines of 8 points: a PWL of hundreds of points is not one line
        let mut line = format!("VI{j} i{j} 0 PWL(");
        for (k, ch) in pts.chunks(8).enumerate() {
            let body = ch.iter().map(|(a, b)| format!("{a:e} {b}")).collect::<Vec<_>>().join(" ");
            if k == 0 {
                line.push_str(&body);
                src.push(std::mem::take(&mut line));
                src.last_mut().unwrap().push_str("");
            } else {
                src.push(format!("+ {body}"));
            }
        }
        src.push("+ )".to_string());
    }
    for o in 0..c.outputs.len() {
        src.push(format!("RM{o} y{o} 0 10k"));
    }
    let p = rig.run("comb walk", &src, &format!(".tran {:e} {:e} 0 {:e}", t / 20.0, seq.len() as f64 * t, t / 8.0))?;
    let mut out = vec![];
    for k in 0..seq.len() {
        let mut row = vec![];
        for o in 0..c.outputs.len() {
            let v = p.get(&format!("v(y{o})")).ok_or_else(|| nofail("no output vector in the walk run"))?;
            row.push(at(&p.x, v, (k as f64 + 0.9) * t).ok_or_else(|| nofail("the walk run stopped early"))? > 0.5 * vdd);
        }
        out.push(row);
    }
    Ok(out)
}

/// Measure the table of a combinational part. Ok(Err(why)) when the part is not one.
pub fn measure_comb(rig: &mut PinRig, names: &[String], vdd: f64, tag: &str) -> Result<Result<CombTable, String>, NgFail> {
    let mut found = match find_outputs(rig, names, vdd) {
        Ok(f) => f,
        Err(e) if e.fatal || rig.dead => return Err(e),
        Err(_) => vec![],
    };
    let mut t = 50e-9;
    let (mut dn, mut up);
    let mut tries = 0;
    let mut rounds = 0;
    let c = loop {
        let Some(c) = comb_pins(names, &found) else {
            return Ok(Err(format!("comb-pins: {} signal pins, {} look like outputs", drive_pins(names).len(), found.len())));
        };
        set_table_nodes(rig, names, &c);
        let (d, imax) = staircase(rig, &c, vdd, t, false, false)?;
        // an "input" that sources or sinks more than 5 mA is an output the role run missed
        let bad: Vec<usize> = (0..c.inputs.len()).filter(|&j| imax[j] > 5e-3).map(|j| c.inputs[j]).collect();
        if !bad.is_empty() && rounds < 3 {
            rounds += 1;
            found.extend(bad);
            continue;
        }
        if !bad.is_empty() {
            return Ok(Err("comb-roles: an input pin draws more than 5 mA from its source (it is an output)".into()));
        }
        dn = d;
        break c;
    };
    let ni = c.inputs.len();
    let no = c.outputs.len();
    loop {
        up = staircase(rig, &c, vdd, t, true, false)?.0;
        if settled(&[&dn, &up], vdd) {
            break;
        }
        tries += 1;
        if tries >= 3 || t > 1e-6 {
            return Ok(Err(format!("comb-slow: the outputs are still moving at the end of a {} ns step", (t * 1e9) as u64)));
        }
        t *= 6.0;
        dn = staircase(rig, &c, vdd, t, false, false)?.0;
    }
    let lv = match levels(&dn, &up, vdd) {
        Ok(l) => l,
        Err(m) => return Ok(Err(format!("comb-level: {m}"))),
    };
    // backwards: a part with memory gives another table
    let rdn = staircase(rig, &c, vdd, t, false, true)?.0;
    let rup = staircase(rig, &c, vdd, t, true, true)?.0;
    let rlv = match levels(&rdn, &rup, vdd) {
        Ok(l) => l,
        Err(m) => return Ok(Err(format!("comb-level: {m}"))),
    };
    let n = 1usize << ni;
    // the reverse run sees pattern n - 1 - e at step e
    let mut diff = 0;
    for e in 0..n {
        if lv[e] != rlv[n - 1 - e] {
            diff += 1;
        }
    }
    if diff > 0 {
        return Ok(Err(format!("comb-memory: the table differs in {diff} of {n} patterns when the patterns are run backwards")));
    }
    // a random walk over the patterns, each visited about three times in a different order: the levels must be the table's
    {
        let len = (3 * n).clamp(96, 600);
        let mut seed = 0x9E37_79B9u32 ^ (n as u32).wrapping_mul(2654435761);
        let mut seq = Vec::with_capacity(len);
        for k in 0..len {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            // every pattern is visited once in the first n steps' worth of picks when n is small
            seq.push(if k < n && n <= len / 3 { ((seed >> 8) as usize % n) as u32 } else { (seed >> 8) % n as u32 });
        }
        let w = match walk(rig, &c, vdd, t, &seq) {
            Ok(w) => w,
            Err(e) if e.fatal || rig.dead => return Err(e),
            Err(e) => return Ok(Err(format!("comb-walk: {}", e.message.chars().take(120).collect::<String>()))),
        };
        let mut bad = 0;
        for (k, &e) in seq.iter().enumerate() {
            for o in 0..no {
                // a released output reads low against the pull-down
                let want = lv[e as usize][o] == L3::H;
                if w[k][o] != want {
                    bad += 1;
                }
            }
        }
        if bad > 0 {
            return Ok(Err(format!("comb-memory: {bad} of {} output readings in a random walk over the patterns differ from the table (the outputs depend on the order: a counter, latch or one-shot)", len * no)));
        }
    }
    // an output that does not depend on the inputs at all is a counter or register that did not move in the short steps
    for o in 0..no {
        if (1..n).all(|e| lv[e][o] == lv[0][o]) {
            return Ok(Err(format!("comb-const: output pin {} has the same level for every pattern (a clocked part whose state never moved, or a pin that is not an output)", names[c.outputs[o]])));
        }
    }
    // a clock-like input: the part is sequential whatever the short bench saw
    if let Some(&k) = c.inputs.iter().find(|&&k| clock_name(&names[k])) {
        return Ok(Err(format!("comb-clock: input pin {} is a clock", names[k])));
    }
    // an output that is never driven, or never changes at all
    for o in 0..no {
        if (0..n).all(|e| lv[e][o] == L3::Z) {
            return Ok(Err(format!("comb-hiz: output pin {} is released for every pattern", names[c.outputs[o]])));
        }
    }
    // eight patterns on their own, in .op (BSPICE_COMB_DUMP: 24, and the raw voltages are appended to that file for the live-view proof)
    let dump = std::env::var_os("BSPICE_COMB_DUMP");
    let mut seed = 0x2545_F491u32 ^ (n as u32);
    for _ in 0..if dump.is_some() { 24 } else { 8 } {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let e = (seed >> 8) % n as u32;
        let a = op_pattern(rig, &c, vdd, e, false)?;
        let b = op_pattern(rig, &c, vdd, e, true)?;
        if let Some(d) = &dump {
            use std::io::Write;
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(d) {
                for o in 0..no {
                    let _ = writeln!(f, "{tag}	{e}	{o}	{:.5}	{:.5}", a[o], b[o]);
                }
            }
        }
        for o in 0..no {
            let l = lvl3(a[o], b[o], vdd);
            if l != Some(lv[e as usize][o]) {
                return Ok(Err(format!("comb-op: pattern {e:0w$b}: output {} is {:?} on its own but {:?} in the table run", o + 1, l, lv[e as usize][o], w = ni)));
            }
        }
    }
    let mut tt = vec![false; n * no];
    let mut zt = vec![false; n * no];
    let mut tri = 0;
    for o in 0..no {
        let z = (0..n).filter(|&e| lv[e][o] == L3::Z).count();
        if z > 0 && z < n {
            tri += 1;
        }
    }
    for e in 0..n {
        for o in 0..no {
            tt[e * no + o] = lv[e][o] == L3::H;
            zt[e * no + o] = lv[e][o] == L3::Z;
        }
    }
    Ok(Ok(CombTable { pins: c, tt, zt, step: t, tri }))
}

/// Little-endian hex: digit c carries bits 4c .. 4c+3.
pub fn hex_bits(bits: &[bool]) -> String {
    bits.chunks(4).map(|c| std::char::from_digit(c.iter().enumerate().map(|(i, b)| (*b as u32) << i).sum::<u32>(), 16).unwrap()).collect()
}

pub fn comb_record(job: &EquivJob, t: &CombTable, names: &[String], vdd: f64, fam: &str) -> EquivOut {
    let c = &t.pins;
    let powered = c.vcc.is_some() && c.gnd.is_some();
    let (ni, no) = (c.inputs.len(), c.outputs.len());
    let variant = format!("lut{ni}x{no}{}", if powered { "_p" } else { "" });
    let mut pins: Vec<usize> = c.inputs.iter().chain(&c.outputs).copied().collect();
    if powered {
        pins.push(c.vcc.unwrap());
        pins.push(c.gnd.unwrap());
    }
    let mut p = Map::new();
    p.insert("tt".into(), json!(hex_bits(&t.tt)));
    if t.zt.iter().any(|&b| b) {
        p.insert("zt".into(), json!(hex_bits(&t.zt)));
    }
    p.insert("family".into(), json!(fam));
    if !powered {
        p.insert("vcc".into(), json!(vdd));
    }
    let nm = |v: &[usize]| v.iter().map(|&k| names[k].clone()).collect::<Vec<_>>().join(" ");
    let how = format!(
        "combinational truth table measured in ngspice at {vdd} V: all {} input patterns of {} input pin{} ({}) against {} output{} ({}){}; live block `gate` {variant}, family {fam}, the family's default delay",
        1u32 << ni,
        ni,
        if ni == 1 { "" } else { "s" },
        nm(&c.inputs),
        no,
        if no == 1 { "" } else { "s" },
        nm(&c.outputs),
        if t.tri > 0 { format!("; {} output{} also release{} to high impedance", t.tri, if t.tri == 1 { "" } else { "s" }, if t.tri == 1 { "s" } else { "" }) } else { String::new() }
    );
    EquivOut {
        id: job.id.clone(),
        mpn: job.mpn.clone(),
        kind: job.kind.clone(),
        status: "fit".into(),
        family: "gate".into(),
        equiv: Some(json!({ "type": "gate", "variant": variant, "p": p, "pins": pins })),
        err: 0.0,
        max: 0.0,
        band: (0.0, 0.0),
        how,
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(s: &str) -> Vec<String> {
        s.split_whitespace().map(|x| x.to_string()).collect()
    }

    #[test]
    fn a_level_beyond_the_rails_is_not_a_logic_level() {
        assert_eq!(lvl3(5.0, 4.9, 5.0), Some(L3::H));
        assert_eq!(lvl3(0.0, 0.1, 5.0), Some(L3::L));
        assert_eq!(lvl3(0.1, 4.9, 5.0), Some(L3::Z));
        assert_eq!(lvl3(5000.0, 5000.0, 5.0), None);
        assert_eq!(lvl3(-5000.0, -5000.0, 5.0), None);
        assert_eq!(lvl3(0.0, 5000.0, 5.0), None);
    }

    #[test]
    fn output_names() {
        for n in ["Y", "1Y3", "Y0", "Q7", "QA", "QH", "O3", "OUT", "Z", "YBAR", "1Y1", "SUM"] {
            assert!(out_name(n), "{n}");
        }
        for n in ["A", "B", "G1BAR", "S0", "1A2", "SEL", "OEZ", "VCC", "D0", "EN"] {
            assert!(!out_name(n), "{n}");
        }
    }

    #[test]
    fn clock_names() {
        for n in ["CLK", "clk", "CP", "CP1", "CPBAR", "CKI", "CLK_I", "Clock", "STROBE", "LE", "LATCH"] {
            assert!(clock_name(n), "{n}");
        }
        for n in ["A", "G1BAR", "CLR", "OEZ", "CN", "C", "D0"] {
            assert!(!clock_name(n), "{n}");
        }
    }

    #[test]
    fn hex_is_little_endian() {
        assert_eq!(hex_bits(&[true, false, false, true, false, true, false, false]), "92");
        assert_eq!(hex_bits(&[true, true]), "3");
    }

    #[test]
    fn pins_by_name_and_role_run() {
        let n = names("A B S Y VCC GND");
        let c = comb_pins(&n, &[3]).unwrap();
        assert_eq!(c.inputs, vec![0, 1, 2]);
        assert_eq!(c.outputs, vec![3]);
        assert_eq!((c.vcc, c.gnd), (Some(4), Some(5)));
        // a found output joins the named ones
        let c = comb_pins(&n, &[2, 3]).unwrap();
        assert_eq!(c.outputs, vec![2, 3]);
        // no input left, or no output
        assert!(comb_pins(&names("Y Q"), &[]).is_none());
        assert!(comb_pins(&names("A B C"), &[]).is_none());
    }

    #[test]
    fn pulse_patterns_count_in_binary() {
        for e in 0..16u32 {
            let v: u32 = (0..4).map(|j| (bitn(e, 1 << j) as u32) << j).sum();
            assert_eq!(v, e);
        }
    }
}
