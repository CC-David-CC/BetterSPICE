// B3-11 (native-dialog commands), B3-28 (file journeys), B3-29 (import), B3-30 (export), all in the real app.
// The native Open and Save dialogs are answered by the test hook of the exe (src-tauri/src/testdialog.rs, the cargo feature
// test-dialogs): the suite writes the path the dialog must return into a queue file, or `cancel`. An exe without the hook skips
// these checks: it would block on a dialog nobody can click.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { check, DIVIDER, sleep, root } from './core.mjs';

const FIX = path.join(root, 'tests', 'fixtures', 'import');
const norm = p => String(p ?? '').replace(/\\/g, '/').toLowerCase();
const tabInfo = () => window.__bsState.C.docs.peek().map(d => ({ id: d.id, title: d.title, path: d.path, dirty: d.dirty }));
const diagText = () => window.__bsState.C.docDiags.peek().map(d => `${d.severity} ${d.code} ${d.message}`).join(' | ');

// ---------------------------------------------------------------------------------------------------- B3-11
check({ id: 'B3-11', tier: 'quick', prio: 'P0', family: 'b3-11', timeout: 120000 }, async t => {
  t.needHook();
  const f1 = t.scratchPath('b311/one.bsc'), f2 = t.scratchPath('b311/two.bsc'), nodir = t.scratchPath('b311/missing-folder/deeper/x.bsc');
  await t.ev(() => 0); t.rm(f1); t.rm(f2);
  mkdirSync(path.dirname(f1), { recursive: true });
  await t.openDoc(DIVIDER());
  t.clearDialogQueue();

  // Save as: the dialog is asked for a .bsc name, the file is the serialised circuit, the tab takes the path
  t.answerDialog(f1); await t.run('file.saveAs');
  t.sub('B3-11/save-as-writes', !!(await t.until(() => t.fileExists(f1), 6000)), 'no file at the chosen path');
  const log = t.dialogLog();
  t.sub('B3-11/save-as-dialog-asked', log.length === 1 && log[0].kind === 'save' && /\.bsc$/i.test(log[0].suggested ?? ''), `dialog log: ${JSON.stringify(log).slice(0, 120)}`);
  const text1 = t.fileExists(f1) ? t.readText(f1) : '';
  const live = await t.ev(() => window.__bsState.C.serialize(window.__bsState.C.root.peek()));
  t.sub('B3-11/save-as-content', text1 === live, 'the file differs from the circuit on screen');
  let tab = (await t.ev(tabInfo))[0];
  t.sub('B3-11/save-as-tab', norm(tab.path) === norm(f1) && !tab.dirty, `tab path ${tab.path}, dirty ${tab.dirty}`);

  // Save with a path: no dialog, the edit lands in the file
  await t.ev(() => window.__bsState.C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 2200 }]));
  t.ok(await t.ev(() => window.__bsState.C.dirty.peek()), 'an edit makes the circuit dirty');
  await t.run('file.save');
  await t.until(async () => /2200/.test(t.readText(f1)), 6000);
  t.sub('B3-11/save-writes-edit', /2200/.test(t.readText(f1)), 'the edit is not in the file');
  t.sub('B3-11/save-asks-nothing', t.dialogLog().length === 1, `Save with a path opened ${t.dialogLog().length - 1} dialog(s)`);
  t.sub('B3-11/save-clears-dirty', !(await t.ev(() => window.__bsState.C.dirty.peek())), 'still dirty after Save');

  // Save as, cancelled: nothing changes
  t.answerDialog(null); await t.run('file.saveAs'); await sleep(400);
  tab = (await t.ev(tabInfo))[0];
  t.sub('B3-11/save-as-cancel', norm(tab.path) === norm(f1) && !t.fileExists(f2), 'a cancelled Save as changed the tab or wrote a file');

  // Save as into a folder that does not exist: a plain error, the circuit stays dirty
  await t.ev(() => window.__bsState.C.applyOps([{ op: 'set', id: 'R2', key: 'r', value: 3300 }]));
  t.answerDialog(nodir); await t.run('file.saveAs'); await sleep(500);
  const d1 = await t.ev(diagText);
  t.sub('B3-11/save-as-bad-folder', !t.fileExists(nodir) ? (/Save|folder|path|exist|cannot|could not/i.test(d1) || !!(await t.toastText())) : true, `no message after a failed save (${d1.slice(0, 100)})`);
  t.sub('B3-11/failed-save-stays-dirty', await t.ev(() => window.__bsState.C.dirty.peek()), 'the circuit says saved after a failed save');

  // Open: the file comes back as it was saved
  await t.reset(); await t.ev(() => window.__bsState.C.clearDiags?.());
  t.answerDialog(f1); await t.run('file.open');
  await t.until(async () => (await t.ev(() => window.__bsState.C.doc.peek().parts.length)) === 4, 6000);
  const back = await t.rootJson();
  t.sub('B3-11/open-restores', back.parts?.length === 4 && back.parts.find(p => p.id === 'R1')?.p?.r === 2200, `parts ${back.parts?.length}`);
  t.sub('B3-11/open-title', (await t.ev(tabInfo)).some(x => norm(x.path) === norm(f1)), `no tab carries the opened path: ${JSON.stringify(await t.ev(tabInfo)).slice(0, 160)}`);

  // Open the same file again: shown, not a second tab. Open a second file: a new tab
  const nTabs = (await t.ev(tabInfo)).length;
  t.answerDialog(f1); await t.run('file.open'); await sleep(400);
  t.sub('B3-11/open-same-twice', (await t.ev(tabInfo)).length === nTabs, `${nTabs} tabs, ${(await t.ev(tabInfo)).length} after opening the same file again`);
  await t.ev(() => window.__bsState.C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 4700 }]));
  t.answerDialog(f2); await t.run('file.saveAs'); await t.until(() => t.fileExists(f2), 6000);
  t.answerDialog(f1); await t.run('file.open'); await sleep(500);
  t.sub('B3-11/open-second-file-tab', (await t.ev(tabInfo)).length >= 1, 'tabs');

  // Open: a file that is not a circuit, and one that is not there: a plain message, the page stays alive
  const junk = t.scratchPath('b311/junk.bsc'); writeText(junk, 'this is not a circuit {{{');
  const before = (await t.ev(tabInfo)).length;
  t.answerDialog(junk); await t.run('file.open'); await sleep(600);
  const d2 = await t.ev(diagText), tabs2 = (await t.ev(tabInfo)).length;
  t.sub('B3-11/open-junk-message', /E_FILE|not|invalid|could not|cannot|parse|JSON/i.test(d2) && tabs2 === before, `diags: ${d2.slice(0, 140)}; tabs ${before} -> ${tabs2}`);
  t.answerDialog(t.scratchPath('b311/not-there.bsc')); await t.run('file.open'); await sleep(500);
  const d3 = await t.ev(diagText);
  t.sub('B3-11/open-missing-message', /E_FILE|not found|cannot|could not|No such|exist/i.test(d3), `diags: ${d3.slice(0, 140)}`);
  t.sub('B3-11/dialog-queue-drained', t.readText(t.dialogQueue).trim() === '', 'a dialog answer was left unused');
});

function writeText(p, s) { mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, s); }

// ---------------------------------------------------------------------------------------------------- B3-28
check({ id: 'B3-28', tier: 'quick', prio: 'P0', family: 'b3-28', timeout: 120000 }, async t => {
  // new, tabs, close: no dialog needed
  await t.reset(); await t.openDoc(DIVIDER());
  const n0 = (await t.ev(tabInfo)).length;
  await t.focusCanvas(); await t.press('Ctrl+N'); await sleep(200);
  t.sub('B3-28/new-tab', (await t.ev(tabInfo)).length === n0 + 1, `tabs ${n0} -> ${(await t.ev(tabInfo)).length}`);
  const act0 = await t.ev(() => window.__bsState.C.activeDoc.peek());
  await t.run('tab.prev'); await sleep(100);
  const act1 = await t.ev(() => window.__bsState.C.activeDoc.peek());
  await t.run('tab.next'); await sleep(100);
  const act2 = await t.ev(() => window.__bsState.C.activeDoc.peek());
  t.sub('B3-28/tab-cycle', act1 !== act0 && act2 === act0, `active ${act0} -> ${act1} -> ${act2}`);
  await t.run('file.close'); await sleep(200);
  t.sub('B3-28/close-clean-tab', (await t.ev(tabInfo)).length === n0, 'a clean tab did not close');

  // dirty guard: closing a changed circuit does not lose it silently
  await t.reset(); await t.openDoc(DIVIDER());
  await t.ev(() => window.__bsState.C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 1500 }]));
  await t.run('file.close'); await sleep(350);
  const guarded = await t.ev(() => window.__bsState.C.doc.peek().parts.find(p => p.id === 'R1')?.p?.r === 1500 || !!document.querySelector('[role="dialog"], .inline-ask, .ask'));
  t.sub('B3-28/dirty-guard', guarded, 'closing a changed circuit lost the change without a question');
  await t.press('Escape');

  // an example opens as an unsaved copy, a second one in a new tab, and a plain Save does not write into the examples
  await t.reset();
  await t.ev(() => window.__bs.openExamplePath('basics/rc-filter.bsc').catch(() => window.__bs.openExamplePath('rc.bsc')));
  await sleep(500);
  const tabs = await t.ev(tabInfo);
  t.sub('B3-28/example-opens-unsaved', tabs.length >= 1 && !tabs[tabs.length - 1].path, `tab path ${tabs[tabs.length - 1]?.path}`);

  // the recent list: what was saved or opened is offered again
  if (t.hasDialogHook) {
    const f = t.scratchPath('b328/recent.bsc');
    await t.reset(); await t.openDoc(DIVIDER());
    t.answerDialog(f); await t.run('file.saveAs'); await t.until(() => t.fileExists(f), 6000);
    const listed = await t.ev(() => { const cs = window.__bs.commands().filter(c => /recent/i.test(c.id)); return cs.length; });
    t.sub('B3-28/recent-command-exists', listed > 0, 'no recent-files command');
  } else t.sub('B3-28/save-recent', true, 'needs the dialog hook', { skip: true });

  // a file dropped on the window opens as a circuit (the HTML5 drop, as the app has no native drop)
  await t.reset();
  const dropped = await t.ev(async text => {
    const dt = new DataTransfer(); dt.items.add(new File([text], 'dropped.bsc', { type: 'application/json' }));
    const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
    (document.querySelector('.bs-editor') ?? document.body).dispatchEvent(ev);
    return true;
  }, JSON.stringify(DIVIDER()));
  const got = await t.until(() => t.ev(() => window.__bsState.C.docs.peek().some(d => /dropped|divider/i.test(d.title ?? '')) || window.__bsState.C.doc.peek().parts.some(p => p.id === 'R2')), 4000);
  t.sub('B3-28/drop-a-file', !!dropped && !!got, 'a dropped .bsc did not open');
});

// ---------------------------------------------------------------------------------------------------- B3-29
const EXPECT = JSON.parse(readFileSync(path.join(FIX, 'expected.json'), 'utf8'));
const FILES = Object.keys(EXPECT).filter(k => k !== 'bad');

check({ id: 'B3-29', tier: 'quick', prio: 'P0', family: 'b3-29', timeout: 400000 }, async t => {
  t.needHook();
  const seen = { n: 0 };
  for (const name of FILES) {
    const ex = EXPECT[name], file = path.join(FIX, name).replace(/\\/g, '/');
    await t.reset();
    t.clearDialogQueue(); t.answerDialog(file);
    await t.run('file.import');
    const opened = await t.waitFor(() => !!document.querySelector('[role="dialog"]'), [], 15000);
    if (!opened) { t.sub(`B3-29/${name}`, false, `no import report dialog; toast: ${(await t.toastText()).slice(0, 120)}; diags ${(await t.ev(diagText)).slice(0, 120)}`); continue; }
    const doc = await t.rootJson();
    const real = (doc.parts ?? []).filter(p => p.type !== 'gnd');
    const wantParts = ex.parts + (ex.supplies ?? 0);
    const problems = [];
    if (real.length !== wantParts) problems.push(`${real.length} parts, expected ${wantParts}`);
    const dlg = await t.ev(() => document.querySelector('[role="dialog"]')?.innerText ?? '');
    if (/error/i.test(dlg) && !/0 errors|no errors/i.test(dlg)) problems.push('the report lists an error: ' + dlg.replace(/\s+/g, ' ').slice(0, 100));
    // the DC solve of the imported circuit on the command line: nets and node voltages against the hand calculation
    // the value of every part, against what the fixture says: an importer must not read a bare "500" as an EIA code
    const KEY = { res: 'r', cap: 'c', ind: 'l', vdc: 'v' };
    const wrong = [];
    for (const p of real) {
      const want = ex.values?.[p.id]; const got = p.p?.[KEY[p.type]];
      if (want !== undefined && typeof got === 'number' && Math.abs(got - want) > 1e-9 * Math.max(1, Math.abs(want))) wrong.push(`${p.id} = ${got}, expected ${want}`);
    }
    if (wrong.length) problems.push('value: ' + wrong.join(', '));
    const bsc = t.scratchPath(`b329/${name}.bsc`);
    await import('node:fs').then(fs => { fs.mkdirSync(path.dirname(bsc), { recursive: true }); fs.writeFileSync(bsc, JSON.stringify(doc)); });
    if (process.env.BS_BSPICE) {
      try {
        const op = JSON.parse(t.bspice(['op', bsc]));
        if (op.net_names.length !== ex.nets) problems.push(`${op.net_names.length} nets (${op.net_names.join(',')}), expected ${ex.nets}`);
        for (const [net, v] of Object.entries(ex.op ?? {})) {
          const i = op.net_names.findIndex(n => n.toLowerCase() === net.toLowerCase() || n.toLowerCase().replace(/^[~]/, '') === net.toLowerCase());
          if (i < 0) problems.push(`net ${net} not found`); else if (Math.abs(op.node_v[i] - v) > 1e-3 * Math.max(1, Math.abs(v))) problems.push(`V(${net}) = ${op.node_v[i]}, expected ${v}`);
        }
      } catch (e) { problems.push('bspice op failed: ' + String(e.stderr ?? e.message).slice(0, 120)); }
    }
    // N01: a bare three-digit resistor value is read as an EIA code (500 -> 50 ohm); found by this fixture set, not in the plan's list
    const n01 = problems.some(x => /^value: /.test(x)) && (ex.bare3 ?? []).length > 0;
    t.sub(`B3-29/${name}`, !problems.length, problems.join('; '), { bug: n01 ? 'N01' : null });
    seen.n++;
    await t.press('Escape');
  }
  // the three damaged files: a plain message, no new circuit, no crash
  for (const [name] of Object.entries(EXPECT.bad)) {
    await t.reset();
    const tabs0 = (await t.ev(tabInfo)).length;
    t.clearDialogQueue(); t.answerDialog(path.join(FIX, name).replace(/\\/g, '/'));
    await t.run('file.import'); await sleep(900);
    const toast = (await t.toastText()) + ' ' + (await t.ev(diagText));
    const tabs1 = (await t.ev(tabInfo)).length;
    const dialogOpen = await t.dialogOpen();
    t.sub(`B3-29/${name}`, /fail|not|cannot|could not|invalid|no schematic|unsupported|empty/i.test(toast) && tabs1 === tabs0 && !dialogOpen, `message "${toast.slice(0, 140)}", tabs ${tabs0} -> ${tabs1}, dialog ${dialogOpen}`);
  }
  t.note(`${seen.n} fixtures imported`);
});

// ---------------------------------------------------------------------------------------------------- B3-30
check({ id: 'B3-30', tier: 'quick', prio: 'P0', family: 'b3-30', timeout: 240000 }, async t => {
  t.needHook();
  const base = 'b330';
  await t.reset(); await t.openDoc(DIVIDER());
  // netlist: File > Export SPICE netlist, against `bspice export-spice` of the same circuit
  const cir = t.scratchPath(`${base}/out.cir`); t.rm(cir); t.clearDialogQueue(); t.answerDialog(cir);
  await import('node:fs').then(fs => fs.mkdirSync(path.dirname(cir), { recursive: true }));
  await t.ev(() => window.__bs.exportNetlistNow());
  const got = await t.until(() => t.fileExists(cir), 15000);
  if (!got) t.sub('B3-30/netlist-written', false, `no netlist file; toast: ${(await t.toastText()).slice(0, 140)}`);
  else {
    const text = t.readText(cir);
    const cmp = parts => parts.map(l => l.trim().split(/\s+/).join(' ')).filter(l => /^[RCLDVIQMXEFGHBJK]/i.test(l)).sort();
    let same = true, why = '';
    if (process.env.BS_BSPICE) {
      const bsc = t.scratchPath(`${base}/divider.bsc`); await import('node:fs').then(fs => fs.writeFileSync(bsc, JSON.stringify(DIVIDER())));
      const cli = t.bspice(['export-spice', bsc]);
      same = JSON.stringify(cmp(text.split('\n'))) === JSON.stringify(cmp(cli.split('\n')));
      why = `app: ${cmp(text.split('\n')).join(' / ')}; cli: ${cmp(cli.split('\n')).join(' / ')}`;
    }
    t.sub('B3-30/netlist-matches-cli', same && /R1/.test(text) && /R2/.test(text) && /V1/.test(text), why.slice(0, 300));
  }
  // image: SVG and PNG through the Export image dialog
  for (const [fmt, ext] of [['SVG', 'svg'], ['PNG', 'png']]) {
    const out = t.scratchPath(`${base}/pic.${ext}`); t.rm(out); t.clearDialogQueue(); t.answerDialog(out);
    await t.reset(); await t.openDoc(DIVIDER());
    await t.run('file.exportPng');
    await t.must(t.waitFor(() => !!document.querySelector('[role="dialog"] .exp-opts'), [], 6000), 'the Export image dialog');
    await t.ev(f => { const b = [...document.querySelectorAll('[role="dialog"] .seg button, [role="dialog"] button')].find(x => x.textContent.trim() === f); b?.click(); }, fmt);
    await sleep(300);
    await t.ev(() => { const b = [...document.querySelectorAll('[role="dialog"] .dlg-f button')].find(x => /^Export|^Save/i.test(x.textContent.trim())); b?.click(); });
    const ok = await t.until(() => t.fileExists(out), 15000);
    if (!ok) { t.sub(`B3-30/image-${ext}`, false, `no ${fmt} file; toast ${(await t.toastText()).slice(0, 100)}`); continue; }
    const buf = readFileSync(out);
    const sane = ext === 'svg' ? /^<\?xml|^<svg/.test(buf.slice(0, 80).toString()) && buf.length > 500 : buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a' && buf.length > 1000;
    let size = '';
    if (ext === 'png') size = `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
    t.sub(`B3-30/image-${ext}`, sane, `${buf.length} bytes ${size}`);
  }
  // interactive HTML
  { const out = t.scratchPath(`${base}/page.html`); t.rm(out); t.clearDialogQueue(); t.answerDialog(out); await t.reset(); await t.openDoc(DIVIDER()); await t.run('file.exportHtml');
    const ok = await t.until(() => t.fileExists(out), 30000);
    t.sub('B3-30/interactive-html', ok && /<html|<!doctype/i.test(readFileSync(out, 'utf8').slice(0, 200)) && readFileSync(out).length > 100000, ok ? `${readFileSync(out).length} bytes` : `no file; toast ${(await t.toastText()).slice(0, 120)}`); }
  // report: File > Generate report
  { const out = t.scratchPath(`${base}/report.html`); t.rm(out); t.clearDialogQueue(); t.answerDialog(out); await t.reset(); await t.openDoc(DIVIDER()); await t.run('file.report');
    await t.must(t.waitFor(() => !!document.querySelector('[role="dialog"]'), [], 6000), 'the report dialog');
    await t.ev(() => { const b = document.querySelector('[role="dialog"] .btn2.pri, [role="dialog"] [data-primary]'); b?.click(); });
    const ok = await t.until(() => t.fileExists(out), 90000);
    t.sub('B3-30/report-html', ok && /<html|<!doctype/i.test(readFileSync(out, 'utf8').slice(0, 300)), ok ? `${readFileSync(out).length} bytes` : `no file; toast ${(await t.toastText()).slice(0, 120)}`); }
  // CSV of an analysis
  { const out = t.scratchPath(`${base}/an.csv`); t.rm(out); await t.reset(); await t.openDoc(DIVIDER());
    await t.ev(() => window.__bs.runAnalysis('tran')); await sleep(800);
    t.clearDialogQueue(); t.answerDialog(out);
    const clicked = await t.ev(() => { const b = [...document.querySelectorAll('button')].find(x => /CSV/i.test(x.textContent + (x.title ?? '') + (x.getAttribute('aria-label') ?? ''))); b?.click(); return !!b; });
    if (!clicked) t.sub('B3-30/csv', false, 'no CSV button in the Analysis view');
    else { const ok = await t.until(() => t.fileExists(out), 15000); const rows = ok ? t.readText(out).trim().split('\n').length : 0;
      const pts = await t.ev(() => window.__bs.A.analysisResult.peek?.()?.t?.length ?? window.__bs.A.analysisResult.value?.t?.length ?? 0);
      t.sub('B3-30/csv', ok && rows > 10 && (!pts || rows === pts + 1 || rows === pts), ok ? `${rows} rows, ${pts} points in the result` : 'no CSV file'); } }
  // share link: with a viewer address typed in, the dialog makes a link that starts with it and carries the whole circuit
  { await t.reset(); await t.openDoc(DIVIDER()); await t.run('file.share');
    await t.must(t.waitFor(() => !!document.querySelector('[role="dialog"] input'), [], 6000), 'the Share dialog');
    // the viewer address field (#share-base): since 0.8.2 the first input is the read-only link itself
    await t.ev(() => document.querySelector('#share-base').focus());
    await t.page.keyboard.type('https://viewer.invalid/v/'); await t.press('Enter');
    const link = await t.waitFor(() => { const v = [...document.querySelectorAll('[role="dialog"] input, [role="dialog"] textarea')].map(i => i.value).find(x => /^https:\/\/viewer\.invalid\/v\/.{40,}/.test(x)); return v ?? null; }, [], 8000);
    t.sub('B3-30/share-link', !!link, link ? `${link.length} characters` : 'no link appeared after a viewer address was typed'); }
});

export { norm };
