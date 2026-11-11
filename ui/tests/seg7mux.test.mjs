// seg7x4 lighting: LED currents from the pin currents and the persistence average (ui/src/editor/symbols/seg7mux.ts).
// Run: node --test ui/tests/seg7mux.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const M = await import('../src/editor/symbols/seg7mux.ts');

// segments a..g, dp as bits 0..7: "1234"
const PAT = [0x06, 0x5b, 0x4f, 0x66];
const I_SEG = 0.02;
/** Pin currents (into the part) at time t of a display scanned one digit per `dwell`, common cathode or anode. */
function pins(t, { dwell = 250e-6, ca = false } = {}) {
  const d = Math.floor(t / dwell) % 4, seg = PAT[d], p = new Array(12).fill(0);
  let tot = 0;
  for (let j = 0; j < 8; j++) if ((seg >> j) & 1) { p[j] = ca ? -I_SEG : I_SEG; tot += I_SEG; }
  p[8 + d] = ca ? tot : -tot;
  return p;
}
const lit = (k, j) => ((PAT[k] >> j) & 1) === 1;

test('one digit selected: its segments carry the segment currents, the other digits none', () => {
  const led = M.muxLedCurrents(pins(300e-6), false); // digit 2 ("2")
  for (let k = 0; k < 4; k++) for (let j = 0; j < 8; j++) assert.equal(led[8 * k + j], k === 1 && lit(1, j) ? I_SEG : 0);
  const ca = M.muxLedCurrents(pins(300e-6, { ca: true }), true);
  assert.deepEqual(Array.from(ca), Array.from(led));
  // the wrong variant reads reverse currents: nothing lights
  assert.ok(M.muxLedCurrents(pins(300e-6, { ca: true }), false).every(x => x === 0));
});

test('two digits selected at once share each segment current in proportion to their commons', () => {
  const p = new Array(12).fill(0);
  p[0] = 0.02; p[8] = -0.015; p[9] = -0.005;
  const led = M.muxLedCurrents(p, false);
  assert.ok(Math.abs(led[0] - 0.015) < 1e-12 && Math.abs(led[8] - 0.005) < 1e-12);
});

test('persistence: every digit of 1234 lights steadily at a quarter of the segment current', () => {
  const a = M.MuxAverager ? new M.MuxAverager() : null;
  let avg;
  // frames every 7 us of run time for 3 ms (the scan is 1 ms)
  const seen = [];
  for (let t = 0; t <= 3e-3; t += 7e-6) { avg = a.push(t, M.muxLedCurrents(pins(t), false)); if (t > 1.5e-3) seen.push(Float64Array.from(avg)); }
  assert.ok(Math.abs(a.win - 1e-3) < 0.05e-3, `window ${a.win}`);
  for (const s of seen) for (let k = 0; k < 4; k++) for (let j = 0; j < 8; j++) {
    const want = lit(k, j) ? I_SEG / 4 : 0;
    assert.ok(Math.abs(s[8 * k + j] - want) < 0.05 * I_SEG, `digit ${k + 1} segment ${j}: ${s[8 * k + j]} (want ${want})`);
  }
});

test('persistence with frames far apart in run time (171 us, more than a digit time) still steady within 30 %, every lit segment shown', () => {
  const a = new M.MuxAverager();
  let worst = 0;
  for (let t = 0; t <= 60e-3; t += 171e-6) {
    const avg = a.push(t, M.muxLedCurrents(pins(t), false));
    if (t < 10e-3) continue;
    for (let k = 0; k < 4; k++) for (let j = 0; j < 8; j++) if (lit(k, j)) worst = Math.max(worst, Math.abs(avg[8 * k + j] - I_SEG / 4) / (I_SEG / 4));
  }
  assert.ok(worst < 0.3, `worst ${worst}`);
});

test('a frame drawn again at the same time changes nothing, and time going back starts over', () => {
  const a = new M.MuxAverager();
  let last = 0;
  for (let t = 0; t <= 2e-3; t += 5e-6) { a.push(t, M.muxLedCurrents(pins(t), false)); last = t; }
  const before = Float64Array.from(a.avg);
  a.push(last, M.muxLedCurrents(pins(0), false));
  assert.deepEqual(Array.from(a.avg), Array.from(before));
  const back = a.push(0.1e-3, M.muxLedCurrents(pins(0.1e-3), false));
  assert.equal(back[0 * 8 + 1], I_SEG); // just digit 1 ("1": b and c) right after the restart
  assert.equal(back[1 * 8 + 0], 0);
});
