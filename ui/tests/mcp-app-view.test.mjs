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
