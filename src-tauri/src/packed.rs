//! Compact IPC for large results. A long transient is millions of numbers: as JSON (~19 bytes per number) the
//! 230k-point buck converter run is 60 MB that Rust serialises, the webview IPC carries as text and the page parses.
//! `simulate_packed` returns the same result as `simulate` as one binary buffer (an ArrayBuffer in the page):
//!
//!   "BSP1" | u32 LE header length | header JSON (UTF-8) | zero padding to 8 bytes | f64 LE numbers
//!
//! The header is the result with every long all-number array replaced by `{"$f64": [first, count]}` (indexes into
//! the f64 block). ui/src/agent/packed.ts turns it back into the identical object.
use serde_json::{json, Value};

/// Arrays shorter than this stay in the JSON header (not worth the indirection).
const MIN_PACK: usize = 64;

pub fn pack(v: &Value) -> Vec<u8> {
    fn walk(v: &Value, nums: &mut Vec<f64>) -> Value {
        match v {
            Value::Array(a) if a.len() >= MIN_PACK && a.iter().all(|x| x.is_number()) => {
                let first = nums.len();
                nums.extend(a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)));
                json!({ "$f64": [first, a.len()] })
            }
            Value::Array(a) => Value::Array(a.iter().map(|x| walk(x, nums)).collect()),
            Value::Object(m) => Value::Object(m.iter().map(|(k, x)| (k.clone(), walk(x, nums))).collect()),
            other => other.clone(),
        }
    }
    let mut nums = Vec::new();
    let header = serde_json::to_vec(&walk(v, &mut nums)).unwrap_or_else(|_| b"null".to_vec());
    let mut out = Vec::with_capacity(8 + header.len() + 8 + nums.len() * 8);
    out.extend_from_slice(b"BSP1");
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(&header);
    while out.len() % 8 != 0 {
        out.push(0);
    }
    for x in nums {
        out.extend_from_slice(&x.to_le_bytes());
    }
    out
}

/// The inverse of `pack` (tests; the page decodes in packed.ts).
#[cfg(test)]
pub fn unpack(b: &[u8]) -> Option<Value> {
    if b.get(..4)? != b"BSP1" {
        return None;
    }
    let hl = u32::from_le_bytes(b.get(4..8)?.try_into().ok()?) as usize;
    let header: Value = serde_json::from_slice(b.get(8..8 + hl)?).ok()?;
    let data = (8 + hl).div_ceil(8) * 8;
    fn walk(v: Value, b: &[u8], data: usize) -> Value {
        match v {
            Value::Object(m) if m.len() == 1 && m.contains_key("$f64") => {
                let r = &m["$f64"];
                let (first, n) = (r[0].as_u64().unwrap_or(0) as usize, r[1].as_u64().unwrap_or(0) as usize);
                Value::Array((0..n).map(|i| {
                    let o = data + (first + i) * 8;
                    json!(f64::from_le_bytes(b[o..o + 8].try_into().unwrap()))
                }).collect())
            }
            Value::Object(m) => Value::Object(m.into_iter().map(|(k, x)| (k, walk(x, b, data))).collect()),
            Value::Array(a) => Value::Array(a.into_iter().map(|x| walk(x, b, data)).collect()),
            other => other,
        }
    }
    Some(walk(header, b, data))
}

/// `simulate` (commands.rs, same arguments, same rejection Diag[]) with the result packed for the IPC.
#[tauri::command]
pub async fn simulate_packed(
    json: Option<String>,
    doc: Option<Value>,
    analysis: String,
    params: Option<Value>,
    path: Option<String>,
) -> Result<tauri::ipc::Response, Value> {
    let v = crate::commands::simulate(json, doc, analysis, params, path).await?;
    let bytes = tauri::async_runtime::spawn_blocking(move || pack(&v))
        .await
        .map_err(|e| json!([{ "severity": "Error", "code": "E_INTERNAL", "message": format!("Packing the result failed ({e}){}.", crate::desktop::last_panic_note()), "fix": "Report it with the circuit attached.", "parts": [], "at": [], "time": null }]))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pack_round_trips_and_keeps_short_arrays_inline() {
        let t: Vec<f64> = (0..1000).map(|i| i as f64 * 1e-6).collect();
        let v = json!({"analysis": "tran", "t": t, "series": [{"name": "V(OUT)", "unit": "V", "values": t.iter().map(|x| x * 3.3).collect::<Vec<_>>()}],
            "diags": [], "net_names": ["0", "OUT"], "pins": [[1, 2], [3, 4]], "x": [1.5, null, 2.0], "neg": -0.0, "tiny": 5e-324});
        let b = pack(&v);
        assert_eq!(unpack(&b).unwrap(), v);
        let header_len = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        assert!(header_len < 400, "long arrays left the header: {header_len}");
        assert!(b.len() < serde_json::to_vec(&v).unwrap().len());
    }
}
