// Part Wizard curves (panels/wizard/curves.ts): units, pasted tables, point checks, digitizer calibration, fits.
// Run: node --test ui/tests/wizard-curves.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const C = await import('../src/panels/wizard/curves.ts');

const near = (a, b, rel = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-300), `${msg} ${a} vs ${b}`);

/* ---------------------------------------------------------------- units and cells */
test('unitFactor reads the units a datasheet prints', () => {
  const cases = [['mΩ', 'Ohm', 1e-3], ['kΩ', 'Ohm', 1e3], ['MΩ', 'Ohm', 1e6], ['ohm', 'Ohm', 1], ['kHz', 'Hz', 1e3], ['MHz', 'Hz', 1e6], ['nC', 'C', 1e-9],
    ['pF', 'F', 1e-12], ['µF', 'F', 1e-6], ['uF', 'F', 1e-6], ['mA', 'A', 1e-3], ['°C', 'C', 1], ['degC', 'C', 1], ['V/µs', 'V/s', 1e6], ['nV/√Hz', 'V/rtHz', 1e-9], ['nV/rtHz', 'V/rtHz', 1e-9],
    ['dB', 'dB', 1], ['%', '%', 1], ['V', 'V', 1], ['mV', 'V', 1e-3]];
  for (const [t, b, k] of cases) near(C.unitFactor(t, b), k, 1e-12, `${t} in ${b}`);
  assert.equal(C.unitFactor('V', 'A'), undefined);
  assert.equal(C.unitFactor('mA', 'V'), undefined);
  assert.equal(C.unitFactor('kg', 'Hz'), undefined);
});

test('readAxis: prefixes, units, decimal commas, thousands, unicode minus', () => {
  const r = (s, u = 'V', o) => C.readAxis(s, u, o);
  near(r('250m').v, 0.25); near(r('250 mV').v, 0.25); near(r('4.7k', 'Ohm').v, 4700); near(r('2.2meg', 'Ohm').v, 2.2e6);
  near(r('1,5').v, 1.5); near(r('1,000').v, 1000); near(r('1,000', 'V', { decimalComma: true }).v, 1);
  near(r('1 000').v, 1000); near(r('−3.3').v, -3.3); near(r('4.7E-3').v, 4.7e-3); near(r('10 mΩ', 'Ohm').v, 0.01);
  near(r('25', 'V', { headerFactor: 1e-3 }).v, 0.025); near(r('25 V', 'V', { headerFactor: 1e-3 }).v, 25, 1e-12, 'a cell unit beats the header');
  near(r('~12').v, 12); near(r('<0.1').v, 0.1); near(r('10 µA', 'A').v, 1e-5);
  assert.deepEqual(r(''), {});
  assert.match(r('abc').err, /not a number/);
  assert.match(r('5 mA', 'V').err, /not V/);
  assert.match(r('5 V', '').err, /no unit/);
});

test('cellText round-trips through readAxis', () => {
  for (const v of [0.25, 4700, 1e-12, 3.3, 2.2e6, 1e-9, 0.000123, 47, -0.65, 1.5e-15]) near(C.readAxis(C.cellText(v), '').v, v, 1e-5, C.cellText(v));
});

/* ---------------------------------------------------------------- pasted tables (real copy formats) */
const T = (text, xu = 'V', yu = 'Ohm', o) => C.parseTable(text, xu, yu, o);
const flat = t => t.rows.map(r => r.join(','));

test('table: tab separated from a spreadsheet', () => {
  const t = T('Vgs (V)\tRds(on) (mΩ)\n2.5\t45\n4.5\t30\n10\t22\n');
  assert.deepEqual(flat(t), ['2.5,0.045', '4.5,0.03', '10,0.022']);
  assert.equal(t.error, undefined);
  assert.ok(t.notes.some(n => /mΩ to Ω/.test(n)));
});
test('table: columns separated by several spaces, as copied from a PDF', () => {
  const t = T('VGS (V)   RDS(on) (mΩ)\n  2.5       45\n  4.5       30\n  10        22');
  assert.deepEqual(flat(t), ['2.5,0.045', '4.5,0.03', '10,0.022']);
});
test('table: single spaces between plain numbers', () => {
  assert.deepEqual(flat(T('1 10\n2 20\n3 30')), ['1,10', '2,20', '3,30']);
});
test('table: decimal commas with spaces', () => {
  const t = T('0,5  1,2\n1,0  2,4\n2,5  6,5');
  assert.equal(t.decimalComma, true);
  assert.deepEqual(flat(t), ['0.5,1.2', '1,2.4', '2.5,6.5']);
});
test('table: decimal commas with semicolons (European Excel CSV)', () => {
  const t = T('Vgs;Rds\n2,5;0,045\n4,5;0,03', 'V', 'Ohm');
  assert.deepEqual(flat(t), ['2.5,0.045', '4.5,0.03']);
});
test('table: comma separated with a header', () => {
  const t = T('Vgs (V),Rds(on) (mΩ)\n2.5,45\n4.5,30');
  assert.deepEqual(flat(t), ['2.5,0.045', '4.5,0.03']);
  assert.deepEqual(flat(T('1.5, 2.5\n3.5, 4.5')), ['1.5,2.5', '3.5,4.5']);
});
test('table: units inside the cells', () => {
  const t = T('2.5 V  45 mΩ\n4.5 V  30 mΩ');
  assert.deepEqual(flat(t), ['2.5,0.045', '4.5,0.03']);
  assert.deepEqual(flat(T('2.5 V 45 mΩ\n4.5 V 30 mΩ')), ['2.5,0.045', '4.5,0.03']);
});
test('table: frequency with kHz and dB headers', () => {
  const t = T('f (kHz)\tAol (dB)\n0.1\t100\n1\t98\n10\t80\n1000\t20', 'Hz', 'dB');
  assert.deepEqual(flat(t), ['100,100', '1000,98', '10000,80', '1000000,20']);
});
test('table: prefix suffixes like 10k and 1M', () => {
  assert.deepEqual(flat(T('100\t68\n1k\t65\n10k\t52\n1M\t20', 'Hz', 'dB')), ['100,68', '1000,65', '10000,52', '1000000,20']);
});
test('table: the table turned on its side', () => {
  const t = T('Vgs (V)\t2\t4\t6\t10\nRds(on) (mΩ)\t60\t30\t22\t18');
  assert.equal(t.transposed, true);
  assert.deepEqual(flat(t), ['2,0.06', '4,0.03', '6,0.022', '10,0.018']);
});
test('table: unicode minus, nbsp and a title line', () => {
  const t = T('Figure 5. Vf vs If\nVF (V)\tIF (A)\n0.45\t1m\n0.55\t10m\n−0.1\t0.1', 'A', 'V');
  assert.equal(t.error, undefined);
  assert.ok(t.skipped.some(s => /Figure 5/.test(s)));
});
test('table: a third column is counted and the pair can be chosen', () => {
  const text = 'x\ty1\ty2\n1\t10\t100\n2\t20\t200\n3\t30\t300';
  const a = T(text, '', '');
  assert.equal(a.columns, 3);
  assert.deepEqual(flat(a), ['1,10', '2,20', '3,30']);
  assert.deepEqual(flat(T(text, '', '', { yCol: 2 })), ['1,100', '2,200', '3,300']);
});
test('table: thousands separators', () => {
  assert.deepEqual(flat(T('1,000 2,500\n2,000 3,500', '', '')), ['1000,2500', '2000,3500']);
});
test('table: bad input gives a plain reason', () => {
  assert.match(T('').error, /no text/);
  assert.match(T('hello\nworld').error, /two numbers/);
  assert.match(T('1\n2\n3').error, /two numbers|one column/i);
});
test('table: a header unit that does not fit the axis is said, not applied', () => {
  const t = T('Vgs (V)\tQg (nC)\n2\t5\n4\t9', 'V', 'Ohm');
  assert.ok(t.notes.some(n => /not Ω/.test(n)), t.notes.join('|'));
  assert.deepEqual(flat(t), ['2,5', '4,9']);
});

/* ---------------------------------------------------------------- checking the grid */
const doc = rows => ({ ...C.emptyCurve(), rows: rows.map(([x, y]) => ({ x, y })) });
test('checkCurve: sorts, reads units, names the bad row', () => {
  const r = C.checkCurve(doc([['10k', '52'], ['100', '68'], ['1k', '65']]), 'Hz', 'dB', 'log');
  assert.deepEqual(r.points, [[100, 68], [1000, 65], [10000, 52]]);
  assert.equal(r.reordered, true);
  assert.equal(r.issues.filter(i => i.level === 'error').length, 0);
  const b = C.checkCurve(doc([['1k', '65'], ['abc', '52'], ['1k', '3']]), 'Hz', 'dB', 'log');
  assert.ok(b.issues.some(i => /Row 2, x: "abc" is not a number/.test(i.text)));
  assert.ok(b.issues.some(i => /same x/.test(i.text)));
  const z = C.checkCurve(doc([['0', '1'], ['10', '2']]), 'Hz', 'dB', 'log');
  assert.ok(z.issues.some(i => /logarithmic/.test(i.text)));
  const e = C.checkCurve(doc([['5', ''], ['', ''], ['', '7']]), 'V', 'A');
  assert.equal(e.issues.filter(i => i.level === 'error').length, 2);
});
test('interp and resample follow the axis scale', () => {
  const pts = [[1, 0], [100, 40]];
  near(C.interp(pts, 10, 'log', 'lin'), 20, 1e-12);
  near(C.interp(pts, 10, 'lin', 'lin'), 40 * 9 / 99, 1e-12);
  const rs = C.resample([[1, 1], [10, 2], [100, 3], [1000, 4]], 4, 'log', 'lin');
  assert.equal(rs.length, 4); near(rs[1][0], 10, 1e-9);
});
test('cleanTrace merges clicks on top of each other and sorts', () => {
  const out = C.cleanTrace([[3, 3], [1, 1], [1.00001, 1.2], [2, 2]], 'lin', 1e-3);
  assert.equal(out.length, 3); near(out[0][1], 1.1, 1e-9);
});

/* ---------------------------------------------------------------- digitizer calibration */
test('calibration recovers known points within a pixel (linear)', () => {
  // a plot whose x axis runs 0 V at pixel 100 to 10 V at pixel 600 and whose y axis runs 0 A at pixel 400 to 5 A at pixel 50
  const cx = { p1: 100, v1: 0, p2: 600, v2: 10, scale: 'lin' }, cy = { p1: 400, v1: 0, p2: 50, v2: 5, scale: 'lin' };
  assert.equal(C.axisIssue(cx), undefined);
  for (const [px, py, vx, vy] of [[100, 400, 0, 0], [600, 50, 10, 5], [350, 225, 5, 2.5], [225, 330, 2.5, 1]]) {
    near(C.pixelToValue(cx, px), vx, 1e-12); near(C.pixelToValue(cy, py), vy, 1e-12);
    assert.ok(Math.abs(C.valueToPixel(cx, vx) - px) < 1e-9); assert.ok(Math.abs(C.valueToPixel(cy, vy) - py) < 1e-9);
  }
});
test('calibration recovers known points within a pixel (log, calibrated on decade marks)', () => {
  const cx = { p1: 80, v1: 10, p2: 560, v2: 1e6, scale: 'log' };
  // 5 decades over 480 px: 96 px a decade
  for (const [px, v] of [[80, 10], [176, 100], [272, 1e3], [368, 1e4], [464, 1e5], [560, 1e6]]) near(C.pixelToValue(cx, px), v, 1e-9, `px ${px}`);
  // a point 1 px off is within 2.5 % of the value on this scale
  assert.ok(Math.abs(C.pixelToValue(cx, 273) / 1e3 - 1) < 0.025);
  const cy = { p1: 500, v1: 1e-12, p2: 100, v2: 1e-8, scale: 'log' };
  near(C.pixelToValue(cy, 300), 1e-10, 1e-9);
  near(C.valueToPixel(cy, 1e-10), 300, 1e-9);
});
test('calibration is refused when the clicks cannot work', () => {
  assert.match(C.axisIssue({}), /two points/);
  assert.match(C.axisIssue({ p1: 5, p2: 6, v1: 0, v2: 1, scale: 'lin' }), /top of each other/);
  assert.match(C.axisIssue({ p1: 5, p2: 500, v1: 3, v2: 3, scale: 'lin' }), /same value/);
  assert.match(C.axisIssue({ p1: 5, p2: 500, v1: 0, v2: 3, scale: 'log' }), /above zero/);
  assert.match(C.axisIssue({ p1: 5, p2: 500, v1: 1, scale: 'lin' }), /Enter the value/);
});
test('a traced curve, with clicks one pixel off, is read within the pixel error', () => {
  const cx = { p1: 100, v1: 1, p2: 700, v2: 1e3, scale: 'log' }, cy = { p1: 400, v1: 0, p2: 100, v2: 3, scale: 'lin' };
  const truth = x => 0.5 * Math.log10(x) + 0.2;
  const pts = [];
  for (let px = 100; px <= 700; px += 25) {
    const x = C.pixelToValue(cx, px + (px % 2 ? 1 : -1) * 0.4), y = C.pixelToValue(cy, C.valueToPixel(cy, truth(C.pixelToValue(cx, px))) + 0.4);
    pts.push([x, y]);
  }
  for (const [x, y] of pts) assert.ok(Math.abs(y - truth(x)) < 3 / 300 * 1.5, `${x} ${y}`);
});

/* ---------------------------------------------------------------- fits recover known parameters */
const VT = 0.025852;
test('diode fit recovers Is, n and Rs from a synthetic forward curve', () => {
  const Is = 3e-12, n = 1.4, Rs = 0.35;
  const V = i => n * VT * Math.log(i / Is + 1) + i * Rs;
  const pts = [1e-4, 3e-4, 1e-3, 3e-3, 1e-2, 3e-2, 0.1, 0.3, 1, 3].map(i => [i, V(i)]);
  const f = C.fitterFor('diode.rectifier', 'vf_vs_if');
  const r = C.runFit(f, pts);
  assert.ok(!r.fail, r.fail);
  near(r.params.n, n, 0.01, 'n'); near(r.params.rs, Rs, 0.02, 'rs'); near(r.params.is, Is, 0.1, 'is');
  assert.ok(r.errorValue < 1e-4);
  assert.ok(C.fitterFor('diode.led', 'vf_vs_if') && C.fitterFor('diode.schottky', 'vf_vs_if'));
});
test('diode fit on noisy points stays near and reports the error', () => {
  const Is = 1e-9, n = 1.9, Rs = 1.5;
  const V = i => n * VT * Math.log(i / Is + 1) + i * Rs;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const pts = [1e-4, 3e-4, 1e-3, 3e-3, 1e-2, 3e-2, 0.1].map(i => [i, V(i) + 0.004 * rnd()]);
  const r = C.runFit(C.fitterFor('diode.led', 'vf_vs_if'), pts);
  assert.ok(!r.fail);
  assert.ok(Math.abs(r.model(0.02) - V(0.02)) < 0.01);
  assert.ok(r.errorValue < 0.004);
});
test('MOSFET transfer fit recovers vto and kp', () => {
  const vto = 3.1, kp = 12;
  const pts = [3.5, 4, 4.5, 5, 5.5, 6, 7, 8].map(v => [v, 0.5 * kp * (v - vto) ** 2]);
  const r = C.runFit(C.fitterFor('transistor.nmos', 'id_vs_vgs'), pts);
  near(r.params.vto, vto, 1e-6); near(r.params.kp, kp, 1e-6);
  const p = C.runFit(C.fitterFor('transistor.pmos', 'id_vs_vgs'), pts.map(([v, i]) => [-v, -i]), { pch: true });
  near(p.params.vto, -vto, 1e-6); near(p.params.kp, kp, 1e-6);
});
test('R_DS(on) vs V_GS fit recovers vto and kp', () => {
  const vto = 2.2, kp = 35;
  const pts = [2.5, 3, 4, 4.5, 6, 8, 10].map(v => [v, 1 / (kp * (v - vto))]);
  const r = C.runFit(C.fitterFor('transistor.nmos', 'rds_vs_vgs'), pts);
  near(r.params.vto, vto, 1e-6); near(r.params.kp, kp, 1e-6);
});
test('IGBT transfer fit recovers vth and kp (the part mapping form I = 2 kp (V - Vth)^2)', () => {
  const vth = 5.5, kp = 0.8;
  const pts = [6, 7, 8, 9, 10, 12].map(v => [v, 2 * kp * (v - vth) ** 2]);
  const r = C.runFit(C.fitterFor('transistor.igbt', 'ic_vs_vge'), pts);
  near(r.params.vth, vth, 1e-6); near(r.params.kp, kp, 1e-6);
});
test('capacitance fit recovers C0, Vj and M (diode and MOSFET Coss)', () => {
  const c0 = 480e-12, vj = 0.75, m = 0.42;
  const pts = [0.1, 0.3, 1, 2, 5, 10, 20, 40, 80].map(v => [v, c0 / Math.pow(1 + v / vj, m)]);
  const d = C.runFit(C.fitterFor('diode.rectifier', 'cj_vs_vr'), pts);
  near(d.params.cj0, c0, 0.01, 'cj0'); near(d.params.vj, vj, 0.02, 'vj'); near(d.params.m, m, 0.01, 'm');
  const q = C.runFit(C.fitterFor('transistor.nmos', 'coss_vs_vds'), pts);
  near(q.params.cjo, c0, 0.01);
  assert.ok(q.errorValue < 1e-3);
});
test('op-amp gain fit recovers the DC gain and the gain-bandwidth', () => {
  const a0 = 1.2e5, fp = 12; // GBW 1.44 MHz
  const dB = f => 20 * Math.log10(a0 / Math.sqrt(1 + (f / fp) ** 2));
  const pts = [0.1, 1, 10, 100, 1e3, 1e4, 1e5, 1e6].map(f => [f, dB(f)]);
  const r = C.runFit(C.fitterFor('analog.opamp', 'aol_vs_f'), pts);
  near(r.params.gain, a0, 0.01, 'gain'); near(r.params.gbw, a0 * fp, 0.01, 'gbw');
});
test('LDO dropout reads the curve at the rated current', () => {
  const pts = [[0.01, 0.01], [0.1, 0.07], [0.3, 0.2], [0.6, 0.4]];
  const r = C.runFit(C.fitterFor('regulator.ldo', 'vdo_vs_iout'), pts, { iTest: 0.3 });
  near(r.params.vdo, 0.2, 1e-9);
});
test('Zener knee fit recovers the voltage and the dynamic resistance', () => {
  const v0 = 5.0, zz = 12;
  const pts = [1e-4, 1e-3, 5e-3, 1e-2, 2e-2, 4e-2].map(i => [v0 + zz * i, i]);
  const r = C.runFit(C.fitterFor('diode.zener', 'iz_vs_vz'), pts, { izTest: 5e-3 });
  near(r.params.rs, zz, 1e-6); near(r.params.bv, v0, 1e-6);
});
test('BJT V_BE fit recovers Is and the emission coefficient', () => {
  const is = 4e-14, nf = 1.02;
  const pts = [1e-5, 1e-4, 1e-3, 1e-2, 5e-2].map(i => [i, nf * VT * Math.log(i / is)]);
  const r = C.runFit(C.fitterFor('transistor.npn', 'vbe_vs_ic'), pts);
  near(r.params.nf, nf, 1e-6); near(r.params.is, is, 1e-4);
});
test('fits refuse points they cannot use, with a sentence', () => {
  const f = C.fitterFor('transistor.nmos', 'id_vs_vgs');
  assert.match(C.runFit(f, [[1, 1], [2, 2]]).fail, /at least 3/);
  assert.match(C.runFit(f, [[1, 3], [2, 2], [3, 1]]).fail, /does not rise/);
  assert.equal(C.fitterFor('passive.resistor', 'vf_vs_if'), undefined);
});

/* ---------------------------------------------------------------- automatic trace */
test('traceByColour follows a drawn line within a pixel and ignores a grid line of another colour', () => {
  const W = 200, H = 120, data = new Uint8ClampedArray(W * H * 4).fill(255);
  const put = (x, y, c) => { const i = (y * W + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; };
  for (let y = 0; y < H; y++) put(100, y, [200, 200, 200]);              // grid line
  for (let x = 0; x < W; x++) { const y = Math.round(100 - 0.5 * x); for (const d of [-1, 0, 1]) put(x, y + d, [220, 30, 30]); }   // the curve, 3 px thick
  const pts = C.traceByColour({ data, width: W, height: H }, [220, 30, 30], 60, { x0: 10, x1: 190, y0: 0, y1: H - 1 }, 5);
  assert.ok(pts.length >= 30);
  for (const [x, y] of pts) assert.ok(Math.abs(y - (100 - 0.5 * x)) <= 1, `${x} ${y}`);
});

test('R_DS(on) fit keeps a known threshold and warns when the free fit goes below zero', () => {
  const vto = 2.2, kp = 35;
  const pts = [3, 4, 6, 8, 10].map(v => [v, 1 / (kp * (v - vto))]);
  const r = C.runFit(C.fitterFor('transistor.nmos', 'rds_vs_vgs'), pts, { vth: 2.2 });
  near(r.params.vto, 2.2, 1e-12); near(r.params.kp, kp, 1e-9);
  // a flat real-world curve: 45 / 30 / 24 / 22 mOhm
  const flat = [[2.5, 0.045], [4.5, 0.03], [6, 0.024], [10, 0.022]];
  const f = C.runFit(C.fitterFor('transistor.nmos', 'rds_vs_vgs'), flat, {});
  assert.ok(f.warning && /below zero/.test(f.warning), String(f.warning));
  const g = C.runFit(C.fitterFor('transistor.nmos', 'rds_vs_vgs'), flat, { vth: 1.8 });
  assert.equal(g.params.vto, 1.8);
});

test('JFET transfer fit recovers pinch-off and beta (n and p channel)', () => {
  const vto = -2.4, beta = 3e-3;
  const pts = [-2.2, -2, -1.6, -1.2, -0.8, -0.4, 0].map(v => [v, beta * (v - vto) ** 2]);
  const r = C.runFit(C.fitterFor('transistor.jfet', 'id_vs_vgs'), pts);
  near(r.params.vto, vto, 1e-6); near(r.params.beta, beta, 1e-6);
  const p = C.runFit(C.fitterFor('transistor.jfet', 'id_vs_vgs'), [0, 0.4, 0.8, 1.2, 1.6, 2].map(v => [v, beta * (2.4 - v) ** 2]));
  near(p.params.vto, 2.4, 1e-6); near(p.params.beta, beta, 1e-6);
});

/* ------------------------------------------------ hunt 3 (2026-11-08): decimal commas */
test('0,500 is a half and 1.234,5 is 1234.5; a leading zero is never a thousands group', () => {
  near(C.readAxis('0,500', 'V').v, 0.5); near(C.readAxis('-0,250', 'V').v, -0.25); near(C.readAxis('1.234,5', 'V').v, 1234.5);
  near(C.readAxis('1.500,25', 'V').v, 1500.25); near(C.readAxis('1,500', 'V').v, 1500); near(C.readAxis('12,345,678', 'V').v, 12345678);
  // a dot and a comma that do not form a number are an error, not a guess
  assert.match(C.readAxis('0.5,3', 'V').err, /not a number/);
  const t = C.parseTable('Vgs (V)\tRds(on) (Ω)\n0,500\t0,045\n1,500\t0,030\n2,500\t0,020', 'V', 'Ohm');
  assert.deepEqual(t.rows, [[0.5, 0.045], [1.5, 0.03], [2.5, 0.02]]);
  assert.equal(t.decimalComma, true);
});
test('plainLeadingNumber rewrites the leading number only', () => {
  assert.equal(C.plainLeadingNumber('−3,3 V'), '-3.3 V'); assert.equal(C.plainLeadingNumber('4,7k'), '4.7k');
  assert.equal(C.plainLeadingNumber('10 mV'), '10 mV'); assert.equal(C.plainLeadingNumber('1,234'), '1234');
  assert.equal(C.plainLeadingNumber('0,5 mA'), '0.5 mA'); assert.equal(C.plainLeadingNumber('abc,5'), 'abc,5');
});

test('a CSV with quotes reads like the plain one, a footnote mark or a "typ" after a number is ignored', () => {
  const T = (t, x = 'V', y = 'Ohm') => C.parseTable(t, x, y);
  assert.deepEqual(T('"1.5","2.5"\n"3.5","4.5"').rows, [[1.5, 2.5], [3.5, 4.5]]);
  assert.deepEqual(T('"1,5";"2,5"\n"3,5";"4,5"').rows, [[1.5, 2.5], [3.5, 4.5]]);
  assert.deepEqual(T('"Vgs (V)","Rds(on) (mΩ)"\n"2","100"\n"4","50"').rows, [[2, 0.1], [4, 0.05]]);
  // a quote inside a cell, and an inch mark, do not turn a text into one cell
  assert.equal(C.unquoteCsv('5" pitch\n1\t2'), '5" pitch\n1\t2');
  assert.deepEqual(T('1.5*\t2.5\n3.5†\t4.5²').rows, [[1.5, 2.5], [3.5, 4.5]]);
  assert.deepEqual(T('1\t2 typ\n3\t4 (max)').rows, [[1, 2], [3, 4]]);
  near(C.readAxis('2.5 max.', 'V').v, 2.5); near(C.readAxis('0.5 mV (typ)', 'V').v, 5e-4);
});
