// B3-17: drawing journeys with the real mouse and keyboard in the real webview: place every part of the Place menu (by its key
// where it has one, else by its command, then a click), draw wires with a drag, a junction, a label, a probe, ground, text,
// rotate, mirror, copy, paste, duplicate, undo, redo, delete, box select. Expected: the document holds exactly what was drawn.
import { check, blankDoc, sleep } from './core.mjs';

const TYPE = { 'place.res': 'res', 'place.cap': 'cap', 'place.ind': 'ind', 'place.diode': 'diode', 'place.led': 'led', 'place.npn': 'npn', 'place.pnp': 'pnp', 'place.nmos': 'nmos', 'place.pmos': 'pmos',
  'place.njf': 'njf', 'place.opamp': 'opamp', 'place.subckt': 'subckt', 'place.reg': 'reg', 'place.relay': 'relay', 'place.switch': 'switch', 'place.vdc': 'vdc', 'place.vsin': 'vsin', 'place.vpulse': 'vpulse',
  'place.wireseg': 'wireseg', 'place.relayLatch': 'relay_latch', 'place.fuse': 'fuse', 'place.idc': 'idc' };

const grid = (page, gx, gy) => page.evaluate((gx, gy) => { const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(); return [r.left + e.ox + gx * 20 * e.scale, r.top + e.oy + gy * 20 * e.scale]; }, gx, gy);
const parts = () => window.__bsState.C.doc.peek().parts.map(p => ({ id: p.id, type: p.type, variant: p.variant ?? null, pins: p.pins, rot: p.rot ?? 0, mirror: !!p.mirror }));

async function click(t, gx, gy, opts) { const [x, y] = await grid(t.page, gx, gy); await t.page.mouse.move(x, y); await t.page.mouse.click(x, y, opts); await sleep(50); }
async function drag(t, a, b, via) {
  const [x1, y1] = await grid(t.page, ...a), [x2, y2] = await grid(t.page, ...b);
  await t.page.mouse.move(x1, y1); await t.page.mouse.down();
  if (via) { const [xv, yv] = await grid(t.page, ...via); await t.page.mouse.move(xv, yv, { steps: 4 }); }
  await t.page.mouse.move(x2, y2, { steps: 6 }); await t.page.mouse.up(); await sleep(60);
}
const fresh = async t => { await t.reset(); await t.openDoc(blankDoc()); await t.ev(() => window.__bsEditor.fit?.(false)); await sleep(60); await t.focusCanvas(); await t.press('Escape'); };

check({ id: 'B3-17', tier: 'quick', prio: 'P0', family: 'b3-17', timeout: 300000 }, async t => {
  const cmds = await t.ev(() => window.__bs.commands());
  // 1. every Place command: command (or its key), then a click on the sheet
  const placers = cmds.filter(c => /^place\./.test(c.id));
  t.ok(placers.length >= 40, 'the Place menu has its commands', String(placers.length));
  for (const c of placers) {
    await fresh(t);
    await page_move(t, 14, 12);
    const key = c.hotkey ? c.hotkey.split(' / ')[0] : null;
    if (key) await t.press(key); else await t.run(c.id);
    await sleep(60);
    await page_move(t, 20, 12);
    await click(t, 20, 12);
    await sleep(80);
    const got = await t.ev(parts);
    await t.press('Escape');
    const want = TYPE[c.id] ?? c.id.replace(/^place\./, '').split('.')[0];
    const ok = got.length === 1 && (/^place\.tax\./.test(c.id) || got[0].type === want || got[0].type.startsWith(want));
    t.sub(`B3-17/place/${c.id}${key ? ' (' + key + ')' : ''}`, ok, got.length ? `placed ${got.map(g => g.type + (g.variant ? ':' + g.variant : '')).join(',')}, expected ${want}` : 'nothing was placed');
  }
  // 2. wires: drag from pin to pin, a T junction, a label, a probe, ground and text
  await fresh(t);
  await t.ev(() => window.__bsState.C.applyOps([
    { op: 'add', part: { id: 'R1', type: 'res', pins: [[10, 10], [14, 10]], p: { r: 1000 } } },
    { op: 'add', part: { id: 'R2', type: 'res', pins: [[22, 10], [26, 10]], p: { r: 1000 } } }]));
  await t.ev(() => window.__bsEditor.fit?.(false)); await sleep(100);
  // a drag from a pin in the select tool draws a wire (what a user does first)
  await drag(t, [14, 10], [22, 10]);
  let d = await t.docJson();
  t.sub('B3-17/wire-drag-pin-to-pin', d.wires.some(w => (w[0] === 14 && w[1] === 10 && w[2] === 22 && w[3] === 10) || (w[2] === 14 && w[3] === 10 && w[0] === 22 && w[1] === 10)), `wires ${JSON.stringify(d.wires)}`);
  // the wire tool: click to start on the middle of that wire (a T junction), click to bend or end, double-click ends
  await t.ev(() => window.__bs.run('tool.wire'));
  await click(t, 18, 10); await sleep(100); await page_move(t, 18, 13); await click(t, 18, 16, { clickCount: 2 }); await sleep(150);
  d = await t.docJson();
  t.sub('B3-17/wire-t-junction-splits', d.wires.length >= 3 || (d.junctions?.length ?? 0) >= 1, `wires ${JSON.stringify(d.wires)}, junctions ${d.junctions?.length ?? 0}`);
  await t.press('Escape');
  // label
  await t.ev(() => window.__bs.run('tool.label'));
  await click(t, 18, 16); await sleep(150);
  await t.page.keyboard.type('OUT'); await t.press('Enter'); await sleep(150); await t.press('Escape');
  d = await t.docJson();
  t.sub('B3-17/label', d.labels.some(l => l.name === 'OUT'), `labels ${JSON.stringify(d.labels)}`);
  // probe on a wire
  await t.ev(() => window.__bs.run('tool.probe'));
  await click(t, 16, 10); await sleep(120); await t.press('Escape');
  d = await t.docJson();
  t.sub('B3-17/probe', d.probes.length >= 1, `probes ${d.probes.length}`);
  // ground
  await t.ev(() => window.__bs.run('tool.gnd'));
  await click(t, 30, 18); await t.waitFor(() => window.__bsState.C.doc.peek().parts.some(p => p.type === 'gnd'), [], 2500); await t.press('Escape');
  d = await t.docJson();
  t.sub('B3-17/ground', d.parts.some(p => p.type === 'gnd'), `types ${d.parts.map(p => p.type).join(',')}`);
  // text
  await t.ev(() => window.__bs.run('tool.text'));
  await click(t, 30, 6); await sleep(150); await t.page.keyboard.type('Note one'); await t.press('Ctrl+Enter'); await sleep(150); await t.press('Escape');
  d = await t.docJson();
  t.sub('B3-17/text', (d.graphics ?? d.texts ?? []).some(g => JSON.stringify(g).includes('Note one')) || JSON.stringify(d).includes('Note one'), 'the text is not in the document');
  // 3. edit: select, rotate, mirror, copy, paste, duplicate, undo, redo, delete, box select
  await fresh(t);
  await t.ev(() => window.__bsState.C.applyOps([{ op: 'add', part: { id: 'R1', type: 'res', pins: [[10, 10], [14, 10]], p: { r: 1000 } } }]));
  await t.ev(() => window.__bsEditor.fit?.(false)); await sleep(100);
  await click(t, 12, 10);
  t.sub('B3-17/select-click', JSON.stringify(await t.ev(() => window.__bsState.C.selection.peek())).includes('R1'), 'a click did not select the resistor');
  const rot0 = (await t.ev(parts))[0];
  await t.press('Space'); await sleep(80);
  const rot1 = (await t.ev(parts))[0];
  t.sub('B3-17/rotate-space', JSON.stringify(rot1.pins) !== JSON.stringify(rot0.pins), `pins ${JSON.stringify(rot0.pins)} -> ${JSON.stringify(rot1.pins)}`);
  // mirror shows on a part that is not symmetric (a transistor)
  await t.ev(() => { window.__bsState.C.applyOps([{ op: 'add', part: { id: 'Q1', type: 'nmos', at: [30, 12] } }]); window.__bs.select(['Q1']); });
  await t.focusCanvas(); await t.ev(() => window.__bs.select(['Q1']));
  const q0 = (await t.ev(parts)).find(p => p.id === 'Q1');
  await t.press('Ctrl+E'); await sleep(80);
  const q1 = (await t.ev(parts)).find(p => p.id === 'Q1');
  t.sub('B3-17/mirror', JSON.stringify(q1.pins) !== JSON.stringify(q0.pins) || q1.mirror !== q0.mirror, `pins ${JSON.stringify(q0.pins)} -> ${JSON.stringify(q1.pins)}`);
  await t.ev(() => window.__bs.select(['R1']));
  const n0 = (await t.ev(parts)).length;
  await t.press('Ctrl+C'); await t.press('Ctrl+V'); await sleep(100); await click(t, 22, 16); await sleep(100); await t.press('Escape');
  t.sub('B3-17/copy-paste', (await t.ev(parts)).length === n0 + 1, `parts ${n0} -> ${(await t.ev(parts)).length}`);
  await t.ev(() => window.__bs.select(['R1'])); await t.press('Ctrl+D'); await sleep(120); await t.press('Escape');
  const nDup = (await t.ev(parts)).length;
  t.sub('B3-17/duplicate', nDup >= n0 + 2, `parts ${n0} -> ${nDup}`);
  await t.press('Ctrl+Z'); await sleep(100);
  const nUndo = (await t.ev(parts)).length;
  t.sub('B3-17/undo', nUndo < nDup, `parts ${nDup} -> ${nUndo}`);
  await t.press('Ctrl+Y'); await sleep(100);
  t.sub('B3-17/redo', (await t.ev(parts)).length === nDup, `parts ${nUndo} -> ${(await t.ev(parts)).length}`);
  await t.ev(() => window.__bs.select(['R1'])); await t.focusCanvas(); await t.ev(() => window.__bs.select(['R1']));
  await t.press('Delete'); await sleep(100);
  t.sub('B3-17/delete', !(await t.ev(parts)).some(p => p.id === 'R1'), 'R1 is still there');
  // box select: drag over empty sheet around the remaining parts
  const left = await t.ev(parts);
  await drag(t, [0, 0], [60, 40]); await sleep(100);
  const sel = await t.ev(() => JSON.stringify(window.__bsState.C.selection.peek()));
  t.sub('B3-17/box-select', left.every(p => sel.includes(p.id)) || !left.length, `selection ${sel}, parts ${left.map(p => p.id)}`);
});

async function page_move(t, gx, gy) { const [x, y] = await grid(t.page, gx, gy); await t.page.mouse.move(x, y); await sleep(30); }
