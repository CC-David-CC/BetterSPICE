//! HX4-14: a source written with ngspice's parameter names (PULSE td tr tf pw per, SIN vo va td, SFFM / AM fc) ran on the
//! defaults without a word: `"pw": 1e-3, "per": 2e-3` gave the 5 us / 10 us default pulse. They are read as BetterSPICE's
//! names now (the same waveform as the part written with them), and a part that sets both names is told which one is used.
use bs_engine::analysis::tran;
use bs_engine::params::SPICE_ALIASES;

fn doc(ty: &str, p: &str) -> String {
    format!(
        r#"{{"bsc": 1, "name": "src", "parts": [
        {{"id": "V1", "type": "{ty}", "pins": [[0, 0], [0, 4]], "p": {p}}},
        {{"id": "R1", "type": "res", "pins": [[0, 0], [4, 0]], "p": {{"r": 1000}}}},
        {{"id": "G", "type": "gnd", "pins": [[0, 4]]}}],
        "wires": [[0, 4, 4, 4], [4, 0, 4, 4]], "labels": [], "probes": []}}"#
    )
}

fn wave(ty: &str, p: &str, stop: f64, step: f64) -> Vec<(f64, f64)> {
    let c = bs_engine::load(&doc(ty, p)).unwrap();
    let w = tran(&c, stop, step).unwrap();
    let v = w.series.iter().find(|s| s.name.starts_with("V(")).unwrap();
    w.t.iter().copied().zip(v.values.iter().copied()).collect()
}

#[test]
fn the_table_is_the_shared_json() {
    let j: serde_json::Value = serde_json::from_str(include_str!("../../src/spice_aliases.json")).unwrap();
    let mut from_json = vec![];
    for (kind, m) in j.as_object().unwrap().iter().filter(|(k, _)| !k.starts_with('_')) {
        for (a, to) in m.as_object().unwrap() {
            from_json.push((kind.clone(), a.clone(), to.as_str().unwrap().to_string()));
        }
    }
    let mut ours: Vec<(String, String, String)> = SPICE_ALIASES.iter().map(|(k, a, t)| (k.to_string(), a.to_string(), t.to_string())).collect();
    from_json.sort();
    ours.sort();
    assert_eq!(ours, from_json);
}

#[test]
fn a_pulse_with_ngspice_names_is_the_same_pulse() {
    let spice = wave("vpulse", r#"{"v1": 0, "v2": 5, "td": 1e-4, "tr": 2e-5, "tf": 3e-5, "pw": 3e-4, "per": 1e-3}"#, 3e-3, 1e-5);
    let ours = wave("vpulse", r#"{"v1": 0, "v2": 5, "delay": 1e-4, "rise": 2e-5, "fall": 3e-5, "width": 3e-4, "period": 1e-3}"#, 3e-3, 1e-5);
    assert_eq!(spice, ours);
    // and not the default pulse (5 us wide every 10 us): at 0.3 ms the source is high, at 0.6 ms low
    let at = |t: f64| spice.iter().min_by(|a, b| (a.0 - t).abs().partial_cmp(&(b.0 - t).abs()).unwrap()).unwrap().1;
    assert!((at(3e-4) - 5.0).abs() < 1e-9 && at(6e-4).abs() < 1e-9, "{} {}", at(3e-4), at(6e-4));
}

#[test]
fn a_sine_with_ngspice_names_is_the_same_sine() {
    let spice = wave("vsin", r#"{"vo": 1, "va": 2, "freq": 1000, "td": 2e-4, "theta": 100, "phase": 30}"#, 3e-3, 1e-5);
    let ours = wave("vsin", r#"{"offset": 1, "amp": 2, "freq": 1000, "delay": 2e-4, "theta": 100, "phase": 30}"#, 3e-3, 1e-5);
    assert_eq!(spice, ours);
    let sffm = wave("vsin", r#"{"wave": "sffm", "vo": 0.5, "va": 1, "fc": 5000, "mdi": 2, "fs": 500}"#, 2e-3, 2e-6);
    let sffm2 = wave("vsin", r#"{"wave": "sffm", "offset": 0.5, "amp": 1, "freq": 5000, "mdi": 2, "fs": 500}"#, 2e-3, 2e-6);
    assert_eq!(sffm, sffm2);
}

#[test]
fn both_names_on_one_part_say_which_is_used() {
    let c = bs_engine::load(&doc("vpulse", r#"{"pw": 1e-3, "width": 2e-6}"#)).unwrap();
    assert_eq!(c.parts[0].num("width", 0.0), 2e-6);
    let d = bs_engine::validate(&c);
    let w = d.iter().find(|d| d.code == "W_PARAM_KEY").unwrap_or_else(|| panic!("{d:?}"));
    assert!(w.message.contains("\"pw\" (ngspice's name for \"width\")") && w.message.contains("\"width\" is used"), "{}", w.message);
    // a plain alias alone gives no warning: it is read
    let c = bs_engine::load(&doc("vpulse", r#"{"pw": 1e-3}"#)).unwrap();
    assert!(bs_engine::validate(&c).iter().all(|d| d.code != "W_PARAM_KEY"));
}
