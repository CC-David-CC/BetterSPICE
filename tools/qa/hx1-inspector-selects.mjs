// Hunt HX1-3: the function generators' Levels and the battery's Chemistry in the Inspector show their whole choice (they
// were cut to "Centred on 0 (±" and "None (fixed volta"), and the current generator names its amplitude Ipp, not Vpp.
//   node tools/qa/hx1-inspector-selects.mjs --url http://localhost:4401/   (exit 1 on a failure)
import { launch, sleep } from './lib.mjs';

const { browser, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
await boot();
const cases = [
  { type: 'ifunc', pins: [[20, 8], [20, 12]], p: { freq: 1000, ipp: 2e-3, levels: 'centred' }, sel: '#fg-levels', unit: 'Ipp' },
  { type: 'vfunc', pins: [[20, 8], [20, 12]], p: { freq: 1000, vpp: 5, levels: 'centred' }, sel: '#fg-levels', unit: 'Vpp' },
  { type: 'battery', pins: [[20, 8], [20, 12]], p: { capacity_ah: 2, cells: 1, soc: 0.8 }, sel: '#fg-chem' },
];
let bad = 0;
for (const c of cases) {
  const d = { bsc: 1, name: 't', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [{ id: 'X1', type: c.type, pins: c.pins, p: c.p }], wires: [], labels: [], probes: [] };
  await ev(d => { window.__bs.openDocJson(d, 't.bsc'); window.__bs.pause(); }, d);
  await sleep(300);
  await ev(() => window.__bs.select(['X1']));
  await sleep(600);
  const r = await ev(sel => {
    const s = document.querySelector(sel);
    if (!s) return null;
    const cs = getComputedStyle(s), ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    // the text of the option shown, against the room inside the box (padding and the arrow taken off)
    const text = s.options[s.selectedIndex]?.text ?? '';
    const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18;
    return { text, need: Math.ceil(ctx.measureText(text).width), room: Math.floor(room), opts: [...s.options].map(o => o.text) };
  }, c.sel);
  const why = [];
  if (!r) why.push('no ' + c.sel);
  else {
    if (r.need > r.room) why.push(`"${r.text}" needs ${r.need} px, the box has ${r.room} px`);
    if (c.unit && !r.opts.slice(0, 2).every(o => o.includes(c.unit))) why.push(`options ${JSON.stringify(r.opts)} do not say ${c.unit}`);
  }
  if (why.length) bad++;
  console.log(`${why.length ? 'FAIL' : 'ok  '} ${c.type} ${c.sel} ${JSON.stringify(r)} ${why.join('; ')}`);
}
if (errors.length) { bad++; console.log('page errors:', errors); }
await browser.close();
process.exit(bad ? 1 : 0);
