// THD and THD+N measurements read the engine's Fourier core (the WASM `fourier` export), so the window and the CLI agree.
// A square wave's odd harmonics 1/n give THD = sqrt(1/9 + 1/25 + 1/49 + 1/81) at N = 9; a sine plus 1 % third harmonic
// gives 1 % THD and THD+N; dB is 20 log10 of the fraction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { evalMeasure, setFourier } = await import('../src/panels/measure/measure.ts');

const pkg = new URL('../src/engine/wasm/pkg/', import.meta.url);
const have = existsSync(new URL('bs_wasm_bg.wasm', pkg));
const time = (t, y) => ({ kind: 'time', x: t, series: [{ name: 'V(OUT)', unit: 'V', values: y }] });
const lin = (n, span) => Array.from({ length: n }, (_, k) => k * span / (n - 1));

test('THD of a square wave and of a sine with 1 % third harmonic', { skip: !have && 'no WASM package' }, async () => {
  const w = await import(new URL('bs_wasm.js', pkg).href);
  w.initSync({ module: readFileSync(new URL('bs_wasm_bg.wasm', pkg)) });
  setFourier(w.fourier);
  const t = lin(200001, 0.01);
  const sq = time(t, t.map(x => (Math.sin(2 * Math.PI * 1e3 * x) >= 0 ? 1 : -1)));
  const want = 100 * Math.sqrt(1 / 9 + 1 / 25 + 1 / 49 + 1 / 81);
  const r = evalMeasure({ name: 'THD', kind: 'thd', signal: 'OUT', f0: 1e3 }, sq);
  assert.equal(r.unit, '%');
  assert.ok(Math.abs(r.value - want) < 0.05, `${r.value} vs ${want}`);
  const s3 = time(t, t.map(x => Math.sin(2 * Math.PI * 1e3 * x) + 0.01 * Math.sin(2 * Math.PI * 3e3 * x)));
  const a = evalMeasure({ name: 'a', kind: 'thd', signal: 'OUT', periods: 5 }, s3);
  assert.ok(Math.abs(a.value - 1) < 1e-3, `thd ${a.value} ${a.note}`);
  const n = evalMeasure({ name: 'n', kind: 'thdn', signal: 'OUT', f0: 1e3, periods: 5 }, s3);
  assert.ok(Math.abs(n.value - 1) < 1e-3, `thdn ${n.value} ${n.note}`);
  const db = evalMeasure({ name: 'd', kind: 'thd', signal: 'OUT', f0: 1e3, unit: 'dB', max: -30 }, s3);
  assert.equal(db.unit, 'dB');
  assert.ok(Math.abs(db.value + 40) < 0.01, `${db.value}`);
  assert.equal(db.pass, true);
  const bad = evalMeasure({ name: 'b', kind: 'thd', signal: 'OUT', f0: 1e3, harmonics: 80 }, s3);
  assert.equal(bad.value, null);
  assert.match(bad.note, /Harmonics/);
  // 1 kHz + 10 % 3rd + 20 % 25th: a 20 kHz band keeps only the 3rd (the engine's own band test)
  const t2 = lin(100001, 0.002);
  const tri = time(t2, t2.map(x => Math.sin(2 * Math.PI * 1e3 * x) + 0.1 * Math.sin(2 * Math.PI * 3e3 * x) + 0.2 * Math.sin(2 * Math.PI * 25e3 * x)));
  const full = evalMeasure({ name: 'f', kind: 'thdn', signal: 'OUT', f0: 1e3, periods: 2 }, tri);
  assert.ok(Math.abs(full.value - 100 * Math.hypot(0.1, 0.2)) < 0.02, `full ${full.value}`);
  const inside = evalMeasure({ name: 'i', kind: 'thdn', signal: 'OUT', f0: 1e3, periods: 2, bw: 20e3 }, tri);
  assert.ok(Math.abs(inside.value - 10) < 0.02, `20 kHz band ${inside.value} ${inside.note}`);
  const wrong = evalMeasure({ name: 'w', kind: 'thdn', signal: 'OUT', f0: 1e3, bw: 100, high_pass: 200 }, tri);
  assert.match(wrong.note, /below its bandwidth/);
});

test('THD before the core has loaded says so', () => {
  setFourier(null);
  const r = evalMeasure({ name: 'THD', kind: 'thd', signal: 'OUT', f0: 1e3 }, time([0, 1e-3, 2e-3], [0, 1, 0]));
  assert.equal(r.value, null);
  assert.match(r.note, /loading/);
});

test('a THD measurement on a DC sweep is refused, as the engine refuses it', { skip: !have && 'no WASM package' }, async () => {
  const w = await import(new URL('bs_wasm.js', pkg).href);
  w.initSync({ module: readFileSync(new URL('bs_wasm_bg.wasm', pkg)) });
  setFourier(w.fourier);
  const v = lin(12001, 12);
  const sweep = { kind: 'time', x: v, series: [{ name: 'V(OUT)', unit: 'V', values: v.map(x => Math.tanh(x / 4)) }], sweep: true };
  const r = evalMeasure({ name: 'THD', kind: 'thd', signal: 'OUT', f0: 1, periods: 5 }, sweep);
  assert.equal(r.value, null);
  assert.match(r.note ?? '', /not a DC sweep/);
});

test('fund: a given frequency, a signal name, auto, and a bad value, as the engine reads them', { skip: !have && 'no WASM package' }, async () => {
  const w = await import(new URL('bs_wasm.js', pkg).href);
  w.initSync({ module: readFileSync(new URL('bs_wasm_bg.wasm', pkg)) });
  setFourier(w.fourier);
  const t = lin(100001, 0.01);
  const d = { kind: 'time', x: t, series: [
    { name: 'V(OUT)', unit: 'V', values: t.map(x => Math.sin(2 * Math.PI * 1e3 * x) + 0.01 * Math.sin(2 * Math.PI * 3e3 * x)) },
    { name: 'V(CLK)', unit: 'V', values: t.map(x => (Math.sin(2 * Math.PI * 1e3 * x) >= 0 ? 1 : 0)) }] };
  // 1 kHz tone: fund 2k finds no component there, so no THD of the 1 kHz tone is given
  const at2k = evalMeasure({ name: 'x', kind: 'thd', signal: 'OUT', fund: '2k', periods: 5 }, d);
  assert.ok(at2k.value === null || Math.abs(at2k.value - 1) > 0.5, JSON.stringify(at2k));
  const byName = evalMeasure({ name: 'x', kind: 'thd', signal: 'OUT', fund: 'V(CLK)', periods: 5 }, d);
  assert.ok(Math.abs(byName.value - 1) < 0.02, JSON.stringify(byName));
  const auto = evalMeasure({ name: 'x', kind: 'thd', signal: 'OUT', fund: 'auto', periods: 5 }, d);
  assert.ok(Math.abs(auto.value - 1) < 0.02, JSON.stringify(auto));
  const bad = evalMeasure({ name: 'x', kind: 'thd', signal: 'OUT', fund: 'V(NONE)', periods: 5 }, d);
  assert.equal(bad.value, null);
  assert.match(bad.note ?? '', /not a frequency in hertz/);
});
