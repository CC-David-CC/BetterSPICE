// Compare curves of the Assign model dialog: the device equations against hand-computed points.
// Run: node --test ui/tests/compare-curves.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const c = await import('../src/panels/model/compareCurves.ts');

const near = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg}: ${a} vs ${b}`);
const at = (line, x) => { // linear interpolation of y at x
  for (let i = 1; i < line.length; i++) if ((line[i - 1].x - x) * (line[i].x - x) <= 0) {
    const a = line[i - 1], b = line[i]; return a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
  }
  return NaN;
};
const atY = (line, y) => at(line.map(p => ({ x: p.y, y: p.x })), y);

test('families and charts', () => {
  assert.equal(c.familyOf('zener'), 'diode');
  assert.equal(c.familyOf('pmos'), 'mos');
  assert.equal(c.familyOf('npn'), 'bjt');
  assert.equal(c.familyOf('opamp'), '');
  assert.deepEqual(c.chartsFor('nmos').map(x => x.id), ['idvgs', 'rds']);
  assert.deepEqual(c.chartsFor('timer'), []);
});

test('diode I-V: Shockley with series resistance, bench dots at their currents', () => {
  // 1N4148 card: IS = 2.52 nA, N = 1.752, RS = 0.568 ohm. At 10 mA: n Vt ln(I/Is + 1) + I Rs = 0.6927 V
  const [ch] = c.chartsFor('diode');
  const s = c.seriesFor(ch, 'diode', { is: 2.52e-9, n: 1.752, rs: 0.568 }, { vf_1m: 0.58, vf_10m: 0.69, vf_100m: 0.88 });
  near(atY(s.line, 1e-2), 1.752 * 0.025852 * Math.log(1e-2 / 2.52e-9 + 1) + 0.00568, 1e-3, 'Vf at 10 mA');
  assert.deepEqual(s.points, [{ x: 0.58, y: 1e-3 }, { x: 0.69, y: 1e-2 }, { x: 0.88, y: 0.1 }]);
  // no parameters: no line, the dots stay
  const none = c.seriesFor(ch, 'diode', undefined, { vf_1m: 0.6 });
  assert.equal(none.line.length, 0);
  assert.equal(none.points.length, 1);
  assert.ok(none.note);
});

test('MOSFET Id-Vgs: square law with Rs solved, and Rds(on) in the linear region', () => {
  const p = { vto: 2, kp: 4, lambda: 0.01, rs: 0.01, rd: 0.005 };
  const [idc, rdc] = c.chartsFor('nmos');
  const s = c.seriesFor(idc, 'nmos', p, { vth_250u: 2.1 });
  // Id = kp/2 (Vgs - Id Rs - Vto)^2 (1 + 0.1): check the solved Id satisfies it at Vgs = 4 V
  const id = c.idSat(4, 10, { beta: 4, vto: 2, lambda: 0.01, rs: 0.01 });
  near(id, 2 * (4 - id * 0.01 - 2) ** 2 * 1.1, 1e-6, 'Id solves the equation');
  near(at(s.line, 4), id, 0.02, 'curve at 4 V');
  assert.deepEqual(s.points, [{ x: 2.1, y: 250e-6 }]);
  // Rds at Vgs = 10 V, Vds = 0.1 V: 0.1 / (4 (8 * 0.1 - 0.005) 1.001) + 0.015
  const r = c.seriesFor(rdc, 'nmos', p, { rds_on: 0.05 });
  near(at(r.line, 10), 0.1 / (4 * (0.8 - 0.005) * 1.001) + 0.015, 0.01, 'Rds(on) at 10 V');
  assert.deepEqual(r.points, [{ x: 10, y: 0.05 }]);
  // a P-channel fit plots magnitudes
  const pm = c.seriesFor(idc, 'pmos', { vto: -1.5, kp: 2 }, { vth_250u: -1.6 });
  assert.ok(pm.line.length > 10 && pm.line.every(q => q.x > 1.5 && q.y > 0));
  assert.equal(pm.points[0].x, 1.6);
  // a level 3 card is not drawn as a square law
  assert.match(c.seriesFor(idc, 'nmos', { level: 3, vto: 2, kp: 1 }, undefined).note, /level 3/);
});

test('BJT hFE: flat at Bf in the middle, falls with ISE at low current and IKF at high current', () => {
  const [ch] = c.chartsFor('npn');
  const flat = c.seriesFor(ch, 'npn', { is: 1e-14, bf: 200 }, undefined).line;
  near(at(flat, 1e-3), 200, 1e-3, 'ideal hFE');
  const p = { is: 1e-14, bf: 200, ise: 1e-13, ne: 2, ikf: 0.1, vaf: 100 };
  const real = c.seriesFor(ch, 'npn', p, { hfe_1m: 210, hfe_10m: 190 });
  const mid = at(real.line, 1e-3), lo = at(real.line, 1e-5), hi = at(real.line, 0.5);
  assert.ok(lo < mid && hi < mid, `low ${lo}, mid ${mid}, high ${hi}`);
  // the Early effect raises the gain above Bf a little at Vce = 2 V (q1 = 1 / (1 + (2 - Vbe) / 100))
  assert.ok(mid > 190 && mid < 230, `mid ${mid}`);
  assert.deepEqual(real.points, [{ x: 1e-3, y: 210 }, { x: 1e-2, y: 190 }]);
});

test('axes: decades on a log axis, round steps on a linear one', () => {
  assert.deepEqual(c.axisRange([2e-5, 0.3], true), [1e-5, 1]);
  assert.deepEqual(c.ticks([1e-5, 1], true), [1e-5, 1e-4, 1e-3, 1e-2, 1e-1, 1]);
  assert.deepEqual(c.axisRange([0.42, 1.07], false), [0, 1.2]);
  assert.deepEqual(c.ticks([0, 1.2], false), [0, 0.2, 0.4, 0.6, 0.8, 1, 1.2]);
  // more than 8 decades are cut at the bottom
  assert.deepEqual(c.axisRange([1e-15, 1], true), [1e-8, 1]);
});
