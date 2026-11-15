// B3-SLR (owner report, 0.8.0 F23): an Inspector slider's Min / Max and Log are the part's own and stay until the part is
// deleted. In the real window: move a DC source's Voltage slider, type a range into it and switch a resistor's Log off, then
// drag the slider, deselect and reselect, select another part and come back, run and stop the live view, undo both moves
// (the one made before the range too) and redo them, copy and paste, save and reopen the file, delete the part and place a
// new one. Each step reads the range from the fields on screen and from the part in the document. Screenshots:
// slider-range-*.png in the suite's shots folder.
import { check, DIVIDER, sleep } from './core.mjs';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const part = id => window.__bsState.C.doc.peek().parts.find(p => p.id === id) ?? null;
/** the range on screen for the field `label` of the selected part, and the part's stored ranges */
const read = (id, label) => {
  const q = s => document.querySelector(`input[aria-label="${s}"]`);
  const p = window.__bsState.C.doc.peek().parts.find(x => x.id === id);
  return { min: q(`${label} slider minimum`)?.value ?? null, max: q(`${label} slider maximum`)?.value ?? null, log: q(`${label} slider logarithmic`)?.checked ?? null,
    stored: p?.sliders ?? null, v: p?.p?.v ?? p?.p?.r ?? null };
};
const num = s => (s === null ? NaN : parseFloat(String(s).replace(/[^0-9eE+\-.]/g, '')));

check({ id: 'B3-SLR', tier: 'quick', prio: 'P1', family: 'b3-slr', timeout: 150000 }, async t => {
  const sel = async ids => { await t.ev(i => window.__bs.select(i), ids); await sleep(200); };
  const typeInto = async (aria, text) => {
    await t.ev(a => { const i = document.querySelector(`input[aria-label="${a}"]`); i.scrollIntoView({ block: 'center' }); i.focus(); i.select(); }, aria);
    await t.page.keyboard.type(text); await t.press('Enter'); await sleep(150);
  };
  const dragTo = async (f0, f1) => {
    const sl = await t.page.$('input[aria-label="Voltage slider"]');
    await sl.evaluate(e => e.scrollIntoView({ block: 'center' }));
    const box = await sl.boundingBox();
    await t.page.mouse.move(box.x + box.width * f0, box.y + box.height / 2); await t.page.mouse.down();
    await t.page.mouse.move(box.x + box.width * f1, box.y + box.height / 2, { steps: 8 }); await sleep(150);
    await t.page.mouse.up(); await sleep(300);
  };
  const doc = DIVIDER();
  await t.openDoc(doc); await sel(['V1']);
  const sh = async n => { try { await t.shot('slider-range-' + n); } catch { /* no shots folder */ } };
  // the range a DC source starts with, and a first move of the slider before any range is set (one undo step)
  const dflt = await t.ev(read, 'V1', 'Voltage');
  await sh('0-default');
  await dragTo(0.5, 0.55);
  const v0 = (await t.ev(part, 'V1')).p.v;
  // V1's Voltage slider: -10 V ... 30 V (the owner's numbers)
  await typeInto('Voltage slider minimum', '-10');
  await typeInto('Voltage slider maximum', '30');
  const want = r => r.stored?.v && r.stored.v.min === -10 && r.stored.v.max === 30 && num(r.min) === -10 && num(r.max) === 30;
  let r = await t.ev(read, 'V1', 'Voltage');
  t.sub('B3-SLR/set', want(r), JSON.stringify(r));
  await sh('1-set');
  // R1's Log off (its default range is logarithmic)
  await sel(['R1']);
  const r1a = await t.ev(read, 'R1', 'Resistance');
  if (r1a.log) { await t.ev(() => document.querySelector('input[aria-label="Resistance slider logarithmic"]').click()); await sleep(150); }
  const r1 = await t.ev(read, 'R1', 'Resistance');
  t.sub('B3-SLR/log-off', r1.log === false && r1.stored?.r?.log === false, JSON.stringify({ before: r1a, after: r1 }));
  const r1ok = r => r.log === false && r.stored?.r?.log === false;

  const steps = [];
  const look = async (name, id = 'V1') => {
    const a = await t.ev(read, id, 'Voltage');
    await sel(['R1']); const b = await t.ev(read, 'R1', 'Resistance'); await sel([id]);
    const a2 = await t.ev(read, id, 'Voltage');
    const ok = want(a) && want(a2) && r1ok(b);
    steps.push([name, ok]);
    t.sub('B3-SLR/' + name, ok, JSON.stringify({ v1: a, r1: { log: b.log, stored: b.stored } }));
    return a;
  };

  // drag the slider with the mouse
  await sel(['V1']);
  await dragTo(0.4, 0.75);
  const moved = await t.ev(read, 'V1', 'Voltage');
  t.sub('B3-SLR/drag-moves-value', moved.v !== 5 && moved.v > 10 && moved.v <= 30, `V1 = ${moved.v} V after a drag to 75 % of -10 ... 30 V`);
  await sh('2-dragged');
  await look('after-drag');
  // deselect and reselect
  await sel([]); await sel(['V1']);
  await look('reselect');
  // run and stop the live view
  await t.run('sim.toggle'); await sleep(1200); await t.run('sim.toggle'); await sleep(300);
  await look('run-stop');
  // Undo both moves (the one before the range was set too: before the fix the range was an undo step between them and
  // the second Undo took it), then Redo both
  const vDragged = (await t.ev(part, 'V1')).p.v;
  await t.run('edit.undo'); await sleep(250);
  const vu = (await t.ev(part, 'V1')).p.v;
  t.sub('B3-SLR/undo-takes-drag', vu === v0, `V1 = ${vu} V after Undo (dragged from ${v0} V to ${vDragged} V)`);
  await look('undo');
  await t.run('edit.undo'); await sleep(250);
  const vu2 = (await t.ev(part, 'V1')).p.v;
  t.sub('B3-SLR/undo-first-move', vu2 === 5, `V1 = ${vu2} V after the second Undo (5 V before any move)`);
  await look('undo-past-range');
  await t.run('edit.redo'); await t.run('edit.redo'); await sleep(250);
  t.sub('B3-SLR/redo-value', (await t.ev(part, 'V1')).p.v === vDragged, 'Redo twice did not bring the dragged value back');
  await look('redo');
  // copy and paste: the copy has the same ranges
  await sel(['V1']); await t.run('edit.copy'); await t.focusCanvas(); await sel(['V1']);
  const ids0 = await t.ev(() => window.__bsState.C.doc.peek().parts.map(p => p.id));
  await t.ev(() => window.__bsState.C.paste()); await sleep(300);
  const pasted = (await t.ev(() => window.__bsState.C.doc.peek().parts.map(p => p.id))).filter(i => !ids0.includes(i)).find(i => i.startsWith('V'));
  t.ok(pasted, 'Paste added no source');
  await sel([pasted]);
  const pr = await t.ev(read, pasted, 'Voltage');
  t.sub('B3-SLR/paste', want(pr), JSON.stringify({ id: pasted, ...pr }));
  await sh('3-pasted');
  // save and reopen
  if (t.hasDialogHook) {
    const f = t.scratchPath('b322s/slider-range.bsc');
    mkdirSync(path.dirname(f), { recursive: true }); t.rm(f); t.clearDialogQueue();
    t.answerDialog(f); await t.run('file.saveAs');
    t.ok(await t.until(() => t.fileExists(f), 6000), 'Save as wrote no file');
    const saved = JSON.parse(t.readText(f));
    t.sub('B3-SLR/in-file', saved.parts.find(p => p.id === 'V1')?.sliders?.v?.max === 30 && saved.parts.find(p => p.id === 'R1')?.sliders?.r?.log === false, JSON.stringify(saved.parts.map(p => [p.id, p.sliders])));
    await t.reset();
    t.answerDialog(f); await t.run('file.open');
    await t.until(async () => !!(await t.ev(part, 'V1')), 6000);
    await sel(['V1']);
    await look('reopen');
    await sh('4-reopened');
  } else t.sub('B3-SLR/reopen', true, 'needs the dialog hook', { skip: true });
  // delete it and place a new DC source: the defaults (-50 V ... 50 V)
  await sel(['V1']); await t.run('edit.delete'); await sleep(200);
  t.sub('B3-SLR/deleted', !(await t.ev(part, 'V1')), 'Delete left V1');
  const nid = await t.ev(() => { const { C } = window.__bsState; const before = C.doc.peek().parts.map(p => p.id); C.applyOps([{ op: 'add', part: { type: 'vdc', at: [-12, 2] } }]); return C.doc.peek().parts.map(p => p.id).find(i => !before.includes(i)); });
  await sel([nid]);
  const fresh = await t.ev(read, nid, 'Voltage');
  t.sub('B3-SLR/new-part-defaults', !fresh.stored && fresh.min === dflt.min && fresh.max === dflt.max && fresh.log === dflt.log, JSON.stringify({ id: nid, ...fresh, dflt }));
  await sh('5-new-part');
});
