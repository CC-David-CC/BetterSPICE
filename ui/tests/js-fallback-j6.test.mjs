// The part types J6 ported to the JS fallback engine (beta J6), each from its Rust device code (crates/bs-engine/src/devices):
// every type the JS engine could not run before. Each type gets a small circuit run in both engines (the WASM engine where its
// package is there: BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg; skipped without one), compared at every WASM step, and a
// closed form where the part has one. The six groups the ports were made in keep their tests in files of their own
// (ui/tests/j6/a.mjs to f.mjs), which this file runs; ui/tests/j6/harness.mjs holds the helpers they share.
// Run: node --test ui/tests/js-fallback-j6.test.mjs
import './j6/a.mjs';
import './j6/b.mjs';
import './j6/c.mjs';
import './j6/d.mjs';
import './j6/e.mjs';
import './j6/f.mjs';
import './j6/g.mjs';
