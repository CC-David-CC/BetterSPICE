// QA: the desktop-shell glue (ui/src/agent/desktop-shell.ts, bridge.ts) against a mocked Tauri IPC in headless Chrome,
// without the desktop window: files handed over by Explorer open as tabs, the unsaved-changes guard follows edits,
// a control API that could not start and an unreadable external change are shown to the user, agent replies arrive.
//   node tools/qa/desktop-shell.mjs [--url http://localhost:4390/]
import { launch, sleep } from './lib.mjs';

const RC = JSON.stringify({ bsc: 1, name: 'mocked rc', parts: [
  { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1000 } },
  { id: 'R2', type: 'res', pins: [[4, 0], [0, 4]], p: { r: 1000 } }, { id: 'G', type: 'gnd', pins: [[0, 4]] }], wires: [], labels: [] });

const { browser, page, ev, takeErrors } = await launch();
await page.evaluateOnNewDocument(rc => {
  const cbs = new Map(); const listeners = new Map(); let next = 1;
  const calls = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(event, id) { listeners.set(event, (listeners.get(event) || []).filter(x => x !== id)); } };
  window.__mock = { calls, emit(event, payload) { for (const id of listeners.get(event) || []) cbs.get(id)?.({ event, id: 0, payload }); } };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback(cb) { const id = next++; cbs.set(id, cb); return id; },
    unregisterCallback(id) { cbs.delete(id); },
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      if (window.__mock.fail?.[cmd]) throw window.__mock.fail[cmd];
      if (cmd === 'save_file' && window.__mock.cancelSave) return null;
      switch (cmd) {
        case 'plugin:event|listen': { const l = listeners.get(args.event) || []; l.push(args.handler); listeners.set(args.event, l); return args.handler; }
        case 'plugin:event|unlisten': return null;
        case 'app_info': return { app: 'BetterSPICE', version: '0.1.0', engine: 'bs-engine', ngspice: 'mock', configDir: 'C:/mock', logFile: 'C:/mock/betterspice.log', controlApi: { listening: false, error: 'Cannot listen on 127.0.0.1:47800: address in use' } };
        case 'recent_files': return [];
        case 'take_open_requests': return ['C:/mock/explorer.bsc'];
        case 'read_text': if (String(args.path).endsWith('explorer.bsc') || String(args.path).endsWith('second.bsc')) return rc; throw `Cannot read ${args.path}: the file does not exist.`;
        case 'list_examples': return [];
        case 'user_parts_dir': return 'C:/mock/parts';
        case 'list_dir': return [];
        case 'watch_file': return null;
        case 'save_file': return args.path ?? 'C:/mock/saved.bsc';
        case 'write_text': return null;
        default: return null;
      }
    },
  };
}, RC);
await page.goto(new URL('?e2e=1', process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : 'http://localhost:4390/').href, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bsState, { timeout: 30000 });
await sleep(1500);
const res = {};
const S = () => ev(() => ({ tabs: window.__bsState.C.docs.peek().map(t => t.title + (t.path ? ' @' + t.path : '')), toast: document.body.innerText.match(/AI agents cannot connect[^\n]*|could not be reloaded[^\n]*/g) || [], calls: window.__mock.calls.map(c => c[0]) }));
let s = await S();
res.startupOpened = s.tabs.some(t => t.includes('explorer.bsc'));
res.controlApiToast = s.toast.some(t => t.includes('control API is off'));
res.tookRequests = s.calls.includes('take_open_requests');
// a second launch while running
await ev(() => window.__mock.emit('app://open-files', { paths: ['C:/mock/second.bsc'] }));
await sleep(500);
s = await S();
res.secondLaunchOpened = s.tabs.some(t => t.includes('second.bsc'));
// edit -> set_dirty(true)
await ev(() => { window.__mock.calls.length = 0; const C = window.__bsState.C; window.__mock.applyErr = C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 2200 }], 'user'); });
await sleep(300);
const dirtyCalls = await ev(() => window.__mock.calls.filter(c => c[0] === 'set_dirty').map(c => c[1]));
res.dirtyGuardFollowsEdits = dirtyCalls.some(a => a.dirty === true) || (await ev(() => String(window.__mock.applyErr)));
// unreadable external change
await ev(() => window.__mock.emit('file://error', { path: 'C:/mock/second.bsc', message: 'it is not UTF-8 text' }));
await sleep(300);
s = await S();
res.fileErrorToast = s.toast.some(t => t.includes('could not be reloaded'));
// an agent request answered through agent_reply
await ev(() => { window.__mock.calls.length = 0; window.__mock.emit('agent://request', { rid: 7, method: 'get_diags', params: {}, author: 'ai:qa' }); });
await sleep(800);
const reply = await ev(() => window.__mock.calls.find(c => c[0] === 'agent_reply')?.[1]);
res.agentReply = !!reply && reply.rid === 7 && !reply.error;
// a file that cannot be read: a diagnostic, not a silent no-op
await ev(() => window.__mock.emit('app://open-files', { paths: ['C:/mock/gone.bsc'] }));
await sleep(400);
res.missingFileDiag = await ev(() => window.__bsState.C.docDiags.peek().some(d => d.code === 'E_FILE' && d.message.includes('gone.bsc')));
// Save on the close prompt: the dirty tab is saved, then close_now
await ev(() => { window.__mock.calls.length = 0; window.__mock.emit('app://save-and-close', null); });
await sleep(1500);
const closeCalls = await ev(() => window.__mock.calls.map(c => c[0]).filter(c => c === 'save_file' || c === 'close_now'));
res.saveThenClose = closeCalls.includes('save_file') && closeCalls[closeCalls.length - 1] === 'close_now';
// Save cancelled in the Save As dialog: the window stays open and says so
await ev(() => {
  const C = window.__bsState.C;
  C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 3300 }], 'user');
  window.__mock.calls.length = 0; window.__mock.cancelSave = true;
  window.__mock.emit('app://save-and-close', null);
});
await sleep(1200);
const c2 = await ev(() => window.__mock.calls.map(c => c[0]));
res.cancelledSaveKeepsWindow = c2.includes('save_file') && !c2.includes('close_now') && await ev(() => document.body.innerText.includes('Close cancelled'));
// the guard cannot be armed: say so once
await ev(() => { window.__mock.cancelSave = false; window.__mock.fail = { set_dirty: 'mock IPC failure' };
  const C = window.__bsState.C; const clean = C.docs.peek().find(t => !t.dirty); if (clean) C.switchTab(clean.id);
  C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 4700 }], 'user'); });
await sleep(600);
res.guardFailureToast = await ev(() => document.body.innerText.includes('Unsaved-changes protection is off'));
await ev(() => { window.__mock.fail = {}; });
const errors = takeErrors();
console.log(JSON.stringify({ res, dirtyCalls: dirtyCalls.slice(0, 3), tabs: s.tabs, errors }, null, 1));
await browser.close();
process.exit(Object.values(res).every(v => v === true) && !errors.length ? 0 : 1);
