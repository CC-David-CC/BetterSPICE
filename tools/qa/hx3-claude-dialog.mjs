// Help > Connect Claude in the web app, against a stand-in for the pairing server (the page's WebSocket to /api/claude/ws
// is replaced): bug hunt HX3-4 and HX3-5.
//  - HX3-4: while the dialog asks "Claude wants to control this circuit" (no Close button, a click beside it does nothing)
//    Esc closed it without an answer. Esc now leaves it open; Deny and Allow still answer.
//  - HX3-5: a new 10-minute code read "expires in 10:01" until the next tick.
// Also: Allow sends the answer, a tool call runs as Claude, a tool the server does not offer is refused.
//   cd ui && npx vite build --mode web --outDir <dir> && npx vite preview --outDir <dir> --port 4413
//   node tools/qa/hx3-claude-dialog.mjs --url http://localhost:4413/
import { launch, sleep, URL0 } from './lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1280, height: 800 });
await page.evaluateOnNewDocument(() => {
  const Real = window.WebSocket;
  window.__mock = { sent: [], sock: null };
  window.WebSocket = function (url, p) {
    if (!/api\/claude\/ws/.test(url)) return new Real(url, p);
    const s = { readyState: 1, send: m => window.__mock.sent.push(JSON.parse(m)), close: () => { s.readyState = 3; setTimeout(() => s.onclose && s.onclose({}), 0); } };
    window.__mock.sock = s;
    setTimeout(() => s.onmessage && s.onmessage({ data: JSON.stringify({ t: 'code', code: 'ABCD-1234', ttl: 600 }) }), 100);
    return s;
  };
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.WebSocket.prototype = Real.prototype;
  window.__push = m => window.__mock.sock.onmessage({ data: JSON.stringify(m) });
});
await boot('', URL0);
const dlg = () => ev(() => document.querySelector('.claude-dlg')?.innerText.replace(/\s+/g, ' ') ?? null);
await ev(() => window.__bs.run('help.claude')); await sleep(800);
check(!!(await dlg()), 'Help > Connect Claude opens the dialog (web app build)');
await ev(() => [...document.querySelectorAll('.claude-dlg button')].find(b => /pairing code/.test(b.textContent)).click());
await page.waitForSelector('[data-claude-code]', { timeout: 5000 });
const exp = /expires in (\d+):(\d\d)/.exec(await dlg());
check(!!exp && +exp[1] * 60 + +exp[2] <= 600, 'a 10-minute code reads 10:00 or less', exp?.[0]);
await ev(() => window.__push({ t: 'claim', id: 'c1', from: 'Claude (test)', mismatch: false })); await sleep(400);
check(/wants to control this circuit/.test((await dlg()) ?? ''), 'a claim asks Allow or Deny');
await page.keyboard.press('Escape'); await sleep(400);
check(/wants to control this circuit/.test((await dlg()) ?? ''), 'Esc leaves the question open (it waits for Allow or Deny)', (await dlg())?.slice(0, 60) ?? 'closed');
await ev(() => document.querySelector('[data-claude-deny]')?.click()); await sleep(300);
check(JSON.stringify(await ev(() => window.__mock.sent)).includes('"allow":false'), 'Deny answers no');
await page.keyboard.press('Escape'); await sleep(300);
check((await dlg()) === null, 'after the answer, Esc closes the dialog again');
await ev(() => window.__bs.run('help.claude')); await sleep(300);
await ev(() => window.__push({ t: 'claim', id: 'c2', from: 'Claude (test)', mismatch: false })); await sleep(300);
await ev(() => document.querySelector('[data-claude-allow]')?.click()); await sleep(300);
await ev(() => window.__push({ t: 'paired' })); await sleep(300);
const n0 = await ev(() => window.__bsState.C.doc.peek().parts.length);
await ev(() => window.__push({ t: 'call', id: 'k1', tool: 'add_part', args: { id: 'R55', type: 'res', at: [30, 30], p: { r: 1000 } } }));
await ev(() => window.__push({ t: 'call', id: 'k2', tool: 'rm_rf', args: {} })); await sleep(900);
const res = await ev(() => window.__mock.sent.filter(m => m.t === 'result'));
check((await ev(() => window.__bsState.C.doc.peek().parts.length)) === n0 + 1 && res.some(r => r.id === 'k1' && !r.error), 'after Allow a tool call runs in the tab');
check(res.some(r => r.id === 'k2' && /not one of the BetterSPICE web tools/.test(r.error ?? '')), 'a tool the server does not offer is refused');
check((await ev(() => window.__bsState.C.activity.peek().at(-1)?.author)) === 'ai:Claude', 'the edit is in the activity as Claude');
// Take over (round 2): an edit after it is refused with -32001 and data.reason took_over (docs/AGENT_API.md, Errors)
await ev(() => [...document.querySelectorAll('.claude-dlg button')].find(b => b.textContent.trim() === 'Close')?.click()); await sleep(200);
await ev(() => window.__push({ t: 'call', id: 'k3', tool: 'set_param', args: { id: 'R55', key: 'r', value: 2200 } })); await sleep(500);
const bar = await ev(() => document.querySelector('.presence')?.innerText ?? '');
await page.keyboard.press('Escape'); await sleep(300);
await ev(() => window.__push({ t: 'call', id: 'k4', tool: 'set_param', args: { id: 'R55', key: 'r', value: 3300 } })); await sleep(600);
const k4 = await ev(() => window.__mock.sent.find(m => m.t === 'result' && m.id === 'k4'));
const k4t = JSON.stringify(k4?.result ?? k4);
check(/AI editing|Following AI/.test(bar), 'a Claude edit shows the presence bar', bar.replace(/\s+/g, ' ').slice(0, 60));
check(/user took over/.test(k4t) && /took_over/.test(k4t) && /retry_s/.test(k4t), 'after Take over an edit is refused with the took_over reason', k4t.slice(0, 200));
const errs = takeErrors();
check(errs.length === 0, 'no console errors', errs.join(' | ').slice(0, 300));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'All PASS');
process.exit(fails ? 1 : 0);
