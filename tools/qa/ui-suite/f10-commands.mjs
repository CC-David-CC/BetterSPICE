// B3-10: command sweep. Every registered command is run once from a known state (the divider circuit, R1 selected, schematic
// view). Expected: no page error, no console error, no hang, and a visible effect (the UI state, the circuit, a dialog, a toast,
// the text on screen) or a disabled command with its hint. Commands that open a native file dialog or the network have their
// own families (B3-11, B3-28, B3-30) and are left out here.
import { check, DIVIDER, sleep } from './core.mjs';

const OWN_FAMILY = /^(file\.(open|save|saveAs|quit|import|exportNetlist|exportHtml|reportAll|report|close|new|restoreSession)|file\.recent|help\.(updates|patch|manual)|tools\.aiDemo|view\.followAI|palette|escape|examples\.open)/;

export const SNAP = () => {
  const { C, S } = window.__bsState, d = C.doc.peek();
  const text = document.body.innerText;
  let h = 0; for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return JSON.stringify({ ui: window.__bs.uiState(), parts: d.parts.map(p => [p.id, p.type, p.pins, p.p, p.rot, p.mirror]), wires: d.wires, labels: d.labels, probes: d.probes, sim: d.sim, an: d.analyses ?? null,
    dlg: !!document.querySelector('[role="dialog"]'), tabs: C.docs.peek().length, toast: document.querySelector('#toast')?.textContent ?? '', text: h, textLen: text.length,
    t: S.time.peek(), tool: C.tool.peek(), sel: window.__bsEditor.selection?.slice?.() ?? null, classes: document.body.className + document.querySelector('#app, .app')?.className });
};

check({ id: 'B3-10', tier: 'quick', prio: 'P0', family: 'b3-10', timeout: 240000 }, async t => {
  const cmds = await t.ev(() => window.__bs.commands());
  t.ok(cmds.length > 200, 'the registry lists the commands', String(cmds.length));
  const known = new Set(cmds.map(c => c.id));
  for (const need of ['file.save', 'edit.undo', 'sim.toggle', 'view.theme', 'help.about']) t.ok(known.has(need), `command ${need} exists`);
  const list = cmds.filter(c => !OWN_FAMILY.test(c.id));
  let skippedHere = 0;
  for (const c of cmds) if (OWN_FAMILY.test(c.id)) skippedHere++;
  const prep = async () => { await t.reset(); await t.openDoc(DIVIDER()); await t.ev(() => window.__bs.select(['R1'])); await t.ev(() => window.__bs.pause()); };
  const snap = () => t.ev(SNAP);
  for (const c of list) {
    await prep();
    const before = await snap();
    let ret, hung = false;
    try { ret = await Promise.race([t.ev(id => window.__bs.run(id), c.id), sleep(5000).then(() => { hung = true; })]); } catch (e) { t.sub(`B3-10/${c.id}`, false, 'threw: ' + String(e.message).slice(0, 140)); continue; }
    if (hung) { t.sub(`B3-10/${c.id}`, false, 'the call did not return in 5 s'); await sleep(200); continue; }
    // the effect may come a frame or two later: poll the snapshot for up to 600 ms
    const t0 = Date.now(); let after = before;
    for (;;) { after = await snap(); if (after !== before || Date.now() - t0 > 600) break; await sleep(40); }
    if (ret === false) {
      const hint = await t.toastText();
      t.sub(`B3-10/${c.id}`, true, hint ? `disabled here, says: ${hint.slice(0, 60)}` : 'disabled in this state');
    } else if (after === before) t.sub(`B3-10/${c.id}`, false, 'ran but nothing on screen or in the circuit changed');
    else t.sub(`B3-10/${c.id}`, true);
  }
  t.note(`${list.length} swept, ${skippedHere} left to the file families`);
});
