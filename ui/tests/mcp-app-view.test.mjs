// The MCP App page's data (ui/src/viewer/mcp/view.ts): where the view sits in a tool result and how a plot becomes
// panes. Run: node --test ui/tests/mcp-app-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payloadOf, panesOf, META_KEY } from '../src/viewer/mcp/view.ts';

const view = { v: 1, tool: 'simulate', circuit: { name: 'rc', parts: [] }, plot: null, values: null };

test('the view is read from _meta, else from structuredContent', () => {
  assert.equal(payloadOf({ _meta: { [META_KEY]: view } }), view);
  assert.equal(payloadOf({ structuredContent: view }), view);
  assert.equal(payloadOf({ content: [{ type: 'text', text: '{}' }] }), null);
  assert.equal(payloadOf({ _meta: { [META_KEY]: { v: 1 } } }), null);
  assert.equal(payloadOf(null), null);
});

test('a plot gets one pane per unit and null is a gap', () => {
  const { x, panes } = panesOf({ analysis: 'tran', xUnit: 's', x: [0, 1, 2], series: [
    { name: 'V(a)', unit: 'V', y: [0, 1, null] }, { name: 'I(R1)', unit: 'A', y: [0, 2, 3] }, { name: 'V(b)', unit: 'V', y: [1, 1, 1] },
  ] });
  assert.deepEqual([...x], [0, 1, 2]);
  assert.deepEqual(panes.map(p => p.yLabel), ['V', 'A']);
  assert.deepEqual(panes[0].series.map(s => s.name), ['V(a)', 'V(b)']);
  assert.ok(Number.isNaN(panes[0].series[0].values[2]));
});

// ---- the card (the design mockup): ticks, the main trace, chips
import { si, hz, linTicks, logTicks, shown, chips, corner, plotTitle, partCounts } from '../src/viewer/mcp/cards.ts';

test('axis labels share one prefix, log ticks per decade', () => {
  assert.deepEqual(linTicks(0, 0.005, 's', 5).map(t => t.label), ['0 ms', '1 ms', '2 ms', '3 ms', '4 ms', '5 ms']);
  assert.deepEqual(logTicks(10, 1e5, 'Hz').map(t => t.label), ['10 Hz', '100 Hz', '1 kHz', '10 kHz', '100 kHz']);
  assert.equal(hz(1162.4), '1162 Hz');
  assert.equal(hz(15915), '15.9 kHz');
  assert.equal(si(0.5891, 'V'), '0.589 V');
  assert.equal(si(0.0471, 'V'), '47.1 mV');
  assert.deepEqual(linTicks(-0.75, 0.75, 'V').map(t => t.label), ['-0.5 V', '0 V', '0.5 V']);
});

/** A first-order low-pass at 1 kHz, 20 points a decade. */
function lowPass() {
  const x = [], db = [];
  for (let i = 0; i <= 80; i++) { const f = 10 * Math.pow(10, i / 20); x.push(f); db.push(-10 * Math.log10(1 + (f / 1000) ** 2)); }
  return { analysis: 'ac', xUnit: 'Hz', xLog: true, x, probed: 2, series: [
    { name: 'V(IN) dB', unit: 'dB', y: x.map(() => 0) }, { name: 'V(IN) phase', unit: '°', y: x.map(() => 0) },
    { name: 'V(OUT) dB', unit: 'dB', y: db }, { name: 'V(OUT) phase', unit: '°', y: x.map(() => -45) },
  ] };
}

test('an AC card plots the last probed gain and finds its corner', () => {
  const p = lowPass();
  assert.deepEqual(shown(p).map(s => s.name), ['V(OUT) dB']);
  const c = corner(shown(p)[0], p.x);
  assert.ok(Math.abs(c.f - 1000) < 5, String(c.f));
  const ch = chips(p);
  assert.equal(ch[0].k, '−3 dB'); assert.equal(ch[0].ok, true);
  assert.ok(ch.some(m => m.k === 'at 10 kHz' && /^-20\.0 dB$/.test(m.v)), JSON.stringify(ch));
  assert.ok(!ch.some(m => m.k === 'Passband ripple'), 'a flat passband has no ripple');
  assert.equal(plotTitle(p), 'AC sweep 10 Hz to 100 kHz · V(OUT)');
});

test('a transient card draws input and output, and the overshoot of a ringing step', () => {
  const x = [], vin = [], vout = [];
  for (let i = 0; i <= 500; i++) { const t = i * 1e-5; x.push(t); const on = t < 0.0025; vin.push(on ? 0.5 : -0.5); vout.push((on ? 0.5 : -0.5) * (1 - Math.exp(-t * 3000) * Math.cos(t * 8000)) ); }
  const p = { analysis: 'tran', xUnit: 's', x, probed: 3, series: [{ name: 'V(IN)', unit: 'V', y: vin }, { name: 'V(SK)', unit: 'V', y: vin }, { name: 'V(OUT)', unit: 'V', y: vout }] };
  assert.deepEqual(shown(p).map(s => s.name), ['V(IN)', 'V(OUT)']);
  const ch = chips(p);
  assert.equal(ch[0].k, 'V(OUT) max');
  assert.equal(ch[1].k, 'Overshoot');
  assert.equal(plotTitle(p), 'Transient 0 to 5 ms · V(OUT)');
  assert.equal(plotTitle(p, [{ type: 'res' }, { type: 'vsquare' }]), 'Transient 0 to 5 ms · square-wave input');
  // an RC charge does not overshoot
  const rc = { analysis: 'tran', xUnit: 's', x, series: [{ name: 'V(OUT)', unit: 'V', y: x.map(t => 1 - Math.exp(-t / 1e-3)) }] };
  assert.notEqual(chips(rc)[1].k, 'Overshoot');
});

test('the parts in a few words', () => {
  assert.equal(partCounts([{ type: 'vsquare' }, { type: 'res' }, { type: 'res' }, { type: 'cap' }, { type: 'opamp' }, { type: 'gnd' }]), '2 R, 1 C, 1 op-amp');
});

test('a gain axis has a line every 20 dB down 80 dB from the top, and the input in a few words', async () => {
  const { dbAxis, sourceWords } = await import('../src/viewer/mcp/cards.ts');
  assert.deepEqual(dbAxis(-125, 0.4).ticks.map(t => t.label), ['0 dB', '-20 dB', '-40 dB', '-60 dB', '-80 dB'], 'a peak just over 0 dB stays in the room over the top');
  assert.deepEqual(dbAxis(-125, -0.01).ticks.map(t => t.label), ['0 dB', '-20 dB', '-40 dB', '-60 dB', '-80 dB']);
  assert.equal(sourceWords([{ type: 'res' }, { type: 'vsquare', p: { vlo: -0.5, vhi: 0.5, freq: 200 } }]), '200 Hz square in');
  assert.equal(sourceWords([{ type: 'vdc', p: { v: 12 } }]), '12 V in');
});

// ---- the background run card (the design mockup)
import { figure, limitsText, tolChips, sensRows, sensTitle, footText, runsDone, progressLine } from '../src/viewer/mcp/cards.ts';

const tol = {
  mode: 'mc', name: 'f3db', kind: 'bw3db', unit: 'Hz', runs: 200, failed: 0, seed: 1, dist: 'gauss',
  yieldPct: 100, pass: 200, count: 200, limitMin: 1050, limitMax: 1280,
  nominal: 1162.1, mean: 1161.6, sigma: 23.8, min: 1091.6, max: 1226.5, minRun: 11, maxRun: 10,
  sens: [
    { id: 'C2', key: 'c', share: 70.1, nominal: 4.36e-9, tolPct: 10 },
    { id: 'R2', key: 'r', share: 3.0, nominal: 10000, tolPct: 1 },
    { id: 'R3', key: 'r', share: 0.04, nominal: 10000, tolPct: 1.0000000000000002 },
  ],
};
const task = { id: 't1', state: 'done', title: 'Monte Carlo · 200 runs · f3db of V(OUT)', runs: 200, fraction: 1, message: null, async: true, tol };

test('the Done card says the mockup\'s figures', () => {
  assert.deepEqual(tolChips(tol).map(c => [c.k, c.v, c.note ?? '']), [
    ['Yield', '100 %', '200 of 200 in 1050 to 1280 Hz'], ['Nominal', '1162.1 Hz', ''], ['Mean', '1161.6 Hz', ''], ['σ', '23.8 Hz', ''],
    ['Lowest', '1091.6 Hz', 'run 12'], ['Highest', '1226.5 Hz', 'run 11'],
  ]);
  assert.equal(tolChips(tol)[0].ok, true);
  assert.equal(tolChips({ ...tol, yieldPct: 97.5, pass: 195 })[0].ok, false);
  assert.equal(tolChips({ ...tol, yieldPct: null, pass: null }).some(c => c.k === 'Yield'), false, 'no limits, no yield');
  assert.equal(tolChips({ ...tol, mode: 'worst' }).some(c => c.k === 'Mean' || c.k === 'σ'), false);
});

test('limits and figures', () => {
  assert.equal(limitsText(tol), '1050 to 1280 Hz');
  assert.equal(limitsText({ ...tol, limitMin: null }), 'at most 1280 Hz');
  assert.equal(limitsText({ ...tol, limitMax: null }), 'at least 1050 Hz');
  assert.equal(figure(23.8, 'Hz', 1162.1), '23.8 Hz');
  assert.equal(figure(4.9987, 'V', 5), '4.999 V');
  assert.equal(figure(null, 'V', 5), '–');
});

test('what moves the corner: the parts with their value, tolerance and share', () => {
  assert.deepEqual(sensRows(tol).map(r => [r.id, r.value, r.share]), [['C2', '4.36 nF ±10 %', '70.1 %'], ['R2', '10 kΩ ±1 %', '3.0 %'], ['R3', '10 kΩ ±1 %', '0.0 %']]);
  assert.equal(sensRows(tol)[0].width, 70.1);
  assert.deepEqual(sensTitle(tol), { head: 'What moves the corner', aside: 'share of the spread' });
  assert.equal(sensTitle({ ...tol, kind: 'final', name: 'Vout' }).head, 'What moves Vout');
});

test('the footer of a collected run and of a plain one', () => {
  assert.equal(footText(task), 'Seed 1 · Gaussian spread · failed runs 0 · the same result as the plain call, only collected later');
  assert.equal(footText({ ...task, async: false }), 'Seed 1 · Gaussian spread · failed runs 0');
  assert.equal(footText({ ...task, tol: { ...tol, mode: 'worst' } }), 'Worst case · failed runs 0 · the same result as the plain call, only collected later');
});

test('progress is a count of runs, a percent, or nothing', () => {
  const w = { id: 't1', state: 'working', title: '', runs: 200, fraction: 0.42, message: null };
  assert.equal(runsDone(w), 84);
  assert.equal(progressLine(w), 'Run 84 of 200 · progress is shown only when the run can count it honestly');
  assert.equal(progressLine({ ...w, runs: null }), '42 %');
  assert.equal(progressLine({ ...w, fraction: null }), 'Starting');
  assert.equal(runsDone({ ...w, fraction: 1.4 }), 200);
});

test('a card view with a task is read from _meta', () => {
  const p = { v: 1, tool: 'tolerance', circuit: null, plot: null, values: null, task };
  assert.equal(payloadOf({ _meta: { [META_KEY]: p } }), p);
});

test('run numbers are counted from 1: the engine index plus one', () => {
  const c = tolChips({ ...tol, minRun: 0, maxRun: 199 });
  assert.equal(c.find(x => x.k === 'Lowest').note, 'run 1');
  assert.equal(c.find(x => x.k === 'Highest').note, 'run 200');
  assert.equal(tolChips({ ...tol, minRun: null }).find(x => x.k === 'Lowest').note, undefined);
});
