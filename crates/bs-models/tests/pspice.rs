//! Cadence-encrypted TI model through PSpice (skipped when PSpice or the TI library is not on this machine):
//! LMH6601 (TI, `$CDNENCSTART` body, ti-regulators/LM3421/SNVMAB4_LM3421_TRANS.LIB) as a unity-gain follower.
//! Simulate (tran, op, ac, dc) must run the whole circuit in PSpice and return the ngspice result shape.

use std::path::PathBuf;

fn lib() -> Option<PathBuf> {
    let rel = "library/raw/ti-regulators/LM3421/SNVMAB4_LM3421_TRANS.LIB";
    // the checkout has no raw library on every PC: the folder BSPICE_MODELS names (the installed model library) holds it too
    let mut roots = vec![PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")];
    roots.extend(std::env::var_os("BSPICE_MODELS").filter(|m| !m.is_empty()).map(PathBuf::from));
    roots.into_iter().map(|r| r.join(rel)).find(|p| p.is_file()).map(|p| p.canonicalize().unwrap_or(p))
}

fn follower(lib: &std::path::Path) -> String {
    let lib = lib.display().to_string().replace('\\', "/");
    format!(
        r#"{{"bsc":1,"name":"lmh6601 follower","sim":{{"simulate":{{"stop":2e-3,"maxStep":2e-6}}}},"parts":[
      {{"id":"VIN","type":"vsin","pins":[[0,0],[0,4]],"p":{{"amp":0.5,"freq":1000}}}},
      {{"id":"VP","type":"vdc","pins":[[0,8],[0,4]],"p":{{"v":2.5}}}},
      {{"id":"VN","type":"vdc","pins":[[0,12],[0,4]],"p":{{"v":-2.5}}}},
      {{"id":"U1","type":"subckt","pins":[[0,0],[8,0],[0,8],[0,12],[8,0]],"p":{{"model":"LMH6601","lib":"{lib}"}}}},
      {{"id":"RL","type":"res","pins":[[8,0],[0,4]],"p":{{"r":1000}}}},
      {{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[],"labels":[{{"name":"OUT","at":[8,0]}},{{"name":"IN","at":[0,0]}}]}}"#
    )
}

#[test]
fn encrypted_ti_opamp_follower_is_detected_and_netlisted_for_pspice() {
    let Some(lib) = lib() else {
        bs_ngspice::skip_test!("TI library not present");
    };
    let json = follower(&lib);
    let c = bs_engine::load(&json).unwrap();
    let dir = std::env::temp_dir();
    // detection needs no PSpice: the part's model is Cadence-encrypted
    assert_eq!(bs_models::pspice::encrypted_parts(&c, &dir), vec!["U1".to_string()]);
    assert!(bs_models::pspice::needs_pspice(&c, &dir));
    let (net, _) = bs_models::pspice::pspice_netlist(&c, &dir, None).unwrap_or_else(|e| panic!("{e:?}"));
    assert!(net.contains(".LIB \"") && net.contains("XU1 IN OUT ") && net.contains(" LMH6601\n"), "{net}");
}

#[test]
#[ignore = "PSpice is never run on the test machines (owner rule); run by hand with --ignored where PSpice is allowed"]
fn encrypted_ti_opamp_follower_runs_in_pspice() {
    let Some(lib) = lib() else {
        bs_ngspice::skip_test!("TI library not present");
    };
    let json = follower(&lib);
    let dir = std::env::temp_dir();
    if bs_models::pspice::find_pspice().is_none() {
        bs_ngspice::skip_test!("PSpice not installed");
    }
    // F5 transient
    let r = bs_models::accurate::simulate_accurate(&json, "tran", &serde_json::json!({"probes": ["V(OUT)", "V(IN)", "I(RL)", "I(VP)"]}), &dir).unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(r["engine"], "pspice");
    let w: bs_ngspice::NgWaves = serde_json::from_value(r["waves"].clone()).expect("ngspice result shape");
    let out = &w.get("V(OUT)").unwrap_or_else(|| panic!("{:?}", w.series.iter().map(|s| &s.name).collect::<Vec<_>>())).values;
    let inp = &w.get("V(IN)").unwrap().values;
    assert!(w.x.len() > 100 && (w.x.last().unwrap() - 2e-3).abs() < 1e-9, "{}", w.x.len());
    let pk = |v: &[f64]| v.iter().cloned().fold(f64::MIN, f64::max);
    let gain = pk(out) / pk(inp);
    assert!((gain - 1.0).abs() < 0.02, "follower gain {gain}");
    assert!(w.get("I(RL)").is_some() && w.get("I(VP)").is_some(), "{:?}", w.series.iter().map(|s| &s.name).collect::<Vec<_>>());
    // op: one point per vector, Iq drawn from VP
    let o = bs_models::accurate::simulate_accurate(&json, "op", &serde_json::json!({"probes": ["V(OUT)"]}), &dir).unwrap_or_else(|e| panic!("{e:?}"));
    let w: bs_ngspice::NgWaves = serde_json::from_value(o["waves"].clone()).unwrap();
    assert_eq!(w.analysis, "op");
    assert_eq!(w.get("V(OUT)").unwrap().values.len(), 1);
    // ac: complex, unity gain at 1 kHz
    let a = bs_models::accurate::simulate_accurate(&json, "ac", &serde_json::json!({"source": "VIN", "fStart": 1e3, "fStop": 1e8, "ptsPerDec": 5}), &dir).unwrap_or_else(|e| panic!("{e:?}"));
    let w: bs_ngspice::NgWaves = serde_json::from_value(a["waves"].clone()).unwrap();
    let s = w.get("V(OUT)").unwrap();
    let m0 = (s.values[0].powi(2) + s.imag.as_ref().unwrap()[0].powi(2)).sqrt();
    assert!((m0 - 1.0).abs() < 0.01, "{m0}");
    // dc sweep of the input
    let d = bs_models::accurate::simulate_accurate(&json, "dc", &serde_json::json!({"source": "VIN", "start": -1, "stop": 1, "step": 0.5}), &dir).unwrap_or_else(|e| panic!("{e:?}"));
    let w: bs_ngspice::NgWaves = serde_json::from_value(d["waves"].clone()).unwrap();
    assert_eq!(w.x.len(), 5);
    let o = &w.get("V(OUT)").unwrap().values;
    assert!((o[4] - 1.0).abs() < 0.02, "{o:?}");
}

#[cfg(windows)]
#[test]
#[ignore = "PSpice is never run on the test machines (owner rule); run by hand with --ignored where PSpice is allowed"]
fn pspice_runs_leave_no_visible_window_and_no_process() {
    if bs_models::pspice::find_pspice().is_none() {
        bs_ngspice::skip_test!("PSpice not installed");
    }
    let dir = std::env::temp_dir().join(format!("bs-psp-hidden-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("t.cir"), "* t\nV1 1 0 PULSE(0 1 0 1u 1u 1m 2m)\nR1 1 2 1k\nC1 2 0 1u\n.TRAN 10u 4m\n.PROBE/CSDF V([2])\n.END\n").unwrap();
    let exe = bs_models::pspice::find_pspice().unwrap();
    let pid = std::cell::Cell::new(0u32);
    let mut max_visible = 0usize;
    let mut on_desktop = 0usize;
    let out = dir.join("t.out");
    let mut done = || {
        if pid.get() != 0 {
            max_visible = max_visible.max(bs_models::pspice_proc::visible_windows(pid.get()));
            on_desktop = on_desktop.max(bs_models::pspice_proc::private_desktop_windows(pid.get()));
        }
        std::fs::read_to_string(&out).map(|s| s.contains("Total job time")).unwrap_or(false)
    };
    let ended = bs_models::pspice_proc::run_hidden(&exe, &["-r", "t.cir"], &dir, std::time::Duration::from_secs(90), &|| false, &mut done, &mut |p| pid.set(p)).unwrap();
    let pid = pid.get();
    assert!(pid != 0, "{ended:?}");
    assert_eq!(max_visible, 0, "PSpice showed a window on the user's desktop");
    assert!(std::fs::read_to_string(&out).unwrap_or_default().contains("JOB CONCLUDED"), "{ended:?}");
    // the process and everything it started are gone
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert!(bs_models::pspice_proc::descendants(pid).is_empty());
    eprintln!("windows on the private desktop: {on_desktop}");
    let _ = std::fs::remove_dir_all(&dir);
}
