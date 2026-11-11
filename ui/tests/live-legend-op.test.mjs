// The New look's voltage legend scale (ui/src/editor/legendScale.ts) and the operating point label placement on the
// schematic (ui/src/editor/opPlace.ts).
// Run: node --test ui/tests/live-legend-op.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const L = await import('../src/editor/legendScale.ts');
const P = await import('../src/editor/opPlace.ts');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('legend: ends, zero and the decades', () => {
  near(L.legendY(0), 0.5);
  near(L.legendY(1000), 0);
  near(L.legendY(-1000), 1);
  // beyond 1 kV the bar ends (the colours stop changing there too)
  near(L.legendY(5000), 0); near(L.legendY(-1e6), 1);
  near(L.legendY(Infinity), 0); near(L.legendY(-Infinity), 1);
  assert.ok(Number.isNaN(L.legendY(NaN)));
  // 1 mV sits at the edge of the zero band, each decade above it takes the same height
  const z = L.ZERO_BAND / 2, side = (1 - L.ZERO_BAND) / 2;
  near(L.legendY(1e-3), 0.5 - z);
  near(L.legendY(-1e-3), 0.5 + z);
  near(L.legendY(1), 0.5 - z - side / 2);
  near(L.legendY(-1), 0.5 + z + side / 2);
  for (let d = -3; d < 3; d++) near(L.legendY(10 ** d) - L.legendY(10 ** (d + 1)), side / 6, 1e-12);
  // below 1 mV the band is linear in V (the colours blend linearly from the 0 V grey there)
  near(L.legendY(0.5e-3), 0.5 - z / 2);
  near(L.legendY(-0.25e-3), 0.5 + z / 4);
  // 48 V and 100 V: log places
  near(L.legendY(48), 0.5 - z - side * (Math.log10(48) + 3) / 6);
});

test('legend: higher voltage is always higher on the bar, and the inverse returns the voltage', () => {
  let prev = -Infinity;
  for (let k = -2400; k <= 2400; k++) {
    const v = Math.sign(k) * 10 ** (-3 + Math.abs(k) / 400) * (k === 0 ? 0 : 1);
    const y = L.legendY(v);
    assert.ok(y >= 0 && y <= 1);
    assert.ok(-y >= prev - 1e-15, `not monotone at ${v}`);
    prev = -y;
    const back = L.legendVolt(y);
    near(back, v, Math.max(1e-15, Math.abs(v) * 1e-9));
  }
  for (const v of [0, 1e-4, -7e-4, 0.0123, -3.3, 48, -100, 999]) near(L.legendVolt(L.legendY(v)), v, Math.abs(v) * 1e-9 + 1e-15);
  // positions outside 0..1 read as the ends
  near(L.legendVolt(-0.2), 1000, 1e-9); near(L.legendVolt(1.3), -1000, 1e-9);
});

test('legend: the labelled points (1 mV, 1 V, 48 V, 100 V, 1 kV and the negatives) run top to bottom', () => {
  const vs = L.LEGEND_TICKS.map(t => t.v);
  assert.deepEqual(vs, [1000, 100, 48, 1, 1e-3, 0, -1e-3, -1, -48, -100, -1000]);
  const ys = vs.map(L.legendY);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] > ys[i - 1]);
  for (const t of L.LEGEND_TICKS) assert.match(t.text, /^-?\d+ (k|m)?V$/);
});

test('spreadLabels: keeps order and the gap, moves labels as little as it can, stays inside', () => {
  const H = 200, ys = L.LEGEND_TICKS.map(t => 9 + L.legendY(t.v) * H);
  const at = L.spreadLabels(ys, 11.5, 3, H + 15);
  assert.equal(at.length, ys.length);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 11.5 - 1e-9, `gap ${i}`);
  assert.ok(at[0] >= 3 && at[at.length - 1] <= H + 15);
  // labels with room stay on their marks (1 V and -1 V)
  near(at[3], ys[3]); near(at[7], ys[7]);
  // nothing moves when the marks are already apart
  assert.deepEqual(L.spreadLabels([10, 30, 50], 11, 0, 100), [10, 30, 50]);
  // two marks closer than the gap move apart around their middle
  assert.deepEqual(L.spreadLabels([50, 52], 10, 0, 100), [46, 56]);
  // a cluster at an end is pushed inside
  assert.deepEqual(L.spreadLabels([0, 1, 2], 10, 0, 100), [0, 10, 20]);
  assert.deepEqual(L.spreadLabels([99, 100], 10, 0, 100), [90, 100]);
  // more labels than fit: even spread
  assert.deepEqual(L.spreadLabels([1, 2, 3], 10, 0, 10), [0, 5, 10]);
  assert.deepEqual(L.spreadLabels([], 10, 0, 10), []);
});

const ov = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

test('op labels: no two values overlap, none sits on a hard obstacle, the first free candidate wins', () => {
  const hardRects = [[0, 0, 40, 40]];
  const hard = r => hardRects.some(o => ov(o, r));
  // four values that all want the same spot right of the obstacle; each has the same three candidates
  const items = ['a', 'b', 'c', 'd'].map(id => ({ id, w: 30, h: 10, cands: [[45, 15], [45, 0], [45, 30]] }));
  const { placed, left } = P.placeLabels(items, hard);
  assert.deepEqual(placed.map(p => p.id), ['a', 'b', 'c']);
  assert.deepEqual(left, ['d']);
  assert.deepEqual(placed[0].r, [45, 15, 75, 25]);
  for (const p of placed) assert.ok(!hard(p.r));
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!ov(placed[i].r, placed[j].r));
  // a candidate on the obstacle is skipped
  const r2 = P.placeLabels([{ id: 'x', w: 10, h: 10, cands: [[10, 10], [50, 50]] }], hard);
  assert.deepEqual(r2.placed[0].r, [50, 50, 60, 60]);
});

test('op labels: wires are avoided first and used when nothing else is free', () => {
  const wire = [0, 20, 100, 20]; // horizontal at y = 20
  const soft = r => r[1] <= wire[1] && r[3] >= wire[1] && r[0] <= wire[2] && r[2] >= wire[0];
  const one = P.placeLabels([{ id: 'v', w: 20, h: 10, cands: [[10, 15], [10, 25]] }], () => false, soft);
  assert.deepEqual(one.placed[0].r, [10, 25, 30, 35]);
  const forced = P.placeLabels([{ id: 'v', w: 20, h: 10, cands: [[10, 15]] }], () => false, soft);
  assert.deepEqual(forced.placed[0].r, [10, 15, 30, 25]);
});

test('op labels: many values over a big sheet, never overlapping (grid of the placed values)', () => {
  const items = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 600; k++) {
    const x = Math.floor(rnd() * 2000), y = Math.floor(rnd() * 2000);
    items.push({ id: 'n' + k, w: 30 + Math.floor(rnd() * 30), h: 13, cands: P.wireCands(x, y, x + 80, y, 40, 13) });
  }
  const { placed, left } = P.placeLabels(items, () => false);
  assert.equal(placed.length + left.length, items.length);
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!ov(placed[i].r, placed[j].r), `${placed[i].id} / ${placed[j].id}`);
});

test('op labels: candidates sit beside the wire or part, not on it', () => {
  // horizontal wire: above and below its middle first
  const h = P.wireCands(0, 100, 100, 100, 40, 13);
  assert.deepEqual(h.slice(0, 2), [[30, 84], [30, 103]]);
  for (const [x, y] of h) assert.ok(y + 13 <= 100 - 3 || y >= 100 + 3);
  // vertical wire: right and left of its middle
  const v = P.wireCands(50, 0, 50, 100, 40, 13);
  assert.deepEqual(v.slice(0, 2), [[54, 43.5], [6, 43.5]]);
  for (const [x] of v) assert.ok(x >= 54 || x + 40 <= 46);
  // a vertical part: right of its body, then left; never overlapping the body
  const box = [90, 40, 110, 120];
  const pc = P.partCands(box, true, 50, 13);
  assert.deepEqual(pc[0], [114, 73.5]);
  assert.deepEqual(pc[1], [36, 73.5]);
  for (const [x, y] of pc) assert.ok(!ov(box, [x, y, x + 50, y + 13]));
  const ph = P.partCands([40, 90, 120, 110], false, 50, 13);
  assert.deepEqual(ph[0], [55, 73]);
  for (const [x, y] of ph) assert.ok(!ov([40, 90, 120, 110], [x, y, x + 50, y + 13]));
});
