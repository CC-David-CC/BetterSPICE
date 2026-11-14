// A power flag named after its voltage follows the voltage set in the Inspector, in the real exe: a +5V flag set to 10 V
// is "+10V" (drawn once), the Inspector stays on it, a slider drag is one undo step and keeps the flag selected (the
// panel is not remounted per name), and a VCC flag keeps its name with its value beside it.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --port <debug port> -- node tools/qa/power-flag-rename-exe.mjs [--shots DIR]
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { connect, sleep, root } from './real-exe-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : path.join(root, 'target', 'qa');
mkdirSync(shots, { recursive: true });
// what the canvas writes: every fillText, deduplicated by text and place (one entry per text drawn in one spot)
const { page, ev } = await connect({ onNewDoc: () => {
  window.__ft = new Map();
  for (const P of [CanvasRenderingContext2D.prototype, globalThis.OffscreenCanvasRenderingContext2D?.prototype].filter(Boolean)) {
    const f = P.fillText;
    P.fillText = function (s, x, y, ...r) {
      if (window.__ftOn) { const m = this.getTransform(); window.__ft.set(`${s}@${Math.round(m.a * x + m.c * y + m.e)},${Math.round(m.b * x + m.d * y + m.f)}`, { s: String(s), x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }); }
      return f.call(this, s, x, y, ...r);
    };
  }
} });
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
await sleep(1500);
const waitFor = async (fn, ms = 8000, ...a) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await ev(fn, ...a); if (v) return v; await sleep(100); } return v; };
// the texts with a V the canvas draws now, one entry per text and place (the circuits here hold one flag and a resistor,
// whose texts have no V; the base layer is drawn off screen, so places are compared with each other, not with the flag)
const texts = async () => {
  await ev(() => { window.__ft.clear(); window.__ftOn = true; window.__bsEditor.markDirty(); });
  await sleep(600);
  return ev(() => { window.__ftOn = false; return [...window.__ft.values()].map(t => t.s).filter(s => /V/.test(s)).sort(); });
};
const flags = () => ev(() => (window.__bsState.C.doc.peek().power || []).map(p => `${p.net}@${p.at.join(',')}=${p.v}`).join(' '));
const sel = () => ev(() => window.__bsState.C.selection.peek().join(' '));
const insp = () => ev(() => ({ name: document.querySelector('#pf-name')?.value ?? null, v: document.querySelector('#pf-v')?.value ?? null, range: document.querySelector('.ps-range')?.value ?? null }));
const open = power => ev(power => {
  const { C } = window.__bsState;
  C.openDoc({ bsc: 1, name: 'flags', sim: {}, labels: [], probes: [], wires: [], parts: [{ id: 'R1', type: 'res', pins: [[20, 10], [20, 14]], p: { r: 1000 } }, { id: 'G1', type: 'gnd', pins: [[20, 14]] }] });
  C.applyOps(power.map(p => ({ op: 'power', ...p })), 'user');
  window.__bsEditor.fit(false);
}, power);
const shotAround = async (name, at) => {
  const r = await ev(at => { const e = window.__bsEditor, b = e.canvas.getBoundingClientRect(); return [b.left + at[0] * 20 * e.scale + e.ox, b.top + at[1] * 20 * e.scale + e.oy]; }, at);
  await page.screenshot({ path: path.join(shots, name), clip: { x: Math.max(0, r[0] - 160), y: Math.max(0, r[1] - 120), width: 320, height: 200 } });
};
const shotInsp = async name => { const el = await page.$('.insp'); if (el) await el.screenshot({ path: path.join(shots, name) }); };

// 1. a +5V flag (placed like the Place tile does: the name gives 5 V) set to 10 V in the Inspector
await open([{ net: '+5V', at: [20, 10] }]);
await ev(() => window.__bs.select(['pw:+5V@20,10'])); await sleep(500);
check(await flags() === '+5V@20,10=5', 'the placed +5V flag drives 5 V', await flags());
check((await texts()).join(' ') === '+5V', 'the canvas draws +5V once (no 5 V beside it)', (await texts()).join(' '));
await shotAround('pf-5v-canvas.png', [20, 10]); await shotInsp('pf-5v-insp.png');
await page.click('#pf-v', { clickCount: 3 }); await page.keyboard.type('10'); await page.keyboard.press('Enter'); await sleep(600);
check(await flags() === '+10V@20,10=10', 'set to 10 V the flag is +10V with 10 V', await flags());
check(await sel() === 'pw:+10V@20,10', 'the flag stays selected under its new name', await sel());
const i1 = await insp();
check(i1.name === '+10V' && /^10/.test(i1.v ?? ''), 'the Inspector stays on the flag: name +10V, voltage 10', JSON.stringify(i1));
const t1 = await texts();
check(t1.join(' ') === '+10V', 'the canvas label is just +10V', t1.join(' '));
await shotAround('pf-10v-canvas.png', [20, 10]); await shotInsp('pf-10v-insp.png');
await ev(() => window.__bsState.C.undo()); await sleep(300);
check(await flags() === '+5V@20,10=5', 'one Undo gives +5V at 5 V back', await flags());

// 2. the slider: a drag renames step by step in one undo step and keeps the flag (and the slider) under the mouse
await open([{ net: '+5V', at: [20, 10] }]);
await ev(() => window.__bs.select(['pw:+5V@20,10'])); await sleep(500);
const rb = await ev(() => { const r = document.querySelector('.ps-range').getBoundingClientRect(); const i = document.querySelector('.ps-range'); return { x: r.left, y: r.top + r.height / 2, w: r.width, min: +i.min, max: +i.max }; });
const xOf = v => rb.x + 8 + (rb.w - 16) * (v - rb.min) / (rb.max - rb.min);
const canUndo0 = await ev(() => window.__bsState.C.canUndo.peek());
await page.mouse.move(xOf(5), rb.y); await page.mouse.down();
for (let k = 1; k <= 12; k++) { await page.mouse.move(xOf(5) + k * ((xOf(9) - xOf(5)) / 12), rb.y); await sleep(40); }
await page.mouse.up(); await sleep(500);
const fl = await flags(), m = /^(\S+)@20,10=(\S+)$/.exec(fl);
const vEnd = m ? Number(m[2]) : NaN;
check(!!m && Math.abs(vEnd - 9) < 0.4, 'the drag ends on the 9 V under the pointer (not stopped after the first step, not run away as the range grew)', fl);
check(!!m && m[1] === (vEnd < 0 ? '-' : '+') + String(+Math.abs(vEnd).toPrecision(4)) + 'V', 'the name says the voltage the drag ended on', fl);
check(await sel() === `pw:${m?.[1]}@20,10`, 'the flag is still selected after the drag', await sel());
const i2 = await insp();
check(i2.name === m?.[1], 'the Inspector shows the flag after the drag', JSON.stringify(i2));
await shotAround('pf-drag-canvas.png', [20, 10]); await shotInsp('pf-drag-insp.png');
await ev(() => window.__bsState.C.undo()); await sleep(300);
check(await flags() === '+5V@20,10=5' && await ev(() => window.__bsState.C.canUndo.peek()) === canUndo0, 'one Undo takes the whole drag back to +5V', await flags());

// 3. VCC with a voltage keeps its name and shows its value beside it
await open([{ net: 'VCC', at: [20, 10], v: 5 }]);
await ev(() => window.__bs.select(['pw:VCC@20,10'])); await sleep(500);
await page.click('#pf-v', { clickCount: 3 }); await page.keyboard.type('12'); await page.keyboard.press('Enter'); await sleep(600);
check(await flags() === 'VCC@20,10=12', 'VCC set to 12 V keeps its name', await flags());
const t3 = await texts();
check(t3.join(' ') === '+12V VCC', 'the canvas shows VCC with +12V beside it', t3.join(' '));
await shotAround('pf-vcc-canvas.png', [20, 10]); await shotInsp('pf-vcc-insp.png');

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
