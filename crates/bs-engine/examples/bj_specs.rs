//! Dev helper: prints the parameter ranges of every device type (params::specs) as JSON lines.
fn main() {
    let mut kinds: Vec<String> = bs_engine::devices::capabilities().into_iter().map(|(k, _)| k.to_string()).collect();
    kinds.sort();
    kinds.dedup();
    for k in kinds {
        for s in bs_engine::params::specs(&k) {
            println!("{{\"type\":\"{}\",\"key\":\"{}\",\"min\":{},\"max\":{},\"open\":{}}}", k, s.key, if s.min.is_finite() { s.min.to_string() } else { "null".into() }, if s.max.is_finite() { s.max.to_string() } else { "null".into() }, s.open_min);
        }
    }
}
