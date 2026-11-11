// View > Live look "New" (ui/src/editor/looks.ts): the round-four voltage colours and the current dot laws.
// Run: node --test ui/tests/looks.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const L = await import('../src/editor/looks.ts');

const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
const css = p => L.packedCss(p).toUpperCase();
const col = (v, light = false) => L.voltPacked(v, light, light ? L.ZERO_LIGHT : L.ZERO_DARK);
const lab = p => L.oklab(L.packedCss(p));
const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** 1 mV to 1 kV, 400 samples per decade */
const sweep = sign => Array.from({ length: 2401 }, (_, k) => sign * Math.pow(10, -3 + k / 400));

// design-previews/voltage-scale (generator vscale4.py): |V|, dark +, dark -, light +, light -
const PAGE = [
  [0.001, '#FFE56C', '#FFD5D9', '#9B8604', '#B16F77'],
  [0.01, '#E6DE38', '#FEBDC1', '#898301', '#B55D66'],
  [0.1, '#C6D82A', '#FFA4A7', '#758104', '#B74A54'],
  [1, '#A2D128', '#FE898B', '#5F7E01', '#B93240'],
  [5, '#7ACD41', '#FE6A6B', '#3F7E02', '#B41A2D'],
  [12, '#60CA4D', '#F95B5C', '#1E7F03', '#B10422'],
  [24, '#47C856', '#F45050', '#027D21', '#AB011C'],
  [48, '#22C55E', '#EF4444', '#017934', '#A50117'],
  [55, '#06BA91', '#EC3056', '#047258', '#9E0030'],
  [65, '#0BADAC', '#E4106C', '#066B6A', '#940243'],
  [80, '#099DC7', '#D00296', '#06627D', '#880160'],
  [100, '#3B82F6', '#AF17C5', '#004BB5', '#740084'],
  [325, '#2E66DF', '#9317B0', '#0337AE', '#64017A'],
  [1000, '#264AC9', '#7A169B', '#0E23A2', '#560170'],
];

test('voltage: the exact colour function gives the reference page colours, both themes', () => {
  for (const [v, pd, nd, pl, nl] of PAGE) {
    assert.equal(hex(L.voltRgbExact(v)), pd, `+${v} V dark`);
    assert.equal(hex(L.voltRgbExact(-v)), nd, `-${v} V dark`);
    assert.equal(hex(L.voltRgbExact(v, true)), pl, `+${v} V light`);
    assert.equal(hex(L.voltRgbExact(-v, true)), nl, `-${v} V light`);
  }
});

test('voltage: the lookup table the app draws with stays within one 8-bit step of the page (two near the 0 floor of a channel)', () => {
  for (const [v, ...want] of PAGE) {
    const got = [col(v), col(-v), col(v, true), col(-v, true)].map(L.unpack);
    want.forEach((w, k) => {
      const d = Math.max(...L.unpack(parseInt(w.slice(1), 16)).map((c, i) => Math.abs(c - got[k][i])));
      assert.ok(d <= 2, `${v} V case ${k}: ${hex(got[k])} vs ${w}`);
    });
  }
});

test('voltage: brand colours exact at 48 V and 100 V (and -48 V), through the table', () => {
  assert.equal(css(col(48)), '#22C55E');
  assert.equal(css(col(100)), '#3B82F6');
  assert.equal(css(col(-48)), '#EF4444');
  assert.equal(css(col(1e4)), css(col(1000)), 'clamped above 1 kV');
});

test('voltage: lightness falls with |V| for each sign and theme (lighter always means smaller), 1 mV to 1 kV', () => {
  for (const light of [false, true]) for (const sign of [1, -1]) {
    let prev = Infinity;
    for (const v of sweep(sign)) {
      const l = lab(col(v, light))[0];
      assert.ok(l <= prev + 0.003, `${light ? 'light' : 'dark'} ${v.toPrecision(3)} V: L ${l} after ${prev}`);
      prev = Math.min(prev, l);
    }
    const ends = [lab(col(sign * 1e-3, light))[0], lab(col(sign * 1000, light))[0]];
    assert.ok(ends[0] - ends[1] > 0.2, 'the scale spans a clear lightness range');
  }
});

test('voltage: no step anywhere, from -2 kV through 0 V to +2 kV', () => {
  for (const light of [false, true]) {
    const vs = [...sweep(-1).reverse(), ...Array.from({ length: 2001 }, (_, k) => (k - 1000) * 1e-6), ...sweep(1), 2000];
    let worst = 0, at = 0;
    for (let k = 1; k < vs.length; k++) { const d = dE(lab(col(vs[k - 1], light)), lab(col(vs[k], light))); if (d > worst) { worst = d; at = vs[k]; } }
    // a just noticeable difference in OKLab is about 0.02
    assert.ok(worst < 0.015, `${light ? 'light' : 'dark'}: largest step ${worst.toFixed(4)} at ${at} V`);
  }
});

test('voltage: neutral grey at 0 V, blending to the 1 mV colour', () => {
  assert.equal(css(col(0)), '#7A7A7A');
  assert.equal(css(col(0, true)), '#9A9A9A');
  assert.equal(css(col(1e-9)), '#7A7A7A', 'numerical noise stays grey');
  assert.equal(css(col(-1e-9)), '#7A7A7A');
  assert.equal(css(col(1e-3)), '#FFE56C');
  assert.ok(dE(lab(col(0.999e-3)), lab(col(1e-3))) < 0.01, 'no step at 1 mV');
});

test('voltage: negative is red only (never orange), positive never red', () => {
  const hue = p => { const [, a, b] = lab(p); return ((Math.atan2(b, a) * 180 / Math.PI) + 360) % 360; };
  for (const light of [false, true]) {
    for (const v of sweep(-1)) { const h = hue(col(v, light)); assert.ok(h >= 300 || h <= 30, `${v.toPrecision(3)} V hue ${h.toFixed(1)}`); }
    for (const v of sweep(1)) { const h = hue(col(v, light)); assert.ok(h >= 90 && h <= 275, `${v.toPrecision(3)} V hue ${h.toFixed(1)}`); }
  }
});

test('voltage: light theme keeps at least 3:1 on the light canvas from 1 mV up', () => {
  for (const sign of [1, -1]) for (const v of sweep(sign)) {
    const c = L.contrast(L.unpack(col(v, true)), L.LIGHT_CANVAS);
    assert.ok(c >= 3, `${v.toPrecision(3)} V: ${c.toFixed(2)}:1`);
  }
});

test('dots: size and brightness grow with the current, a round dot at 1 uA, a long dash at 20 A', () => {
  const s0 = L.dotShape(L.dotLevel(1e-6)), s1 = L.dotShape(L.dotLevel(20));
  assert.equal(s0.length, s0.width, 'round at the smallest');
  assert.ok(s1.length >= 3.5 * s1.width, 'long dash at the largest');
  assert.ok(s1.length < L.DOT_SPACING, 'dashes never join into a bar');
  assert.equal(L.dotLevel(1e-9), 0); assert.equal(L.dotLevel(100), 1); assert.equal(L.dotLevel(0), 0); assert.equal(L.dotLevel(NaN), 0);
  let prev = -1, prevA = 0;
  for (let e = -9; e <= 2; e += 0.25) {
    const lv = L.dotLevel(Math.pow(10, e)), sh = L.dotShape(lv);
    assert.ok(lv >= prev && sh.alpha >= prevA, `monotone at 1e${e} A`);
    prev = lv; prevA = sh.alpha;
  }
  assert.equal(L.dotBin(1e-6), 0); assert.equal(L.dotBin(20), L.DOT_BINS - 1); assert.equal(L.dotBin(-20), L.DOT_BINS - 1);
});

test('dots: speed nearly even up to about 1 A, clearly faster above', () => {
  const v = i => L.dotSpeed(i);
  assert.ok(Math.abs(v(1e-9) - v(1e-6)) < 1e-3, 'tiny currents move like 1 uA');
  assert.ok(v(0.3) / v(1e-6) < 1.7, `1 uA to 300 mA: ${(v(0.3) / v(1e-6)).toFixed(2)}x`);
  assert.ok(v(10) / v(1) > 3, `1 A to 10 A: ${(v(10) / v(1)).toFixed(2)}x`);
  assert.equal(v(-2), v(2), 'same for either direction');
  let prev = 0;
  for (let e = -9; e <= 3; e += 0.1) { const s = v(Math.pow(10, e)); assert.ok(s >= prev, `monotone at 1e${e.toFixed(1)} A`); prev = s; }
});

test('dots: per-frame movement is capped at 0.4 of the spacing (no backwards look), sign kept', () => {
  assert.equal(L.DOT_CAP, 0.4 * L.DOT_SPACING);
  for (const dt of [1 / 144, 1 / 60, 1 / 20, 0.05]) for (const m of [1, 10, 1000]) for (const i of [1e-6, 1e-3, 1, 20, 1e4]) {
    const s = L.dotStep(i, dt, m), r = L.dotStep(-i, dt, m);
    assert.ok(s > 0 && s <= L.DOT_CAP + 1e-12, `${i} A dt ${dt} x${m}: ${s}`);
    assert.equal(r, -s);
  }
  assert.equal(L.dotStep(1e4, 1 / 60, 1), L.DOT_CAP, 'a huge current runs at the cap');
  assert.equal(L.dotStep(0, 1 / 60, 1), 0); assert.equal(L.dotStep(NaN, 1 / 60, 1), 0);
  // below the cap the step is the plain law
  assert.ok(Math.abs(L.dotStep(1e-3, 1 / 60, 1) - L.dotSpeed(1e-3) / 60) < 1e-12);
});
