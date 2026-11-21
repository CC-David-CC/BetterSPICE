// HX2-5 (1.0.0 hunt), real exe: python tools/qa/real-exe.py --exe <exe> --identifier <id> --port <port> --scratch <dir> -- node tools/qa/hx2-two-runs-exe.mjs
// HX2-5 after the fix: the window's Simulate run (A, its own runId) and a second run B started with another runId (what a
// second browser-mode tab sends) at the same time. Each one's progress is its own; Cancel stops only its own run.
// Scenario 1: B starts when A is at 40 %; A's bar must never go back; B's progress (simulate_progress {id: B}) starts near 0.
// Scenario 2: the window's Cancel while B runs: A cancelled, B finishes. Scenario 3: B cancelled by id while A runs: A finishes.
import fs from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
const OUT = (process.env.BS_SCRATCH || '.') + '/';
const { page, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
await sleep(2000);
await page.evaluate(async f => { await window.__bs.openExamplePath(f); window.__bs.run('view.split'); window.__bsState.S.pause(); }, process.env.HX_FILE || 'audio/class-d-amplifier-half-bridge.bsc');
await sleep(1500);
const fails = [];
async function scenario(name, mode) {
  const pr = page.evaluate(async (mode, STOP, MS) => {
    const A = window.__bs.A, inv = window.__TAURI_INTERNALS__.invoke, B = 777000 + Math.floor(Math.random() * 1000);
    A.setParam('tran', 'stop', STOP); A.setParam('tran', 'maxStep', MS); A.analysisKind.value = 'tran';
    const t0 = performance.now(), rows = []; let other = null, bRes = null, bDone = null, acted = false, started = 0;
    const run = A.runCurrentAnalysis();
    for (let i = 0; i < 1500; i++) {
      await new Promise(r => setTimeout(r, 100));
      const pre = document.querySelector('[data-testid="pre-run"] button.pri'); if (pre) pre.click();
      const t = performance.now() - t0;
      const line = (document.querySelector('[data-testid="run-status"] .an-run-txt')?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const pa = +((/Simulating · (\d+) %/.exec(line) || [])[1] ?? NaN);
      if (!other && pa >= 40) {
        const json = JSON.stringify(window.__bsState.C.root.peek());
        other = inv('simulate_packed', { json, analysis: 'tran', params: { stop: STOP, maxStep: MS, runId: B } }).then(() => 'ok', e => 'error: ' + JSON.stringify(e).slice(0, 100));
        other.then(v => { bRes = v; bDone = Math.round(performance.now() - t0); });
        started = t; rows.push([Math.round(t), 'B STARTED']);
      }
      let pb = null; if (other && bRes === null) { const p = await inv('simulate_progress', { id: B }); pb = p.busy ? (p.percent == null ? (p.wrap ? 'wrap' : null) : +p.percent.toFixed(1)) : 'idle'; }
      if (other && !acted && t > started + 1200) {
        acted = true;
        if (mode === 'cancelA') { [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel')?.click(); rows.push([Math.round(t), 'WINDOW CANCEL CLICKED']); }
        if (mode === 'cancelB') { const ok = await inv('simulate_cancel', { id: B }); rows.push([Math.round(t), 'CANCEL B BY ID ' + ok]); }
      }
      const bar = document.querySelector('[data-testid="run-status"] .an-run-bar');
      const live = [...document.querySelectorAll('span, div, button')].find(e => e.children.length === 0 && /^In progress/.test(e.textContent.trim()))?.textContent.trim() ?? '';
      rows.push([Math.round(t), bar ? (bar.classList.contains('indet') ? 'indet' : bar.querySelector('i')?.style.width) : null, line.slice(0, 90), pb, live]);
      if (mode === 'progress' && !window.__hxShot && other && t > started + 800) { window.__hxShot = 1; rows.push([Math.round(t), 'SHOT']); }
      if (!A.analysisBusy.value && i > 5 && !pre && (bRes !== null || !other)) break;
    }
    await run; if (other) await other;
    return { rows, bRes, bDone, aErr: A.analysisError.value, aKind: A.analysisResult.value?.kind, aMs: A.analysisResult.value?.elapsedMs };
  }, mode, process.env.HX_STOP || '10m', process.env.HX_MS || '10n');
  // screenshots while both run (the window's own bar)
  for (const at of [2500, 4500]) { await sleep(at === 2500 ? 2500 : 2000); await page.screenshot({ path: OUT + `${name}-${at}.png` }).catch(() => {}); }
  const res = await pr;
  fs.writeFileSync(OUT + name + '.json', JSON.stringify(res));
  console.log('==', name, '| B:', res.bRes, 'at', res.bDone, 'ms | A error:', res.aErr, '| A result:', res.aKind);
  let prevA = -1, back = 0;
  for (const r of res.rows) { const w = typeof r[1] === 'string' && r[1].endsWith('%') ? parseFloat(r[1]) : null; const step = /Step (\d)/.exec(r[2] ?? '')?.[1]; if (w != null && step === '3') { if (w < prevA - 0.5) back++; prevA = w; } console.log(r.join(' | ')); }
  return { res, back };
}
const s1 = await scenario('hx25-progress', 'progress');
if (s1.back) fails.push(`window bar went back ${s1.back} times while B ran`);
// the window's plot of its run so far keeps up while B runs: its "In progress · X ms of Y" moves on after B started
{
  const ms = r => { const m = /In progress · ([0-9.]+)[\s  ⁠]*(µs|ms|s) of/.exec(r[4] ?? ''); return m ? +m[1] * { 'µs': 1e-3, ms: 1, s: 1e3 }[m[2]] : null; };
  const k = s1.res.rows.findIndex(r => r[1] === 'B STARTED'), bEnd = s1.res.bDone ?? Infinity;
  const during = s1.res.rows.slice(k + 1).filter(r => typeof r[0] === 'number' && r[0] < bEnd && ms(r) != null).map(ms);
  console.log('run-so-far plot while B ran (ms):', during.join(', '));
  if (during.length < 2 || !(during.at(-1) > during[0])) fails.push(`the window's run-so-far plot did not move while B ran (${during.join(', ')})`);
}
if (s1.res.bRes !== 'ok' || s1.res.aKind !== 'tran') fails.push('scenario 1: both runs should finish');
const s2 = await scenario('hx25-cancelA', 'cancelA');
if (s2.res.bRes !== 'ok') fails.push(`window Cancel stopped B too: ${s2.res.bRes}`);
const s3 = await scenario('hx25-cancelB', 'cancelB');
if (!/cancelled/.test(s3.res.bRes ?? '')) fails.push(`B was not cancelled by its id: ${s3.res.bRes}`);
if (s3.res.aErr) fails.push(`cancelling B by id hurt A: ${s3.res.aErr}`);
console.log('errors', JSON.stringify(log.errors).slice(0, 300));
console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'PASS');
process.exit(fails.length ? 1 : 0);
