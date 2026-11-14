// Hunt HA round 2: Space (rotate) and the editor's letter keys never reach the schematic while a control has the focus:
// every kind of control in the page (text, number, range, select, checkbox, button, the library search, menus, dialogs).
//   node tools/qa/ha-space-focus.mjs --url http://localhost:5391/
import { start, sleep } from './bi-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const B = await start({ query: '' });
const { ev, page } = B;
await B.open('ha-focus');
await B.add({ id: 'R1', type: 'res', pins: [[10, 10], [14, 10]], p: { r: 1000 } });
await B.add({ id: 'C1', type: 'cap', pins: [[20, 10], [24, 10]], p: { c: 1e-6 } });
await B.add({ id: 'V1', type: 'vdc', pins: [[30, 10], [30, 14]], p: { v: 5 } });
await B.fit();
await ev(() => window.__bsState.C.select(['R1']));
await sleep(500);
const snap = () => ev(() => JSON.stringify({ p: window.__bsState.C.doc.peek().parts.map(p => [p.id, p.pins, p.p]), t: window.__bsState.C.tool.peek().kind, u: window.__bsState.C.canUndo.peek() }));
const base = await snap();
const kinds = await ev(() => {
  const out = [];
  const seen = new Set();
  for (const el of document.querySelectorAll('input, select, textarea, button, [contenteditable=true], [role=button], [role=tab], summary')) {
    if (!el.offsetParent || el.closest('canvas')) continue;
    const key = el.tagName + ':' + (el.type || '') + ':' + (el.getAttribute('role') || '');
    if (seen.has(key)) continue; seen.add(key);
    el.setAttribute('data-ha', String(out.length)); out.push(key + ' ' + (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24));
  }
  return out;
});
console.log('controls', kinds.length);
for (let i = 0; i < kinds.length; i++) {
  const ok = await ev(i => { const el = document.querySelector(`[data-ha="${i}"]`); if (!el) return false; el.focus(); return document.activeElement === el; }, i);
  if (!ok) continue;
  // keys that act on the schematic if they leak: Space, Shift+Space, r, c, Delete (not in text), Ctrl+E
  for (const [k, mods] of [['Space', []], ['Space', ['Shift']], ['r', []], ['x', []], ['w', []]]) {
    for (const m of mods) await page.keyboard.down(m);
    await page.keyboard.press(k);
    for (const m of mods) await page.keyboard.up(m);
    await sleep(40);
  }
  await page.keyboard.press('Escape'); await sleep(40);
  const now = await snap();
  // a focused button / checkbox is pressed by Space and may do its own thing (that is the control's job): only a change of the
  // circuit's parts' pins or the tool means a leak; parameter edits come from the control itself
  const a = JSON.parse(base), b = JSON.parse(now);
  const pinsSame = JSON.stringify(a.p.map(x => x[1])) === JSON.stringify(b.p.map(x => x[1]));
  check(pinsSame && b.t === 'select', `focus on ${kinds[i]}: keys do not turn or place anything`, pinsSame ? 'tool ' + b.t : 'PINS CHANGED');
  if (!pinsSame || b.t !== 'select') { await B.ev(() => { window.__bsState.C.setTool('select'); }); }
  // restore
  await ev(base => { const C = window.__bsState.C; C.openDoc({ bsc: 1, name: 'ha-focus', sim: {}, parts: JSON.parse(base).p.map(([id, pins, p]) => ({ id, type: id[0] === 'R' ? 'res' : id[0] === 'C' ? 'cap' : 'vdc', pins, p })), wires: [], labels: [], probes: [] }); C.select(['R1']); }, base);
  await sleep(150);
  await B.fit();
  if (i > 40) break;
}
await B.browser?.close?.();
console.log(fails ? `${fails} FAIL` : 'ALL PASS'); process.exit(fails ? 1 : 0);
