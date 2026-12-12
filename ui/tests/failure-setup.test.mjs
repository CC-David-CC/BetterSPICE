// The Failure estimate tab reads and writes the circuit's sim.failure block, the one the report and bspice app fmea
// read (missionHours, analysis, maxDepth, temperature, rateSpread, structure), and Reset tab gives the defaults.
// Run: node --test ui/tests/failure-setup.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { runBrowserChecks, childMain } from './browser-stub.mjs';
register('./ts-hooks.mjs', import.meta.url);
const F = await import('../src/panels/analysis/failure.ts');

test('sim.failure to the tab: hours as years, depth as cascades, the rest by name', () => {
  assert.deepEqual(F.failFromSaved({ missionHours: 43800, analysis: 'op', maxDepth: 3, temperature: 55, rateSpread: 2 }),
    { base: 'op', years: '5', temp: '55', cascades: 'on', spread: '2' });
  assert.deepEqual(F.failFromSaved({ analysis: 'transient', maxDepth: 0 }), { base: 'tran', cascades: 'off' });
});

test('the tab to sim.failure: the structure and a saved depth are kept, empty fields are removed', () => {
  const prev = { missionHours: 1, maxDepth: 2, structure: { groups: [{ parts: ['RS1', 'RS2'] }] } };
  const out = F.failToSaved({ base: 'op', years: '20', temp: '', cascades: 'on', spread: '2' }, prev, Number);
  assert.deepEqual(out, { missionHours: 175200, maxDepth: 2, structure: prev.structure, analysis: 'op', rateSpread: 2 });
  assert.equal(F.failToSaved({ base: 'tran', years: '10', cascades: 'off', spread: '' }, {}, Number).maxDepth, 0);
});

const circuit = sim => ({ bsc: 1, name: 'shunt', ...(sim ? { sim } : {}), parts: [
  { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } },
  { id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 100 } },
  { id: 'G', type: 'gnd', pins: [[0, 4]] }], wires: [[0, 4, 4, 4]], labels: [], probes: [] });

/** The child side: the real circuit and analysis state modules in a browser stub. */
async function setupChecks(M) {
  const { C, A } = M;
  const pick = () => { const f = A.analysisParams.value.fail; return [f.base, f.years, f.temp, f.cascades, f.spread]; };
  C.openDoc(circuit({ failure: { missionHours: 43800, analysis: 'op', maxDepth: 3, temperature: 55, rateSpread: 2, structure: { groups: [{ parts: ['R1'] }] } } }), null);
  const opened = pick();
  A.setParam('fail', 'years', '20');
  const sim = C.root.value.sim;
  const saved = { failure: sim.failure, fmea: sim.fmea ?? null };
  A.setParam('fail', 'years', '99');
  A.resetSetup('fail');
  const reset = A.analysisParams.value.fail.years;
  A.setParam('fail', 'years', '99');
  C.openDoc(circuit(null), null);
  return { opened, saved, reset, next: pick() };
}
if (process.env.BSPICE_CHECK_CHILD) await childMain(setupChecks);

test('the app: a saved sim.failure is shown, an edit writes sim.failure, Reset tab and a new circuit give the defaults', async () => {
  const d = await runBrowserChecks(import.meta.url, [['C', 'state/circuit.ts'], ['A', 'panels/analysis/state.ts']]);
  assert.deepEqual(d.opened, ['op', '5', '55', 'on', '2']);
  assert.equal(d.saved.failure.missionHours, 175200);
  assert.deepEqual(d.saved.failure.structure, { groups: [{ parts: ['R1'] }] });
  assert.equal(d.saved.fmea, null);
  assert.equal(d.reset, '10');
  assert.deepEqual(d.next, ['op', '10', '', 'on', '1.2']);
});
