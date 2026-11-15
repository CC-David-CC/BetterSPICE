//! Simulate with vendor models: when a circuit has parts with vendor / accurate-only models (`p.model` +
//! `p.lib` | `p.modelId`, or `subckt` parts), the `simulate` command runs AG11's accurate deck
//! (`bs_models::accurate::simulate_accurate`: our netlist with the vendor definitions spliced in) in ngspice and
//! returns the result in the SAME shape as the native engine, so the UI (shell adapters, agent bridge) needs no
//! second code path:
//! - tran / dc: `{analysis, t, x_name, series: [{name, unit, values}], diags, engine: "ngspice", netlist}`
//! - ac: `{analysis, f, series: [{name, mag_db, phase_deg}], ...}`
//! - op: `{analysis, net_names: ["0", ...], node_v: [0, ...], part_ids: [], pin_i: [], power: [], currents: {I(V1): A}, ...}`
//!
//! ngspice errors come back verbatim inside the Diag message ("ngspice (accurate mode) failed: <ngspice log>").
use serde_json::Value;
use std::path::Path;

pub use bs_cli::mcp::accurate_needed as needed;
#[cfg(test)]
use bs_cli::mcp::accurate_engine_shape as engine_shape;

/// Run `analysis` on the vendor-model deck. Err = Diag[] as JSON (the shape the native path rejects with).
pub fn simulate(json: &str, analysis: &str, params: &Value, base_dir: &Path) -> Result<Value, Value> {
    bs_cli::mcp::accurate_simulate(json, analysis, params, base_dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bs_cli::ngspice::{NgSeries, NgWaves};
    use serde_json::json;

    fn series(name: &str, unit: &str, values: Vec<f64>, imag: Option<Vec<f64>>) -> NgSeries {
        NgSeries { name: name.into(), raw: name.to_lowercase(), unit: unit.into(), values, imag }
    }

    #[test]
    fn shapes_match_the_native_engine() {
        let tran = NgWaves { analysis: "tran".into(), x_name: "time".into(), x: vec![0.0, 1e-3], series: vec![series("V(OUT)", "V", vec![0.0, 1.0], None)], warnings: vec!["timestep too small".into()], ..Default::default() };
        let v = engine_shape("tran", &tran, json!([]), json!("* deck"));
        assert_eq!(v["analysis"], "tran");
        assert_eq!(v["t"], json!([0.0, 1e-3]));
        assert_eq!(v["series"][0]["name"], "V(OUT)");
        assert_eq!(v["series"][0]["values"], json!([0.0, 1.0]));
        assert_eq!(v["engine"], "ngspice");
        assert!(v["diags"][0]["message"].as_str().unwrap().contains("timestep too small"));

        let ac = NgWaves { analysis: "ac".into(), x_name: "frequency".into(), x: vec![10.0], series: vec![series("V(OUT)", "V", vec![0.0], Some(vec![1.0]))], ..Default::default() };
        let v = engine_shape("ac", &ac, json!([]), Value::Null);
        assert_eq!(v["f"], json!([10.0]));
        assert!((v["series"][0]["mag_db"][0].as_f64().unwrap()).abs() < 1e-9);
        assert!((v["series"][0]["phase_deg"][0].as_f64().unwrap() - 90.0).abs() < 1e-9);

        let op = NgWaves { analysis: "op".into(), series: vec![series("V(OUT)", "V", vec![3.3], None), series("I(V1)", "A", vec![-0.01], None)], ..Default::default() };
        let v = engine_shape("op", &op, json!([]), Value::Null);
        assert_eq!(v["net_names"], json!(["0", "OUT"]));
        assert_eq!(v["node_v"], json!([0.0, 3.3]));
        assert_eq!(v["currents"]["I(V1)"], json!(-0.01));
    }

    #[test]
    fn vendor_model_circuit_runs_in_ngspice() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("bs-acc-tauri-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("v.lib"), "* vendor\n.subckt BUF in out vcc vee\nE1 out 0 in 0 1\nR1 vcc vee 10k\n.ends\n").unwrap();
        let json = r#"{"bsc":1,"name":"acc","parts":[
          {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},
          {"id":"U1","type":"subckt","pins":[[0,0],[8,0],[0,4],[0,4]],"p":{"model":"BUF","lib":"v.lib","pinmap":[0,1,2,3]}},
          {"id":"R2","type":"res","pins":[[8,0],[0,4]],"p":{"r":1000}},
          {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"OUT","at":[8,0]}]}"#;
        assert!(needed(json));
        assert!(!needed(r#"{"bsc":1,"name":"x","parts":[{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1}}],"wires":[],"labels":[]}"#));
        // a missing model file names the part and the path
        let e = simulate(&json.replace("v.lib", "nope.lib"), "op", &json!({}), &dir).unwrap_err();
        assert!(e[0]["message"].as_str().unwrap().contains("nope.lib"), "{e}");
        if bs_ngspice::find_library().is_none() {
            return;
        }
        let v = simulate(json, "op", &json!({}), &dir).unwrap_or_else(|e| panic!("{e}"));
        let i = v["net_names"].as_array().unwrap().iter().position(|n| n == "OUT").expect("OUT net");
        assert!((v["node_v"][i].as_f64().unwrap() - 1.0).abs() < 1e-6, "{v}");
        let t = simulate(json, "tran", &json!({"stop": "1m", "maxStep": "10u"}), &dir).unwrap_or_else(|e| panic!("{e}"));
        assert!(t["t"].as_array().unwrap().len() > 10 && t["series"].as_array().unwrap().iter().any(|s| s["name"] == "V(OUT)"), "{t}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The app's Simulate of a vendor-model transient has the memory budget (commands::app_budget): a run heading over
    /// the limit stops with E_MEMORY and the app's ways out (shorter stop, larger max step, Keep less), as the CLI and
    /// MCP do. The limit here is the `maxMemory` the CLI takes (the app gives none: 80 % of the free memory).
    #[test]
    fn a_vendor_transient_heading_over_the_memory_limit_stops_with_e_memory() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if bs_ngspice::find_library().is_none() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("bs-acc-mem-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("v.lib"), "* vendor
.subckt BUF in out vcc vee
E1 out 0 in 0 1
R1 vcc vee 10k
.ends
").unwrap();
        let json = r#"{"bsc":1,"name":"acc","parts":[
          {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
          {"id":"U1","type":"subckt","pins":[[0,0],[8,0],[0,4],[0,4]],"p":{"model":"BUF","lib":"v.lib","pinmap":[0,1,2,3]}},
          {"id":"R2","type":"res","pins":[[8,0],[0,4]],"p":{"r":1000}},
          {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"OUT","at":[8,0]}]}"#;
        let file = dir.join("acc.bsc");
        let path = file.to_string_lossy().to_string();
        let e = crate::commands::simulate_blocking(json, "tran", &json!({"stop": 1, "maxStep": 1e-6, "keepAll": true, "maxMemory": 1e6}), Some(&path)).expect_err("over the limit");
        let d = &e[0];
        assert_eq!(d["code"], "E_MEMORY", "{e}");
        let m = d["message"].as_str().unwrap();
        assert!(m.starts_with("ngspice stopped this transient at ") && m.contains("The limit is 1 MB (--max-memory)"), "{m}");
        let fix = d["fix"].as_str().unwrap();
        assert!(fix.contains("Shorten the stop time") && fix.contains("raise the maximum step") && fix.contains("Keep less") && !fix.contains("--"), "{fix}");
        // within the limit it runs, every step kept; the operating point has no budget
        let t = crate::commands::simulate_blocking(json, "tran", &json!({"stop": "1m", "maxStep": "10u", "keepAll": true, "maxMemory": 1e9}), Some(&path)).unwrap_or_else(|e| panic!("{e}"));
        assert!(t["t"].as_array().unwrap().len() >= 100, "{}", t["t"].as_array().unwrap().len());
        crate::commands::simulate_blocking(json, "op", &json!({"maxMemory": 1.0}), Some(&path)).unwrap_or_else(|e| panic!("{e}"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
