//! bs-wasm: wasm-bindgen wrapper around bs-engine for the live view.
//!
//! JS API (built by `scripts/build-wasm.ps1` into `ui/src/engine/wasm/pkg`):
//!
//! ```ts
//! import init, { Engine, op, tran, ac, dcSweep, validate, version } from './pkg/bs_wasm.js';
//! await init();
//! const eng = new Engine(bscJson);          // throws EngineError { message, diags: Diag[] }
//! const rep = eng.advance(1e-3, 2000);      // sim seconds, max steps -> Report
//! const f = eng.frame();                    // { t, dt, iters, nodeV: Float64Array, pinI: Float64Array[] per part,
//!                                           //   pinIFlat + pinOffsets, power, state: Float64Array, netOfPoint }
//! // pin current of part k, pin j: f.pinI[k][j] == f.pinIFlat[f.pinOffsets[k] + j]  (part order = eng.partIds())
//! eng.setParam('R1', 'r', 2200);            // throws EngineError
//! eng.edit(newBscJson);                     // topology edit, keeps state where nets survive
//! eng.diags();                              // Diag[]: load warnings + diags of the last advance
//! eng.netOfPoint();                         // { "x,y": netId }   (changes only on edit)
//! eng.netNames(); eng.partIds();
//! op(json); tran(json, stop, maxStep); ac(json, source, fStart, fStop, ptsPerDec);
//! dcSweep(json, source, start, stop, step); validate(json)  // plain JS objects; analyses throw EngineError
//! ```
//!
//! Errors are thrown as a JS `Error` whose `name` is `"EngineError"`, `message` is the first error's
//! message plus its fix, and `diags` is the full Diag array (same JSON as `bs_engine::Diag`).

#![allow(unused_imports, dead_code)]
use js_sys::{Array, Float64Array, Object, Reflect, Uint32Array, JSON};
use wasm_bindgen::prelude::*;

fn parse_js(json: &str) -> JsValue {
    JSON::parse(json).unwrap_or(JsValue::NULL)
}

fn to_js<T: serde::Serialize>(v: &T) -> JsValue {
    match serde_json::to_string(v) {
        Ok(s) => parse_js(&s),
        Err(_) => JsValue::NULL,
    }
}

fn set(o: &Object, k: &str, v: &JsValue) {
    let _ = Reflect::set(o, &JsValue::from_str(k), v);
}

/// Build the thrown error from a list of diags (any serializable Diag shape).
fn engine_error(diags_json: &str, first_message: &str) -> JsValue {
    let e = js_sys::Error::new(first_message);
    e.set_name("EngineError");
    let _ = Reflect::set(&e, &JsValue::from_str("diags"), &parse_js(diags_json));
    e.into()
}

#[cfg(feature = "engine")]
mod imp {
    use super::*;
    use bs_engine as e;

    pub fn throw(d: &[e::Diag]) -> JsValue {
        let first = d
            .iter()
            .find(|x| x.severity == e::Severity::Error)
            .or(d.first())
            .map(|x| format!("{} {}", x.message, x.fix))
            .unwrap_or_else(|| "The engine reported an error without details.".into());
        engine_error(&serde_json::to_string(d).unwrap_or_else(|_| "[]".into()), &first)
    }

    fn load(json: &str) -> Result<e::Circuit, JsValue> {
        e::load(json).map_err(|d| throw(&d))
    }

    #[wasm_bindgen]
    pub struct Engine {
        live: e::Live,
        load_diags: Vec<e::Diag>,
        last_diags: Vec<e::Diag>,
        /// `{ "x,y": netId }` as a JS object, rebuilt only on load / edit and attached to every frame.
        nop: JsValue,
    }

    fn make_live(c: &e::Circuit) -> Result<e::Live, JsValue> {
        #[allow(unused_mut)]
        let mut live = e::Live::new(c).map_err(|d| throw(&d))?;
        // No clock in wasm: the engine's budget is max_wall_ms * steps_per_ms, so 1 step per "ms"
        // turns advance's second argument into an exact step budget.
        #[cfg(feature = "live-steps")]
        live.set_steps_per_ms(1.0);
        Ok(live)
    }

    #[wasm_bindgen]
    impl Engine {
        /// Parse, validate and solve the DC operating point. Throws EngineError with the Diags.
        #[wasm_bindgen(constructor)]
        pub fn new(bsc_json: &str) -> Result<Engine, JsValue> {
            let c = load(bsc_json)?;
            let load_diags = c.diags.clone();
            let live = make_live(&c)?;
            let nop = to_js(&c.net_of_point);
            Ok(Engine { live, load_diags, last_diags: vec![], nop })
        }

        /// Step until `sim_seconds` of simulated time passed or `max_steps` accepted steps were taken.
        /// Returns the engine Report `{ steps, rejected, t, advanced, budget_hit, wall_ms, diags, stopped }`.
        pub fn advance(&mut self, sim_seconds: f64, max_steps: f64) -> JsValue {
            let r = self.live.advance(sim_seconds, max_steps.max(1.0));
            self.last_diags = r.diags.clone();
            to_js(&r)
        }

        /// Latest solution (cheap to call every animation frame):
        /// `{ t, dt, iters, nodeV: Float64Array, pinI: Float64Array[] (per part, views into pinIFlat),
        ///    pinIFlat: Float64Array, pinOffsets: Uint32Array, power, state: Float64Array, netOfPoint }`.
        pub fn frame(&self) -> JsValue {
            let f = self.live.frame();
            let o = Object::new();
            set(&o, "t", &JsValue::from_f64(f.t));
            set(&o, "dt", &JsValue::from_f64(f.dt));
            set(&o, "iters", &JsValue::from_f64(f.iters as f64));
            set(&o, "nodeV", &Float64Array::from(&f.node_v[..]).into());
            let mut flat = Vec::with_capacity(f.pin_i.iter().map(|p| p.len()).sum());
            let mut offs = Vec::with_capacity(f.pin_i.len() + 1);
            for p in &f.pin_i {
                offs.push(flat.len() as u32);
                flat.extend_from_slice(p);
            }
            offs.push(flat.len() as u32);
            let flat_js = Float64Array::from(&flat[..]);
            let per_part = Array::new();
            for k in 0..f.pin_i.len() {
                per_part.push(&flat_js.subarray(offs[k], offs[k + 1]));
            }
            set(&o, "pinI", &per_part.into());
            set(&o, "pinIFlat", &flat_js.into());
            set(&o, "pinOffsets", &Uint32Array::from(&offs[..]).into());
            set(&o, "power", &Float64Array::from(&f.power[..]).into());
            set(&o, "state", &Float64Array::from(&f.state[..]).into());
            set(&o, "netOfPoint", &self.nop);
            o.into()
        }

        /// `{ "x,y": netId }` for every connected grid point. Changes only after `edit`.
        #[wasm_bindgen(js_name = netOfPoint)]
        pub fn net_of_point(&self) -> JsValue {
            self.nop.clone()
        }

        #[wasm_bindgen(js_name = netNames)]
        pub fn net_names(&self) -> JsValue {
            to_js(&self.live.circuit().nets.iter().map(|n| n.name.clone()).collect::<Vec<_>>())
        }

        /// Part ids in engine order (the order of `frame().pinOffsets`, `power`, `state`).
        #[wasm_bindgen(js_name = partIds)]
        pub fn part_ids(&self) -> Array {
            self.live.circuit().parts.iter().map(|p| JsValue::from_str(&p.id)).collect()
        }

        /// Live parameter change (no re-netlist). Throws EngineError naming the part and key.
        #[wasm_bindgen(js_name = setParam)]
        pub fn set_param(&mut self, id: &str, key: &str, value: f64) -> Result<(), JsValue> {
            self.live.set_param(id, key, value).map_err(|d| throw(&[d]))
        }

        /// Topology edit: keeps state where nets survive. Throws EngineError with the Diags.
        pub fn edit(&mut self, bsc_json: &str) -> Result<(), JsValue> {
            let c = load(bsc_json)?;
            self.load_diags = c.diags.clone();
            self.nop = to_js(&c.net_of_point);
            self.live.edit(&c).map_err(|d| throw(&d))
        }

        /// Load warnings plus the diags of the last `advance`.
        pub fn diags(&self) -> JsValue {
            let mut all = self.load_diags.clone();
            all.extend(self.last_diags.iter().cloned());
            to_js(&all)
        }
    }

    pub fn op(json: &str) -> Result<JsValue, JsValue> {
        let c = load(json)?;
        e::analysis::op(&c).map(|r| to_js(&r)).map_err(|d| throw(&d))
    }
    pub fn tran(json: &str, stop: f64, max_step: f64) -> Result<JsValue, JsValue> {
        let c = load(json)?;
        e::analysis::tran(&c, stop, max_step).map(|r| to_js(&r)).map_err(|d| throw(&d))
    }
    pub fn ac(json: &str, source: &str, f_start: f64, f_stop: f64, pts_per_dec: u32) -> Result<JsValue, JsValue> {
        let c = load(json)?;
        e::analysis::ac(&c, source, f_start, f_stop, pts_per_dec).map(|r| to_js(&r)).map_err(|d| throw(&d))
    }
    pub fn dc_sweep(json: &str, source: &str, start: f64, stop: f64, step: f64) -> Result<JsValue, JsValue> {
        let c = load(json)?;
        e::analysis::dc_sweep(&c, source, start, stop, step).map(|r| to_js(&r)).map_err(|d| throw(&d))
    }
    pub fn validate(json: &str) -> JsValue {
        match e::parse(json) {
            Err(d) => to_js(&d),
            Ok(c) => to_js(&e::validate(&c)),
        }
    }
}

#[cfg(not(feature = "engine"))]
mod imp {
    use super::*;
    const MSG: &str = "This WASM build has no simulation engine (bs-wasm feature `engine` is off). Rebuild with scripts/build-wasm.ps1.";
    fn missing() -> JsValue {
        engine_error(
            &format!(r#"[{{"severity":"Error","code":"E_ENGINE_MISSING","message":"{MSG}","fix":"Run scripts/build-wasm.ps1.","parts":[],"at":[]}}]"#),
            MSG,
        )
    }

    #[wasm_bindgen]
    pub struct Engine {}

    #[wasm_bindgen]
    impl Engine {
        #[wasm_bindgen(constructor)]
        pub fn new(_bsc_json: &str) -> Result<Engine, JsValue> {
            Err(missing())
        }
        pub fn advance(&mut self, _s: f64, _w: f64) -> JsValue {
            JsValue::NULL
        }
        pub fn frame(&self) -> JsValue {
            JsValue::NULL
        }
        #[wasm_bindgen(js_name = netOfPoint)]
        pub fn net_of_point(&self) -> JsValue {
            JsValue::NULL
        }
        #[wasm_bindgen(js_name = netNames)]
        pub fn net_names(&self) -> JsValue {
            JsValue::NULL
        }
        #[wasm_bindgen(js_name = partIds)]
        pub fn part_ids(&self) -> Array {
            Array::new()
        }
        #[wasm_bindgen(js_name = setParam)]
        pub fn set_param(&mut self, _id: &str, _key: &str, _value: f64) -> Result<(), JsValue> {
            Err(missing())
        }
        pub fn edit(&mut self, _bsc_json: &str) -> Result<(), JsValue> {
            Err(missing())
        }
        pub fn diags(&self) -> JsValue {
            JsValue::NULL
        }
    }
    pub fn op(_j: &str) -> Result<JsValue, JsValue> {
        Err(missing())
    }
    pub fn tran(_j: &str, _a: f64, _b: f64) -> Result<JsValue, JsValue> {
        Err(missing())
    }
    pub fn ac(_j: &str, _s: &str, _a: f64, _b: f64, _c: u32) -> Result<JsValue, JsValue> {
        Err(missing())
    }
    pub fn dc_sweep(_j: &str, _s: &str, _a: f64, _b: f64, _c: f64) -> Result<JsValue, JsValue> {
        Err(missing())
    }
    pub fn validate(_j: &str) -> JsValue {
        JsValue::NULL
    }
}

pub use imp::Engine;

/// DC operating point (OpResult). Throws EngineError.
#[wasm_bindgen]
pub fn op(bsc_json: &str) -> Result<JsValue, JsValue> {
    imp::op(bsc_json)
}

/// Transient 0..stop (Waves). Throws EngineError.
#[wasm_bindgen]
pub fn tran(bsc_json: &str, stop: f64, max_step: f64) -> Result<JsValue, JsValue> {
    imp::tran(bsc_json, stop, max_step)
}

/// Small-signal AC (AcResult). Throws EngineError.
#[wasm_bindgen]
pub fn ac(bsc_json: &str, source: &str, f_start: f64, f_stop: f64, pts_per_dec: u32) -> Result<JsValue, JsValue> {
    imp::ac(bsc_json, source, f_start, f_stop, pts_per_dec)
}

/// DC sweep of a source (Waves). Throws EngineError.
#[wasm_bindgen(js_name = dcSweep)]
pub fn dc_sweep(bsc_json: &str, source: &str, start: f64, stop: f64, step: f64) -> Result<JsValue, JsValue> {
    imp::dc_sweep(bsc_json, source, start, stop, step)
}

/// Every Diag (errors and warnings) for a circuit. Never throws.
#[wasm_bindgen]
pub fn validate(bsc_json: &str) -> JsValue {
    imp::validate(bsc_json)
}

/// Crate version and whether the real engine is linked.
#[wasm_bindgen]
pub fn version() -> String {
    format!("bs-wasm {} (engine: {})", env!("CARGO_PKG_VERSION"), if cfg!(feature = "engine") { "linked" } else { "missing" })
}

/// Quick model (crates/bs-parts quick.rs): fits device parameters from datasheet basics.
/// `quickModel("diode", '{"vf":1.0,"if":1.0}')` -> `{ type, variant?, p, notes }`; throws an Error named
/// "QuickModelError" with `field`, `code`, `fix` when an input is missing or impossible.
#[wasm_bindgen(js_name = quickModel)]
pub fn quick_model(kind: &str, fields_json: &str) -> Result<JsValue, JsValue> {
    let fields: serde_json::Map<String, serde_json::Value> = serde_json::from_str(fields_json).map_err(|e| {
        let err = js_sys::Error::new(&format!("fields are not a JSON object: {e}"));
        err.set_name("QuickModelError");
        JsValue::from(err)
    })?;
    match bs_parts::quick_model(kind, &fields) {
        Ok(q) => Ok(to_js(&q)),
        Err(d) => {
            let err = js_sys::Error::new(&format!("{} {}", d.message, d.fix));
            err.set_name("QuickModelError");
            let _ = Reflect::set(&err, &JsValue::from_str("field"), &JsValue::from_str(&d.field));
            let _ = Reflect::set(&err, &JsValue::from_str("code"), &JsValue::from_str(d.code));
            let _ = Reflect::set(&err, &JsValue::from_str("fix"), &JsValue::from_str(&d.fix));
            Err(err.into())
        }
    }
}

/// Typical parameters for a basic variant (`basicDefaults("diode", "zener")`), or null when unknown.
#[wasm_bindgen(js_name = basicDefaults)]
pub fn basic_defaults(device: &str, variant: Option<String>) -> JsValue {
    match bs_parts::basic_defaults(device, variant.as_deref()) {
        Some(m) => to_js(&m),
        None => JsValue::NULL,
    }
}
