// Beta FX2 (hunt HM1-7): when gmin stepping's last solve without the stepping conductance fails, the JS fallback keeps the
// solution with the circuit's gmin from every net to ground and says so (W_GMIN_SHUNT), as the WASM engine does
// (engine.rs dc_solve_with, node_shunt). Before, it gave up with W_OP and started every node at 0 V.
//   node --test ui/tests/js-fallback-fx2.test.mjs      (BSPICE_LIVE_PKG = a WASM package, else ui/src/engine/wasm/pkg)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JsEngine, wasm, noWasm, root } from './j6/harness.mjs';

const DT = 1e-6;
const read = rel => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

test('a DC point that needs gmin from every net: the JS engine keeps the gmin solution with W_GMIN_SHUNT, as WASM', { skip: noWasm }, () => {
  // an OTA, an op-amp and an LM386 whose gain pins and an OTA output touch nothing: the WASM engine's gmin stepping
  // reaches 1 pS and its last solve without it does not converge
  const d = read('verification/circuits/gen/gen_ota_audio.bsc');
  const w = new wasm.Engine(JSON.stringify(d));
  const nn = w.netNames(), f0 = w.frame();
  const wv = new Map(nn.map((n, i) => [n, f0.nodeV[i]]));
  w.setDt(DT);
  const rep = w.advance(DT * 20, 1e9);
  const wd = [...(w.diags() ?? []), ...(rep.diags ?? [])].filter(x => x.code === 'W_GMIN_SHUNT');
  w.free();
  // (the advance report carries it, and diags() afterwards as well)
  assert.ok(wd.length >= 1, 'WASM keeps the gmin solution');
  const e = new JsEngine();
  const jd = e.load(structuredClone(d));
  assert.ok(!jd.some(x => x.code === 'W_OP'), `the JS engine found its operating point: ${jd.map(x => x.code).join(' ')}`);
  const g = jd.filter(x => x.code === 'W_GMIN_SHUNT');
  assert.equal(g.length, 1, `one W_GMIN_SHUNT: ${jd.map(x => x.code).join(' ')}`);
  assert.equal(g[0].message, wd[0].message);
  assert.equal(g[0].fix, wd[0].fix);
  assert.equal(g[0].severity, 'warning');
  // the starting point: every labelled net at WASM's value (the nets run from -12 V to 12 V; before, 0 V everywhere)
  const f = e.frame();
  let worst = 0, n = 0;
  for (const l of d.labels) {
    const v = f.nodeV[f.netOfPoint.get(l.at.join(','))], ref = wv.get(l.name);
    if (ref === undefined || v === undefined) continue;
    n++;
    worst = Math.max(worst, Math.abs(v - ref));
    assert.ok(Math.abs(v - ref) <= 1e-6 + 1e-6 * Math.abs(ref), `${l.name}: JS ${v} V, WASM ${ref} V`);
  }
  assert.ok(n >= 8, `${n} labelled nets compared`);
  assert.ok(Math.abs(wv.get('VP') - 12) < 1e-9 && Math.abs(wv.get('SE') - 2.5) < 1e-3, 'the reference itself');
  // and it runs on from there
  e.setDt(DT);
  const a = e.advance(DT * 20, 60000);
  assert.ok(!a.halted, JSON.stringify(a.diags));
});
