//! File > Export bill of materials: the one BOM of `bs_cli::bom` (the rules live there, in Rust, once) for the open circuit.
//!
//! `bom_build({ json, path? }) -> { bom, csv }`: `bom` is the JSON `bspice bom --format json` prints and `csv` the text
//! `bspice bom --format csv` writes, so the dialog's table and the saved file are the CLI's own. `json` is the circuit
//! as the editor holds it (sheets inside it are flattened as `bspice bom` flattens them); `path` is the circuit's file,
//! the folder sheet files are read from. Rejects with a Diag list.
use serde_json::Value;
use std::path::{Path, PathBuf};

/// The BOM of a circuit's JSON text: `{ bom, csv }`, or the Diag list as JSON.
pub fn bom_of(json: &str, path: Option<&str>) -> Result<Value, Value> {
    let base: PathBuf = path.map(Path::new).and_then(Path::parent).filter(|p| p.is_absolute()).map(Path::to_path_buf).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
    let shown = path.unwrap_or("").replace('\\', "/");
    let lib = bs_cli::bom::Library::find_default();
    match bs_cli::bom::build(json, &base, &shown, lib.as_ref()) {
        Ok(b) => Ok(serde_json::json!({ "bom": b.to_json(), "csv": b.to_csv() })),
        Err(d) => Err(serde_json::to_value(d).unwrap_or(Value::Null)),
    }
}

#[tauri::command]
pub async fn bom_build(json: String, path: Option<String>) -> Result<Value, Value> {
    match tauri::async_runtime::spawn_blocking(move || bom_of(&json, path.as_deref())).await {
        Ok(r) => r,
        Err(e) => Err(Value::String(format!("The bill of materials thread crashed: {e}. Save the circuit and report it with the file attached."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FLAT: &str = r#"{"bsc":1,"name":"t","parts":[
      {"id":"R1","type":"res","pins":[[0,0],[2,0]],"p":{"r":"1k"}},
      {"id":"R2","type":"res","pins":[[0,2],[2,2]],"p":{"r":1000}},
      {"id":"V1","type":"vdc","pins":[[0,4],[2,4]],"p":{"v":5}},
      {"id":"G1","type":"gnd","pins":[[0,6]],"p":{}}],"wires":[],"labels":[]}"#;

    #[test]
    fn groups_like_the_cli_and_returns_both_shapes() {
        let v = bom_of(FLAT, None).unwrap();
        assert_eq!(v["bom"]["counts"]["rows"], 1);
        assert_eq!(v["bom"]["counts"]["excluded"], 2);
        assert_eq!(v["bom"]["rows"][0]["quantity"], 2);
        let csv = v["csv"].as_str().unwrap();
        assert!(csv.starts_with(bs_cli::bom::CSV_HEADER), "{csv}");
        assert!(csv.contains("\"R1, R2\",2,res,"), "{csv}");
    }

    #[test]
    fn csv_equals_the_cli_csv() {
        let b = bs_cli::bom::build(FLAT, Path::new("."), "", None).unwrap();
        let v = bom_of(FLAT, None).unwrap();
        // the library may add part numbers; with none matching a plain resistor the text is the same
        assert_eq!(v["csv"].as_str().unwrap(), b.to_csv());
    }

    #[test]
    fn sheets_are_flattened() {
        let doc = r#"{"bsc":1,"name":"top","parts":[],"wires":[],"labels":[],"sheets":[
          {"id":"S1","name":"a","at":[0,0],"size":[4,4],"pins":[],"doc":{"bsc":1,"name":"a","parts":[{"id":"R3","type":"res","pins":[[0,0],[2,0]],"p":{"r":"1k"}}],"wires":[],"labels":[]}},
          {"id":"S2","name":"b","at":[8,0],"size":[4,4],"pins":[],"doc":{"bsc":1,"name":"b","parts":[{"id":"R3","type":"res","pins":[[0,0],[2,0]],"p":{"r":"1k"}}],"wires":[],"labels":[]}}]}"#;
        let v = bom_of(doc, None).unwrap();
        assert_eq!(v["bom"]["rows"][0]["quantity"], 2, "{v}");
        let d: Vec<&str> = v["bom"]["rows"][0]["designators"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert_eq!(d, ["S1/R3", "S2/R3"]);
    }

    #[test]
    fn bad_text_rejects_with_diags() {
        let e = bom_of("not json", None).unwrap_err();
        assert!(e.is_array() && !e.as_array().unwrap().is_empty(), "{e}");
    }
}
