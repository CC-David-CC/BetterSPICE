// HX4-15: the open file deleted (or moved away) on disk while the desktop app has it open. Before, nothing was said: the tab
// still looked saved and the user found out only when the file was gone. Now a warning says so, the circuit stays open and is
// marked unsaved, and Save writes it back to the same path. Also: deleted with unsaved edits, and a delete followed at once by
// a new file of the same name (an editor's "save by replace") says nothing.
//
//   python tools/qa/real-exe.py --exe <harness cg-app.exe> --scratch <dir> --identifier <id> --port <port> \
//     --env BSPICE_TEST_DIALOG_FILE=<dir>/q.txt -- node tools/qa/hx4-deleted-open-file-exe.mjs
import { connect, sleep } from './real-exe-lib.mjs';
import { writeFileSync, readFileSync, existsSync, mkdirSync, rmSync, renameSync } from 'node:fs';

const S = process.env.BS_SCRATCH;
const Q = process.env.BSPICE_TEST_DIALOG_FILE || S + '/q.txt';
const D = S + '/hx4-deleted';
rmSync(D, { recursive: true, force: true }); mkdirSync(D, { recursive: true });
let bad = 0;
const check = (ok, m) => { console.log((ok ? 'PASS  ' : 'FAIL  ') + m); if (!ok) bad++; };
const { browser, page, ev, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 }); await sleep(2000);
const st = () => ev(() => { const C = window.__bsState.C; return { path: C.filePath.peek(), dirty: C.dirty.peek(), parts: C.doc.peek().parts.length, toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()).filter(Boolean) }; });
// dismissed by a click, as a user does (a toast only removed from the page stays in the app's list, and the same text again
// just restarts that one)
const clearToasts = async () => { await ev(() => document.querySelectorAll('.toast').forEach(t => t.click())); await sleep(300); };
const cmd = async (id, wait = 1500) => { await ev(id => window.__bs.run(id), id); await sleep(wait); };
const gone = s => s.toasts.some(t => /was deleted or moved on disk/.test(t));
const build = () => ev(() => { const { C, S } = window.__bsState; S.pause(); C.newDoc(); C.applyOps([{ op: 'add', part: { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } } }, { op: 'add', part: { id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1000 } } }, { op: 'add', part: { id: 'R2', type: 'res', pins: [[4, 0], [4, 4]], p: { r: 1000 } } }, { op: 'add', part: { id: 'G', type: 'gnd', pins: [[0, 4]] } }, { op: 'wire', a: [0, 4], b: [4, 4] }], 'user'); });

// 1. saved and clean, then deleted
await build();
const P1 = D + '/divider.bsc';
writeFileSync(Q, P1 + '\n'); await cmd('file.saveAs');
let s = await st();
check(existsSync(P1) && !s.dirty && s.path?.replace(/\\/g, '/').endsWith('divider.bsc'), 'Save As wrote the file and the tab is clean');
await clearToasts();
rmSync(P1); await sleep(2500);
s = await st();
console.log('after delete', JSON.stringify(s));
check(gone(s), 'deleting the open file shows a warning that names it');
check(s.toasts.some(t => t.includes('divider.bsc')), 'the warning names the file');
check(s.dirty, 'the tab is now unsaved');
check(s.parts === 4, 'the circuit is still open (4 parts)');
writeFileSync(Q, ''); await cmd('file.save', 2000);
s = await st();
check(existsSync(P1) && JSON.parse(readFileSync(P1, 'utf8')).parts.length === 4, 'Save writes it back to the same path');
check(!s.dirty, 'and the tab is clean again');

// 2. unsaved edits, then the file moved away
await clearToasts();
await ev(() => window.__bsState.C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 4700 }], 'user')); await sleep(300);
renameSync(P1, D + '/moved.bsc'); await sleep(2500);
s = await st();
check(gone(s) && s.dirty, 'moving the open file away (unsaved edits) shows the warning, the edits stay');
writeFileSync(Q, ''); await cmd('file.save', 2000);
check(existsSync(P1) && JSON.parse(readFileSync(P1, 'utf8')).parts.find(p => p.id === 'R1').p.r === 4700, 'Save writes the edited circuit back');

// 3. replaced at once (delete + new file of the same name, as editors save): no "deleted" warning
await clearToasts(); await sleep(1500); await clearToasts();
const txt = readFileSync(P1, 'utf8');
rmSync(P1); writeFileSync(P1, txt); await sleep(2500);
s = await st();
check(!gone(s), 'a file replaced at once is not reported as deleted');

check(log.errors.length === 0, `no page errors (${log.errors.join(' | ').slice(0, 300)})`);
await browser.disconnect?.();
process.exit(bad ? 1 : 0);
