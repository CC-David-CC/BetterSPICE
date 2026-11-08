// QA: editor correctness the other sweeps do not reach.
//   roundtrip  every example: open -> serialize -> reopen is identical (semantic) and serialize is stable (byte)
//   fuzz       random user edits (mouse + keys: place, wire, select, drag, rotate, mirror, delete, copy / paste,
//              duplicate, nudge, labels, probes) then undo everything: the document must equal the original exactly,
//              and redo everything must equal the edited document
//   ops        random applyOps batches (the API agents use) with the same undo / redo check
//   ctx        right-click menus on a part, a wire, a net label and empty canvas; every entry
//   empty      every Edit / View command on an empty document
//   node tools/qa/editor.mjs [--url …] [--only roundtrip,fuzz,ops,ctx,empty] [--seed 3] [--steps 60] [--rounds 6]
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, opt, root, localFile } from './lib.mjs';

const only = (opt('--only', '') || 'roundtrip,fuzz,ops,ctx,empty,big,panels').split(',');
let seed = Number(opt('--seed', 3));
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = a => a[Math.floor(rnd() * a.length)];
const STEPS = Number(opt('--steps', 60)), ROUNDS = Number(opt('--rounds', 6));

const { browser, page, boot, ev, shot, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
const out = {};
let fails = 0;
const report = (ok, what, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? '  — ' + detail : ''}`); };

const exampleFiles = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!e.name.startsWith('_')) walk(p); } else if (e.name.endsWith('.bsc')) exampleFiles.push(p); } };
walk(path.join(root, 'examples'));
exampleFiles.sort();

/* ------------------------------------------------------------ roundtrip */
if (only.includes('roundtrip')) {
  const bad = [];
  for (const f of exampleFiles) {
    const text = fs.readFileSync(f, 'utf8');
    const r = await ev(t => {
      const C = window.__bsState.C;
      if (!C.openDoc(t, 'rt.bsc')) return { err: C.docDiags.peek().map(d => d.message).join('; ') };
      const s1 = C.serialize();
      C.openDoc(s1, 'rt.bsc');
      const s2 = C.serialize();
      // semantic: every field of the original survives (normalisation may add defaults, never drop or change)
      const orig = JSON.parse(t), saved = JSON.parse(s1);
      const diffs = [];
      const cmp = (a, b, p) => {
        if (diffs.length > 5) return;
        if (a === null || typeof a !== 'object') { if (a !== b && !(typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-12 * Math.abs(a))) diffs.push(`${p}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`); return; }
        if (b === null || typeof b !== 'object') { diffs.push(`${p}: object -> ${JSON.stringify(b)}`); return; }
        if (Array.isArray(a) && (!Array.isArray(b) || a.length !== b.length)) { diffs.push(`${p}: length ${a.length} -> ${Array.isArray(b) ? b.length : typeof b}`); return; }
        for (const k of Object.keys(a)) cmp(a[k], b[k], p + '.' + k);
      };
      // wires are normalised on open (collinear pieces merged, split at T points): compare connectivity instead
      cmp({ ...orig, wires: undefined }, { ...saved, wires: undefined }, '');
      const nets = d => {
        const poi = new Map(), par = [];
        const id = p => { const k = p[0] + ',' + p[1]; if (!poi.has(k)) { poi.set(k, par.length); par.push(par.length); } return poi.get(k); };
        const find = i => (par[i] === i ? i : (par[i] = find(par[i])));
        const named = [];
        for (const p of d.parts || []) (p.pins || []).forEach((q, i) => named.push([p.id + '.' + i, id(q)]));
        for (const l of d.labels || []) named.push(['label ' + l.name + '@' + l.at, id(l.at)]);
        for (const w of d.wires || []) { id([w[0], w[1]]); id([w[2], w[3]]); }
        const pts = [...poi.keys()].map(k => k.split(',').map(Number));
        for (const w of d.wires || []) {
          const a = id([w[0], w[1]]);
          for (const q of pts) {
            const on = w[0] === w[2] ? q[0] === w[0] && q[1] >= Math.min(w[1], w[3]) && q[1] <= Math.max(w[1], w[3]) : w[1] === w[3] && q[1] === w[1] && q[0] >= Math.min(w[0], w[2]) && q[0] <= Math.max(w[0], w[2]);
            if (on) par[find(id(q))] = find(a);
          }
        }
        const groups = new Map();
        for (const [n, i] of named) { const r = find(i); groups.set(r, [...(groups.get(r) || []), n]); }
        return [...groups.values()].map(g => g.sort().join(' ')).sort().join('\n');
      };
      if (nets(orig) !== nets(saved)) diffs.push('connectivity changed');
      return { stable: s1 === s2, diffs };
    }, text);
    const rel = path.relative(path.join(root, 'examples'), f).replace(/\\/g, '/');
    if (r.err || !r.stable || r.diffs.length) bad.push({ ex: rel, ...r });
  }
  out.roundtrip = { n: exampleFiles.length, bad };
  report(!bad.length, `roundtrip ${exampleFiles.length} examples`, bad.slice(0, 4).map(b => `${b.ex}: ${b.err || (!b.stable ? 'unstable ' : '') + b.diffs.join(', ')}`).join(' | '));
}

/* ------------------------------------------------------------ helpers for UI driving */
const canvasBox = () => ev(() => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const g2s = (gx, gy) => ev((gx, gy) => { const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(); return [r.left + e.ox + gx * 20 * e.scale, r.top + e.oy + gy * 20 * e.scale]; }, gx, gy);
const docJson = () => ev(() => JSON.stringify(window.__bsState.C.root.peek()));
const focusCanvas = async () => { await ev(() => window.__bsEditor.canvas.focus()); };
const key = async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods.slice().reverse()) await page.keyboard.up(m); await sleep(30); };
const clickG = async (gx, gy, opts = {}) => { const [x, y] = await g2s(gx, gy); await page.mouse.click(x, y, opts); await sleep(40); };
const dragG = async (a, b) => {
  const [x0, y0] = await g2s(a[0], a[1]), [x1, y1] = await g2s(b[0], b[1]);
  await page.mouse.move(x0, y0); await page.mouse.down(); await sleep(20);
  for (let i = 1; i <= 4; i++) { await page.mouse.move(x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * i / 4); await sleep(15); }
  await page.mouse.up(); await sleep(50);
};

/* ------------------------------------------------------------ fuzz (UI) */
if (only.includes('fuzz')) {
  const results = [];
  const starts = ['basics/rc-charge.bsc', 'filters/active-high-pass.bsc', 'switching-converters/buck-constant-on-time.bsc', null, 'digital-and-mixed/' + (fs.readdirSync(path.join(root, 'examples/digital-and-mixed'))[0]), 'op-amp-circuits/' + fs.readdirSync(path.join(root, 'examples/op-amp-circuits'))[2]];
  for (let round = 0; round < ROUNDS; round++) {
    // --start <repo file>: fuzz that document instead (opened from its text, never saved), e.g. a big board
    const startFile = opt('--start', '');
    const start = startFile || starts[round % starts.length];
    const text = startFile ? fs.readFileSync(path.join(root, startFile), 'utf8') : null;
    await ev(async (f, text) => { window.__bsState.S.pause(); if (text) window.__bsState.C.openDoc(text, 'fuzz (read-only copy)'); else if (f) await window.__bs.openExamplePath(f); else window.__bsState.C.newDoc(); window.__bsState.C.tool.value = { kind: 'select' }; }, start, text);
    await sleep(400);
    await ev(() => window.__bsEditor.fit(false));
    await sleep(200);
    await focusCanvas();
    const before = await docJson();
    const log = [];
    const box = await canvasBox();
    const bounds = await ev(() => { const e = window.__bsEditor; return [Math.ceil(-e.ox / (20 * e.scale)) + 2, Math.ceil(-e.oy / (20 * e.scale)) + 2, Math.floor((e.w - e.ox) / (20 * e.scale)) - 2, Math.floor((e.h - e.oy) / (20 * e.scale)) - 2]; });
    const rg = () => [bounds[0] + Math.floor(rnd() * (bounds[2] - bounds[0])), bounds[1] + Math.floor(rnd() * (bounds[3] - bounds[1]))];
    const partPt = () => ev(() => { const d = window.__bsState.C.doc.peek(); const ps = d.parts.filter(p => p.pins?.length); if (!ps.length) return null; const p = ps[Math.floor(Math.random() * ps.length)]; const xs = p.pins.map(q => q[0]), ys = p.pins.map(q => q[1]); return { id: p.id, c: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], pin: p.pins[0] }; });
    let nUndo = 0;
    const countSteps = () => ev(() => window.__bsState.C.canUndo.peek());
    for (let s = 0; s < STEPS; s++) {
      const act = pick(['place', 'place', 'wire', 'wire', 'select-drag', 'rotate', 'mirror', 'delete', 'copy-paste', 'duplicate', 'nudge', 'label', 'probe', 'box-select', 'power', 'text', 'bus', 'global', 'rect', 'mirror-place']);
      const a = rg(), b = rg();
      log.push(act);
      try {
        switch (act) {
          case 'place': { await key(pick(['r', 'c', 'l', 'd', 'q', 'u', 'v', 'g', 'm', 's', 'i'])); if (rnd() < 0.4) await key('r'); if (rnd() < 0.2) await key('x'); await clickG(...a); await key('Escape'); break; }
          case 'wire': { await key('w'); await clickG(...a); await clickG(b[0], a[1] + (rnd() < 0.5 ? 0 : 3)); await clickG(b[0], a[1] + (rnd() < 0.5 ? 0 : 3)); await key('Escape'); await key('Escape'); break; }
          case 'select-drag': { const p = await partPt(); if (!p) break; await dragG(p.c, [p.c[0] + Math.round(rnd() * 6 - 3), p.c[1] + Math.round(rnd() * 6 - 3)]); break; }
          case 'rotate': case 'mirror': { const p = await partPt(); if (!p) break; await clickG(...p.c); await key(act === 'rotate' ? 'r' : 'e', ['Control'].concat(rnd() < 0.3 && act === 'rotate' ? ['Shift'] : [])); break; }
          case 'delete': { const p = await partPt(); if (!p) break; await clickG(...p.c); await key(rnd() < 0.5 ? 'Delete' : 'Backspace'); break; }
          case 'copy-paste': { const p = await partPt(); if (!p) break; await clickG(...p.c); await key('c', ['Control']); const [x, y] = await g2s(...b); await page.mouse.move(x, y); await key('v', ['Control']); await clickG(...b); await key('Escape'); break; }
          case 'duplicate': { const p = await partPt(); if (!p) break; await clickG(...p.c); await key('d', ['Control']); await key('Escape'); break; }
          case 'nudge': { const p = await partPt(); if (!p) break; await clickG(...p.c); await key(pick(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']), rnd() < 0.3 ? ['Shift'] : []); break; }
          case 'box-select': { await key('Escape'); await dragG(a, b); if (rnd() < 0.5) await key('Delete'); else { await key(pick(['ArrowLeft', 'ArrowDown'])); } break; }
          case 'label': { await key('n'); await clickG(...a); await sleep(80); const has = await ev(() => !!document.querySelector('.bs-inline input, input.bs-inline, .inline-edit input')); if (has) { await page.keyboard.type('N' + s); await key('Enter'); } await key('Escape'); break; }
          case 'probe': { const p = await partPt(); if (!p) break; await key('p'); await clickG(...p.pin); await key('Escape'); break; }
          case 'power': { await key('g', ['Shift']); await clickG(...a); await key('Escape'); break; }
          case 'bus': { await key('w', ['Shift']); await clickG(...a); await clickG(b[0], a[1]); await clickG(b[0], a[1]); await key('Escape'); await key('Escape'); break; }
          case 'global': { await key('n', ['Shift']); await clickG(...a); await sleep(80); if (await ev(() => document.activeElement?.tagName === 'INPUT')) { await page.keyboard.type('G' + s); await key('Enter'); } await key('Escape'); break; }
          case 'rect': { await key('r', ['Shift']); await clickG(...a); await clickG(...b); await key('Escape'); await key('Escape'); break; }
          case 'mirror-place': { await key('q'); await key('x'); await key('r'); await clickG(...a); await key('Escape'); break; }
          case 'text': { await key('t'); await clickG(...a); await sleep(80); const has = await ev(() => !!document.activeElement && document.activeElement.tagName === 'INPUT'); if (has) { await page.keyboard.type('note ' + s); await key('Enter'); } await key('Escape'); break; }
        }
      } catch (e) { log.push('error: ' + e.message); }
      // nothing may be left open that steals the keys
      await ev(() => { if (document.activeElement?.tagName === 'INPUT') document.activeElement.blur(); });
      await focusCanvas();
    }
    await key('Escape');
    const edited = await docJson();
    // undo everything through the real hotkey
    let guard = 0;
    while (await countSteps() && guard++ < 400) { await key('z', ['Control']); nUndo++; }
    const undone = await docJson();
    // redo everything
    let nRedo = 0;
    while (await ev(() => window.__bsState.C.canRedo.peek()) && nRedo < 400) { await key('y', ['Control']); nRedo++; }
    const redone = await docJson();
    const errs = takeErrors();
    const diag = await ev(() => window.__bsState.C.docDiags.peek().filter(d => d.code === 'E_OP').map(d => d.message));
    const ok = undone === before && redone === edited && !errs.length;
    if (!ok) fs.writeFileSync(path.join(root, 'target/qa', `fuzz-${round}.json`), JSON.stringify({ start, log, before: JSON.parse(before), undone: JSON.parse(undone), edited: JSON.parse(edited), redone: JSON.parse(redone) }, null, 1));
    results.push({ round, start, steps: log.length, nUndo, nRedo, changed: edited !== before, undoOk: undone === before, redoOk: redone === edited, errs, eop: diag });
    report(ok, `fuzz round ${round} (${start ?? 'empty'}): ${STEPS} edits, ${nUndo} undo, ${nRedo} redo`, ok ? '' : `undo ${undone === before} redo ${redone === edited} errors ${errs.slice(0, 3).join(' / ')}`);
  }
  out.fuzz = results;
}

/* ------------------------------------------------------------ ops fuzz (agent API) */
if (only.includes('ops')) {
  const r = await ev(async (n, seed0) => {
    let seed = seed0;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = a => a[Math.floor(rnd() * a.length)];
    const { C } = window.__bsState;
    await window.__bs.openExamplePath('basics/rc-charge.bsc');
    const before = JSON.stringify(C.root.peek());
    const types = ['res', 'cap', 'ind', 'diode', 'led', 'npn', 'pnp', 'nmos', 'opamp', 'vdc', 'vsin', 'idc', 'gnd', 'switch', 'relay', 'reg', 'fuse'];
    let applied = 0, rejected = 0, k = 0;
    const thrown = [];
    for (let i = 0; i < n; i++) {
      const d = C.doc.peek();
      const ids = d.parts.map(p => p.id);
      const someIds = () => ids.filter(() => rnd() < 0.3);
      const P = () => [Math.floor(rnd() * 60), Math.floor(rnd() * 40)];
      const op = pick([
        () => ({ op: 'add', part: { type: pick(types), at: P(), rot: Math.floor(rnd() * 4) } }),
        () => ({ op: 'wire', a: P(), b: P() }),
        () => ({ op: 'move', ids: someIds(), dx: Math.floor(rnd() * 7 - 3), dy: Math.floor(rnd() * 7 - 3) }),
        () => ({ op: 'rotate', ids: someIds(), dir: rnd() < 0.5 ? 1 : -1 }),
        () => ({ op: 'mirror', ids: someIds() }),
        () => ({ op: 'del', ids: someIds() }),
        () => ({ op: 'label', name: 'N' + (k++ % 7), at: P() }),
        () => ({ op: 'set', id: pick(ids.length ? ids : ['X']), key: pick(['r', 'c', 'v', 'id', 'model']), value: pick([1, 1000, 'R' + k++, 'foo', 2.2e-6]) }),
        () => ({ op: 'power', net: pick(['VCC', '5V', 'GND']), at: P(), style: pick(['bar', 'arrow', 'gnd']) }),
        () => ({ op: 'probe', probe: { label: 'P' + k++, kind: 'v', at: P() } }),
        () => ({ op: 'graphic', g: { kind: 'text', at: P(), text: 'hi' } }),
        () => ({ op: 'doc', key: 'name', value: 'renamed ' + k++ }),
      ])();
      try { const s = C.applyOps(rnd() < 0.2 ? [op, { op: 'wire', a: P(), b: P() }] : op, rnd() < 0.5 ? 'user' : 'ai:fuzz'); s ? applied++ : rejected++; }
      catch (e) { thrown.push(String(e)); }
    }
    const edited = JSON.stringify(C.root.peek());
    let u = 0; while (C.undo() && u < 1000) u++;
    const undone = JSON.stringify(C.root.peek());
    let rd = 0; while (C.redo() && rd < 1000) rd++;
    const redone = JSON.stringify(C.root.peek());
    return { applied, rejected, thrown: thrown.slice(0, 5), u, rd, undoOk: undone === before, redoOk: redone === edited, capped: applied > 300 };
  }, Number(opt('--ops', 250)), seed);
  out.ops = r;
  report(r.undoOk && r.redoOk && !r.thrown.length, `ops fuzz: ${r.applied} applied, ${r.rejected} rejected, ${r.u} undo, ${r.rd} redo`, `undo ${r.undoOk} redo ${r.redoOk}${r.capped ? ' (undo depth capped at 300)' : ''} ${r.thrown.join(' / ')}`);
}

/* ------------------------------------------------------------ context menus */
if (only.includes('ctx')) {
  const res = [];
  const menuItems = () => ev(() => [...document.querySelectorAll('[role="menu"] [role="menuitem"], .ctxmenu button, .bs-ctx button')].filter(b => b.getBoundingClientRect().width > 0).map(b => ({ t: b.textContent.trim(), dis: b.disabled || b.getAttribute('aria-disabled') === 'true' })));
  const targets = async () => ev(() => {
    const d = window.__bsState.C.doc.peek();
    const p = d.parts.find(x => x.pins.length > 2) ?? d.parts.find(x => x.type === 'res') ?? d.parts[0]; // asymmetric: mirror visibly changes it
    const w = d.wires.find(w => Math.abs(w[0] - w[2]) + Math.abs(w[1] - w[3]) >= 4) ?? d.wires[0];
    const l = d.labels[0];
    const xs = p.pins.map(q => q[0]), ys = p.pins.map(q => q[1]);
    return { part: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], wire: w ? [(w[0] + w[2]) / 2, (w[1] + w[3]) / 2] : null, label: l ? l.at : null, empty: [-30, -30] };
  });
  for (const kind of ['part', 'wire', 'label', 'empty']) {
    await ev(async () => { window.__bsState.S.pause(); await window.__bs.openExamplePath('filters/active-high-pass.bsc'); });
    await sleep(400); await ev(() => window.__bsEditor.fit(false)); await sleep(200);
    const t = await targets();
    if (!t[kind]) { res.push({ kind, skipped: true }); continue; }
    let pt = t[kind];
    if (kind === 'empty') { const e = await ev(() => { const e = window.__bsEditor; return [(-e.ox + 30) / (20 * e.scale), (-e.oy + 30) / (20 * e.scale)]; }); pt = e; }
    const [x, y] = await g2s(...pt);
    await page.mouse.click(x, y, { button: 'right' }); await sleep(250);
    const items = await menuItems();
    res.push({ kind, items });
    if (items.length) { await page.keyboard.press('Escape'); await sleep(120); const left = await ev(() => [...document.querySelectorAll('[role="menu"]')].filter(m => m.getBoundingClientRect().width > 0).length); report(!left, `ctx ${kind}: Escape closes the menu`); }
    // click every enabled entry, each on a fresh menu; everything must do something or stay harmless (no page errors)
    for (const it of items.filter(i => !i.dis)) {
      await ev(async () => { window.__bsState.S.pause(); await window.__bs.openExamplePath('filters/active-high-pass.bsc'); });
      await sleep(300); await ev(() => window.__bsEditor.fit(false)); await sleep(150);
      const [x2, y2] = await g2s(...pt);
      await page.mouse.click(x2, y2, { button: 'right' }); await sleep(200);
      const before = await ev(() => JSON.stringify([window.__bsState.C.root.peek(), window.__bsState.C.selection.peek(), window.__bsState.C.tool.peek(), window.__bs.uiState(), document.querySelector('.viewsw [aria-selected="true"]')?.textContent, [...document.querySelectorAll('[role=dialog]')].filter(e => e.getBoundingClientRect().width > 0).length, document.activeElement?.closest('.insp-fields') ? 'inspector field' : '', window.__bsState.C.netHighlight.peek(), window.__bsState.C.fitRequest.peek()]));
      const clicked = await ev(t => { const b = [...document.querySelectorAll('[role="menu"] [role="menuitem"], .ctxmenu button, .bs-ctx button')].find(x => x.textContent.trim() === t && x.getBoundingClientRect().width > 0); if (!b) return false; b.click(); return true; }, it.t);
      await sleep(350);
      const after = await ev(() => JSON.stringify([window.__bsState.C.root.peek(), window.__bsState.C.selection.peek(), window.__bsState.C.tool.peek(), window.__bs.uiState(), document.querySelector('.viewsw [aria-selected="true"]')?.textContent, [...document.querySelectorAll('[role=dialog]')].filter(e => e.getBoundingClientRect().width > 0).length, document.activeElement?.closest('.insp-fields') ? 'inspector field' : '', window.__bsState.C.netHighlight.peek(), window.__bsState.C.fitRequest.peek()]));
      const vis = await ev(() => [...document.querySelectorAll('[role="dialog"], .inline-edit, .bs-inline')].filter(e => e.getBoundingClientRect().width > 0).length);
      const errs = takeErrors();
      // Copy only fills the clipboard (no document, selection or view change to see; the paste checks cover it)
      it.effect = !clicked ? 'not found' : before !== after ? 'changed' : vis ? 'dialog' : /^Copy/.test(it.t) ? 'clipboard' : 'none';
      it.errs = errs;
      await page.keyboard.press('Escape'); await sleep(80);
      report(clicked && !errs.length && it.effect !== 'none', `ctx ${kind} / ${it.t}`, `${it.effect} ${errs.join(' / ')}`);
    }
    await page.keyboard.press('Escape');
  }
  out.ctx = res;
}

/* ------------------------------------------------------------ empty document */
if (only.includes('empty') || only.includes('big')) {
  // every menu command on an empty document and on a big board (local-tests.txt `big_board`, read from disk, never saved: Save / Save as
  // are skipped there); each must run without page errors, and File / Tools commands must show something
  const os = await import('node:os');
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-qa-dl-'));
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl }).catch(() => cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dl }));
  const big = localFile('big_board') ? fs.readFileSync(localFile('big_board'), 'utf8') : '';
  const cmds = await ev(() => window.__bs.commands().filter(c => /^(File|Edit|View|Simulate|Analysis|Tools|Help)$/.test(c.menu)).map(c => ({ id: c.id, menu: c.menu })));
  for (const which of ['empty', 'big'].filter(w => only.includes(w) && (w !== 'big' || big))) {
    const res = [];
    for (const { id, menu } of cmds) {
      if (which === 'big' && /^file.(save|saveAs)$/.test(id)) continue;
      if (/^file.(open|import)$|^file.recent/.test(id)) continue; // native file pickers
      await ev((which, big) => { window.__bsState.S.pause(); if (which === 'big') { window.__bsState.C.openDoc(big, 'big board (read-only QA copy)'); window.__bsState.C.select(window.__bsState.C.doc.peek().parts.slice(0, 5).map(p => p.id)); } else window.__bsState.C.newDoc(); }, which, which === 'big' ? big : null);
      const files0 = fs.readdirSync(dl).length;
      const before = await ev(() => JSON.stringify([window.__bs.uiState(), document.body.innerText.length]));
      let err = null;
      const t0 = Date.now();
      try { await ev(async id => { await window.__bs.run(id); }, id); } catch (e) { err = e.message; }
      await sleep(which === 'big' ? 700 : 300);
      const ms = Date.now() - t0;
      const errs = takeErrors();
      const vis = await ev(() => ({ toast: [...document.querySelectorAll('.toast, [role="alert"], [role="status"]')].map(t => t.textContent.trim()).filter(Boolean).slice(-2), dlg: [...document.querySelectorAll('[role="dialog"], [role="menu"]')].filter(d => d.getBoundingClientRect().width > 0).length }));
      const after = await ev(() => JSON.stringify([window.__bs.uiState(), document.body.innerText.length]));
      const downloaded = fs.readdirSync(dl).length > files0;
      const effect = vis.dlg ? 'dialog' : downloaded ? 'download' : vis.toast.length ? 'toast: ' + vis.toast.join(' | ').slice(0, 80) : before !== after ? 'changed' : 'none';
      res.push({ id, err, errs, effect, ms });
      const needEffect = /^(File|Tools|Help)$/.test(menu);
      report(!err && !errs.length && (!needEffect || effect !== 'none'), which + ' doc: ' + id, [effect, ms > 2000 ? ms + ' ms' : '', err, ...errs].filter(Boolean).join(' / '));
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
      await ev(() => { window.__bsState.S.pause(); });
    }
    out[which] = res;
  }
  fs.rmSync(dl, { recursive: true, force: true });
}

/* ------------------------------------------------------------ panels: overview minimap, split, dock tabs */
if (only.includes('panels') && localFile('big_board')) {
  const big = fs.readFileSync(localFile('big_board'), 'utf8');
  await boot();
  await ev(big => { window.__bsState.S.pause(); window.__bsState.C.openDoc(big, 'big board (read-only QA copy)'); }, big);
  await sleep(800);
  const mm = await ev(() => { const m = document.querySelector('.bs-minimap'); const r = m?.getBoundingClientRect(); return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; });
  report(!!mm, 'overview minimap shows by itself on a 341-part sheet');
  if (mm) {
    const v0 = await ev(() => JSON.stringify(window.__bsState.C.view.peek()));
    await page.mouse.click(mm.x + 15, mm.y + 15); await sleep(300);
    const v1 = await ev(() => JSON.stringify(window.__bsState.C.view.peek()));
    report(v0 !== v1, 'clicking the minimap moves the view');
    await page.mouse.move(mm.x + 20, mm.y + 20); await page.mouse.down();
    for (let i = 1; i <= 5; i++) { await page.mouse.move(mm.x + 20 + i * 20, mm.y + 20 + i * 15); await sleep(30); }
    await page.mouse.up(); await sleep(200);
    report(v1 !== await ev(() => JSON.stringify(window.__bsState.C.view.peek())), 'dragging in the minimap moves the view');
    await shot('qa-minimap-big');
  }
  // split view and back, dock tabs, with the big sheet open: no errors, canvas keeps a size
  for (const id of ['view.split', 'view.bode', 'view.fft', 'view.logic', 'view.diagnostics', 'view.activity', 'view.scope', 'view.analysis', 'view.schematic']) {
    await ev(async id => { await window.__bs.run(id); }, id); await sleep(350);
    const sz = await ev(() => { const c = window.__bsEditor?.canvas.getBoundingClientRect(); return c ? [Math.round(c.width), Math.round(c.height)] : null; });
    const errs = takeErrors();
    report(!errs.length, `big sheet: ${id}`, `canvas ${sz} ${errs.join(' / ')}`);
  }
  await ev(async () => { await window.__bs.openExamplePath('basics/rc-charge.bsc'); }); await sleep(500);
  const mstate = () => ev(() => { const m = document.querySelector('.bs-minimap'), t = document.querySelector('.bs-maptoggle'); return { map: !!m && m.getBoundingClientRect().width > 0, toggle: !!t && t.getBoundingClientRect().width > 0 }; });
  const s0 = await mstate();
  report(!s0.map && s0.toggle, 'small sheet: minimap hidden, Overview toggle offered', JSON.stringify(s0));
  await page.click('.bs-maptoggle').catch(() => {}); await sleep(300);
  const s1 = await mstate();
  report(s1.map && !s1.toggle, 'Overview shows the minimap', JSON.stringify(s1));
  await page.click('.bs-minimap .bar button').catch(() => {}); await sleep(300);
  const s2 = await mstate();
  report(!s2.map && s2.toggle, 'Hide hides it again', JSON.stringify(s2));
  takeErrors();
}

writeJson('editor', out);
console.log(`\n${fails} failure(s)`);
await browser.close();
process.exit(fails ? 1 : 0);
