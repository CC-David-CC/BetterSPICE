//! Dev helper: print the engine capability list (type -> modelled variants) as JSON.
fn main() {
    let m: serde_json::Map<String, serde_json::Value> =
        bs_engine::devices::capabilities().into_iter().map(|(t, v)| (t.to_string(), serde_json::json!(v))).collect();
    println!("{}", serde_json::Value::Object(m));
}
