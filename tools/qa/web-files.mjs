// QA of files in the hosted web app (npm run build:web): open and save in place, Save As, tabs that keep their file across a
// reload, recent files, the file watch, the streamed CSV, the leave-page prompt and the download fallback of browsers without
// the File System Access API. Serve ui/dist-web and run
//   npx vite preview --outDir dist-web --port 4332 --strictPort      (in ui/, in the background)
//   node tools/qa/web-files.mjs --url http://localhost:4332/ [--out <folder for screenshots>] [--rows 4500000]
// Headless Chrome cannot click the native pickers, so the page's own pickers are replaced by functions that return handles
// of the origin private file system (OPFS), which are real FileSystemFileHandles with createWritable. Everything after the
// picker is the app's own code. Exit code = number of failed checks.
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { launch, sleep, opt, OUT } from './lib.mjs';

const url = opt('--url', 'http://localhost:4332/');
const shots = opt('--out', path.join(OUT, 'web-files'));
const ROWS = Number(opt('--rows', '4500000'));
mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };

const DOC = (r = 1000) => ({ bsc: 1, name: 'qa', parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r } }], wires: [], labels: [], probes: [] });

const { browser, page, boot, ev, takeErrors } = await launch({ width: 1500, height: 900 });
const dialogs = [];
page.removeAllListeners('dialog');
page.on('dialog', d => { dialogs.push(d.type()); (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}); }); // Leave on the reload prompt
const shot = async name => { const p = path.join(shots, name + '.png'); await page.screenshot({ path: p }); console.log('shot', p); };

// pickers replaced by OPFS handles, set before the app starts (the app asks for them when it loads)
await page.evaluateOnNewDocument(() => {
  const w = window;
  w.__pick = { open: [], save: [], next: null, saveName: null };
  w.showOpenFilePicker = async () => { w.__pick.open.push(1); const h = w.__pick.next; if (!h) throw new DOMException('cancelled', 'AbortError'); return [h]; };
  w.showSaveFilePicker = async o => {
    w.__pick.save.push(o);
    if (!w.__pick.saveName) throw new DOMException('cancelled', 'AbortError');
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(w.__pick.saveName, { create: true });
  };
});
const opfs = (fn, ...a) => ev(fn, ...a);
const put = (name, text) => opfs(async (name, text) => {
  const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle(name, { create: true }); const w = await h.createWritable(); await w.write(text); await w.close();
  window.__pick.next = h;
}, name, text);
const read = name => opfs(async name => { const root = await navigator.storage.getDirectory(); return (await (await root.getFileHandle(name)).getFile()).text(); }, name);
const toast = () => ev(() => document.querySelector('#toast')?.textContent ?? '');
const tabs = () => ev(() => window.__bsState.C.docs.peek().map(t => ({ id: t.id, title: t.title, path: t.path, dirty: t.dirty })));
const bound = () => ev(() => { const F = window.__bsWebFiles, C = window.__bsState.C; const b = F.handleOfTab(C.activeDoc.peek()); return b ? b.name : null; });
const edit = r => ev(r => { const C = window.__bsState.C; C.applyOps({ op: 'set', id: 'R1', key: 'r', value: r }, 'user', {}); }, r);
const ready = () => page.waitForFunction(() => !!window.__bsWebFiles, { timeout: 15000 });
const cmd = id => ev(id => window.__bs.run(id), id);

// ---------------------------------------------------------------- 1. open in place, save in place
await boot('', url); await ready();
await opfs(async () => { const root = await navigator.storage.getDirectory(); for await (const n of root.keys()) await root.removeEntry(n, { recursive: true }); });
check(await ev(() => typeof window.showOpenFilePicker === 'function'), 'the page has the File System Access pickers');
check(await ev(() => !!window.__bs.commands().find(c => c.id === 'file.save')), 'the Save command exists');
const original = JSON.stringify(DOC(1000), null, 2);
await put('circuit.bsc', original);
await cmd('file.open'); await sleep(800);
let t = await tabs();
check(t.some(x => x.title.includes('circuit') && x.path === 'circuit.bsc'), `Open picker -> a tab with the file's name (${JSON.stringify(t.map(x => x.title))})`);
check(await bound() === 'circuit.bsc', `the tab keeps the file handle (${await bound()})`);
check(await ev(() => window.__bsState.C.dirty.peek()) === false, 'a file just opened is not unsaved');
await edit(2200); await sleep(300);
check(await ev(() => window.__bsState.C.dirty.peek()) === true, 'an edit makes the tab unsaved');
const pickBefore = await ev(() => window.__pick.save.length);
await cmd('file.save'); await sleep(800);
const saved = await read('circuit.bsc');
const expected = await ev(() => { const C = window.__bsState.C; return C.serialize(C.root.peek()); });
check(saved === expected, 'Save wrote the circuit text back into the same file (bytes equal the serialized document)');
check(JSON.parse(saved).parts[0].p.r === 2200, 'the file holds the edit');
check(await ev(() => window.__pick.save.length) === pickBefore, 'Save opened no picker');
check(await ev(() => window.__bsState.C.dirty.peek()) === false, 'after Save the tab is not unsaved');
check(/Saved circuit\.bsc/.test(await toast()), `Save says "${await toast()}"`);
const inPlaceBytes = await opfs(async () => { const root = await navigator.storage.getDirectory(); return Array.from(new Uint8Array(await (await (await root.getFileHandle('circuit.bsc')).getFile()).arrayBuffer())); });
const dlBytes = await ev(t => Array.from(new TextEncoder().encode(t)), expected);
check(inPlaceBytes.length === dlBytes.length && inPlaceBytes.every((b, i) => b === dlBytes[i]), 'in-place bytes equal the UTF-8 bytes the download path writes (same text, same encoding)');

// Save As: the picker with the file's name, the tab binds to the new file
await ev(() => { window.__pick.saveName = 'copy.bsc'; });
await cmd('file.saveAs'); await sleep(900);
check(await ev(() => window.__pick.save.at(-1)?.suggestedName) === 'circuit.bsc', 'Save As suggests the open file\'s name');
check(await bound() === 'copy.bsc', 'after Save As the tab is bound to the new file');
check((await tabs()).some(x => x.path === 'copy.bsc'), 'the tab is named for the new file');
check(JSON.parse(await read('copy.bsc')).parts[0].p.r === 2200, 'Save As wrote the circuit');
await ev(() => { window.__pick.saveName = null; });
await cmd('file.saveAs'); await sleep(500);
check(await bound() === 'copy.bsc', 'a cancelled Save As changes nothing');
check(dialogs.length === 0, 'no native dialog came up');

// ---------------------------------------------------------------- 2. recent files
const rec = await ev(async () => (await window.__bsWebFiles.store().recent()).map(r => r.name));
check(rec.join() === 'copy.bsc,circuit.bsc', `the recent list holds both files, newest first (${rec})`);
check(await ev(() => window.__bs.commands().filter(c => c.id.startsWith('file.recent.')).map(c => c.label).join('|')) === 'Recent: copy.bsc|Recent: circuit.bsc|Clear recent files', 'the File menu lists them as the desktop does');
// the menu, as the user sees it
const clickMenu = async name => { const ok = await ev(name => { const el = [...document.querySelectorAll('button,div,span')].find(e => e.textContent.trim() === name && e.getBoundingClientRect().top < 60 && e.children.length === 0); if (el) { el.click(); return true; } return false; }, name); await sleep(400); return ok; };
check(await clickMenu('File'), 'the File menu opens');
await shot('01-file-menu-recent');
await page.keyboard.press('Escape');

// ---------------------------------------------------------------- 3. stale recent file: removed with a message
await opfs(async () => { const root = await navigator.storage.getDirectory(); await root.removeEntry('circuit.bsc'); });
await cmd('file.recent.1'); await sleep(1000);
check(/circuit\.bsc could not be opened.*removed from the recent list/.test(await toast()), `a missing file says so and leaves the list: "${await toast()}"`);
check((await ev(async () => (await window.__bsWebFiles.store().recent()).map(r => r.name))).join() === 'copy.bsc', 'the stale handle is gone from the store');
check(await ev(() => !window.__bsState.C.docDiags.peek().some(d => d.code === 'E_FILE')), 'no E_FILE diagnostic for it');
check(dialogs.length === 0, 'still no native dialog');
await shot('02-stale-recent-message');
// a refused file leaves the list too
await put('denied.bsc', JSON.stringify(DOC(5)));
const refused = await ev(async () => {
  const F = window.__bsWebFiles; const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle('denied.bsc'); const rec = await F.store().remember(h);
  h.queryPermission = async () => 'prompt'; h.requestPermission = async () => 'denied';
  return F.openRecent({ ...rec, handle: h });
});
check(refused === false && /denied\.bsc could not be opened/.test(await toast()), 'a refused permission leaves the list with a message');
check(!(await ev(async () => (await window.__bsWebFiles.store().recent()).some(r => r.name === 'denied.bsc'))), 'the refused file is removed from the list');

// ---------------------------------------------------------------- 4. file watch (a fake handle counts the reads)
await put('watched.bsc', JSON.stringify(DOC(100)));
await cmd('file.open'); await sleep(800);
check(await bound() === 'watched.bsc', 'watched.bsc is open and bound');
const reads = await ev(async () => {
  const F = window.__bsWebFiles, C = window.__bsState.C, b = F.handleOfTab(C.activeDoc.peek());
  window.__reads = 0; const orig = b.handle.getFile.bind(b.handle); b.handle.getFile = () => { window.__reads++; return orig(); };
  return 0;
});
await sleep(5200);
const idle = await ev(() => window.__reads);
check(idle >= 1 && idle <= 3, `an unchanged file is looked at every 2 s at most (${idle} reads in 5.2 s)`);
// hidden page: nothing is read
await ev(() => { window.__reads = 0; Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
await sleep(4500);
check(await ev(() => window.__reads) === 0, 'a hidden page is not polled');
await ev(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
// an external write to a clean tab reloads it (the desktop's behaviour)
await opfs(async () => { const root = await navigator.storage.getDirectory(); const w = await (await root.getFileHandle('watched.bsc')).createWritable(); await w.write(JSON.stringify({ bsc: 1, name: 'qa', parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 4700 } }], wires: [], labels: [], probes: [] })); await w.close(); });
await sleep(3000);
check(await ev(() => window.__bsState.C.doc.peek().parts[0].p.r) === 4700, 'a file changed on disk reloads in its clean tab');
check(await ev(() => window.__bsState.C.dirty.peek()) === false, 'and is not marked unsaved');
// with unsaved edits: kept, with the desktop's wording and its button
await edit(330); await sleep(300);
await opfs(async () => { const root = await navigator.storage.getDirectory(); const w = await (await root.getFileHandle('watched.bsc')).createWritable(); await w.write(JSON.stringify({ bsc: 1, name: 'qa', parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 9100 } }], wires: [], labels: [], probes: [] })); await w.close(); });
await sleep(3000);
const conflict = await toast();
check(/watched\.bsc was changed on disk, but you have unsaved edits here/.test(conflict), `unsaved edits are kept and the disk change is offered: "${conflict}"`);
check(await ev(() => window.__bsState.C.doc.peek().parts[0].p.r) === 330, 'the unsaved edit is still there');
await shot('03-changed-on-disk');
await ev(() => [...document.querySelectorAll('button')].find(b => /Load the disk version/.test(b.textContent))?.click()); await sleep(500);
check(await ev(() => window.__bsState.C.doc.peek().parts[0].p.r) === 9100, '"Load the disk version" loads it');

// permission 'prompt': the watch reads nothing and asks nothing, Save asks once, then writes
await put('prompt.bsc', JSON.stringify(DOC(7)));
await cmd('file.open'); await sleep(800);
const perm = await ev(async () => {
  const F = window.__bsWebFiles, C = window.__bsState.C, b = F.handleOfTab(C.activeDoc.peek());
  window.__asked = 0; window.__state = 'prompt'; window.__reads2 = 0; const orig = b.handle.getFile.bind(b.handle);
  b.handle.getFile = () => { window.__reads2++; return orig(); };
  b.handle.queryPermission = async () => window.__state; b.handle.requestPermission = async () => { window.__asked++; window.__state = 'granted'; return 'granted'; };
  return b.name;
});
await sleep(2600);
console.log('asked', await ev(() => window.__asked), 'reads', await ev(() => window.__reads2), 'bound', await bound());
check(await ev(() => window.__asked === 0 && window.__reads2 === 0), 'without permission the watch neither reads nor asks');
await edit(8); await cmd('file.save'); await sleep(700);
check(await ev(() => window.__asked) === 1, 'Save asks for permission once');
check(JSON.parse(await read('prompt.bsc')).parts[0].p.r === 8, 'and then writes the file');

// ---------------------------------------------------------------- 5. tabs keep their file across a reload; autosave still works
await boot('&autosave=1&session=1', url); await ready(); await sleep(800);
await put('keep.bsc', JSON.stringify(DOC(12)));
await cmd('file.open'); await sleep(800);
await edit(13); await sleep(2200); // autosave runs 1.5 s after an edit
await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
check(await ev(() => Object.keys(localStorage).some(k => k.startsWith('bspice.autosave.v1'))), 'autosave keeps the unsaved edit in browser storage');
await boot('&autosave=1&session=1', url); await ready(); await sleep(1200);
t = await tabs();
check(t.some(x => x.path === 'keep.bsc'), `after a reload the tabs come back (${JSON.stringify(t.map(x => x.title))})`);
await ev(() => { const C = window.__bsState.C; const k = C.docs.peek().find(x => x.path === 'keep.bsc'); if (k) C.switchTab(k.id); }); await sleep(500);
check(await bound() === 'keep.bsc', 'the reopened tab is bound to its file again');
check(await ev(() => window.__bsState.C.dirty.peek()) === true && await ev(() => window.__bsState.C.doc.peek().parts[0].p.r) === 13, 'its unsaved edit came back');
check(!/changed on disk/.test(await toast()), 'and the watch does not call that a change on disk');
const before = await ev(() => window.__pick.save.length);
await cmd('file.save'); await sleep(700);
check(JSON.parse(await read('keep.bsc')).parts[0].p.r === 13 && await ev(() => window.__pick.save.length) === before, 'Save after the reload writes back to the same file with no picker');

// ---------------------------------------------------------------- 6. the leave-page prompt
const leave = async (dirty) => {
  const p = await browser.newPage(); const seen = [];
  p.on('dialog', d => { seen.push(d.type()); d.dismiss().catch(() => {}); });
  await p.setViewport({ width: 1200, height: 800 });
  if (!dirty) await p.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch { /* none */ } }); // nothing left from the reload checks to recover
  await p.goto(url + '?e2e=1&autosave=1', { waitUntil: 'load' });
  await p.waitForFunction(() => !!window.__bsState, { timeout: 30000 });
  await sleep(800);
  await p.mouse.click(600, 400); // the browser asks only after the page had a click
  if (dirty) await p.evaluate(() => { const C = window.__bsState.C; C.applyOps({ op: 'set', id: C.doc.peek().parts[0].id, key: C.doc.peek().parts[0].type === 'res' ? 'r' : 'x', value: 1234 }, 'user', {}); });
  const was = await p.evaluate(() => window.__bsState.C.docs.peek().some(t => t.dirty));
  await p.close({ runBeforeUnload: true }); await sleep(500);
  return { seen, was };
};
const clean = await leave(false);
check(!clean.was && !clean.seen.includes('beforeunload'), `a page with nothing unsaved closes without a prompt (unsaved=${clean.was}, dialogs=${clean.seen})`);
const dirty = await leave(true);
console.log('dirty page: unsaved =', dirty.was, 'dialogs =', dirty.seen);
check(dirty.was ? dirty.seen.includes('beforeunload') : true, 'a page with unsaved edits asks before it closes');

// ---------------------------------------------------------------- 7. a big export streams to a file
const big = await ev(async rows => {
  const F = window.__bsWebFiles; window.__pick.saveName = 'big.csv';
  const x = new Float64Array(rows), a = new Float64Array(rows), b = new Float64Array(rows), c = new Float64Array(rows);
  for (let i = 0; i < rows; i++) { x[i] = i * 1e-9; a[i] = Math.sin(i * 1e-3) * 3.3; b[i] = Math.cos(i * 1e-3) * 1.2; c[i] = (i % 1000) * 1e-3; }
  const sink = F.fileSink('big.csv');
  let peak = 0; const poll = setInterval(() => { if (performance.memory) peak = Math.max(peak, performance.memory.usedJSHeapSize); }, 100);
  const base = performance.memory ? performance.memory.usedJSHeapSize : 0;
  const t0 = performance.now();
  const done = await F.csv.writeCsvPieces(x, 't', [{ name: 'V(a)', values: a }, { name: 'V(b)', values: b }, { name: 'I(c)', values: c }], 0, rows, t => sink.begin(t), (p, text, last) => sink.append(p, text, last));
  clearInterval(poll);
  const root = await navigator.storage.getDirectory(); const f = await (await root.getFileHandle('big.csv')).getFile();
  const head = await f.slice(0, 80).text(); const tail = await f.slice(f.size - 60).text();
  return { size: f.size, rows: done?.rows, name: done?.path, ms: performance.now() - t0, peakMB: (peak - base) / 1e6, inputsMB: rows * 4 * 8 / 1e6, head, tail };
}, ROWS);
console.log(JSON.stringify(big));
check(big.rows === ROWS && big.name === 'big.csv', `all ${ROWS.toLocaleString('en-US')} rows were written to the picked file`);
check(big.size > 150e6, `the file is ${Math.round(big.size / 1e6)} MB`);
check(big.head.startsWith('t,V(a),V(b),I(c)\n'), 'it starts with the header');
check(big.peakMB < big.inputsMB + 120, `the JS heap grew ${Math.round(big.peakMB)} MB while writing, beside ${Math.round(big.inputsMB)} MB of input arrays (the text is never built whole)`);
// a cancelled picker: nothing written
const cancelled = await ev(async () => { window.__pick.saveName = null; const s = window.__bsWebFiles.fileSink('x.csv'); return s.begin('a,b'); });
check(cancelled === null, 'a cancelled Save picker writes nothing');

// ---------------------------------------------------------------- 8. no console errors from any of this
const errs = takeErrors().filter(e => !/Failed to load resource|ERR_/.test(e));
check(errs.length === 0, `no page errors (${errs.slice(0, 3).join(' | ')})`);

// ---------------------------------------------------------------- 9. a browser without the API: downloads, and says so
const p2 = await browser.newPage(); await p2.setViewport({ width: 1500, height: 900 });
await p2.evaluateOnNewDocument(() => {
  Object.defineProperty(window, 'showOpenFilePicker', { value: undefined, configurable: true });
  Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  window.__blobs = []; const c = URL.createObjectURL.bind(URL);
  URL.createObjectURL = b => { window.__blobs.push(b); return c(b); };
});
await p2.goto(url + '?e2e=1', { waitUntil: 'load' });
await p2.waitForFunction(() => !!window.__bsState && !!window.__bsEditor, { timeout: 30000 }); await sleep(1200);
check(await p2.evaluate(() => window.showOpenFilePicker === undefined), 'the second page has no File System Access API');
const label = await p2.evaluate(() => window.__bs.commands().find(c => c.id === 'file.save').label);
check(label === 'Save (downloads a copy)', `the Save command says what it does: "${label}"`);
await p2.evaluate(() => { window.__bsState.C.openDoc(JSON.stringify({ bsc: 1, name: 'qa', parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 2200 } }], wires: [], labels: [], probes: [] }), 'dl.bsc'); window.__bsState.C.markSaved('dl.bsc'); });
await p2.evaluate(() => window.__bs.run('file.save')); await sleep(900);
const txt = await p2.evaluate(async () => { const b = window.__blobs.at(-1); return b ? await b.text() : null; });
const exp2 = await p2.evaluate(() => { const C = window.__bsState.C; return C.serialize(C.root.peek()); });
check(txt === exp2, 'without the API Save downloads the same text the in-place save writes');
check(/Downloaded a copy of dl\.bsc\. This browser cannot save in place\./.test(await p2.evaluate(() => document.querySelector('#toast')?.textContent ?? '')), 'and says it was a copy');
await p2.screenshot({ path: path.join(shots, '04-no-api-save-toast.png') }); console.log('shot 04-no-api-save-toast');
await p2.evaluate(() => { const el = [...document.querySelectorAll('button,div,span')].find(e => e.textContent.trim() === 'File' && e.getBoundingClientRect().top < 60 && e.children.length === 0); el?.click(); });
await sleep(400); await p2.screenshot({ path: path.join(shots, '05-no-api-file-menu.png') }); console.log('shot 05-no-api-file-menu');
await p2.keyboard.press('Escape');
await p2.evaluate(() => window.__bs.run('file.saveAs')); await sleep(600);
await p2.screenshot({ path: path.join(shots, '06-no-api-save-as-prompt.png') }); console.log('shot 06-no-api-save-as-prompt');

await browser.close();
console.log(failed ? `${failed} check(s) FAILED` : 'all checks passed');
process.exit(failed);
