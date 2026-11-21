// HX2-9 (1.0.0 hunt), real exe: python tools/qa/real-exe.py --exe <exe> --identifier <id> --port <port> --scratch <dir> -- node tools/qa/hx2-live-two-runs-exe.mjs
// Two runs that both plot their run so far (a second browser-mode tab does what B does here: arm simulate_live with its
// own signals and id, run simulate_packed with that runId, look every second). Each must see its own run's signals.
import fs from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
const OUT = (process.env.BS_SCRATCH || 'D:/BetterSPICE-temp/agents/hx2/scratch') + '/';
const { page, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
await sleep(2000);
await page.evaluate(async f => { await window.__bs.openExamplePath(f); window.__bs.run('view.split'); window.__bsState.S.pause(); }, 'audio/class-d-amplifier-half-bridge.bsc');
await sleep(1500);
const fails = [];
const RC = fs.readFileSync(new URL('../../examples/basics/rc-charge.bsc', import.meta.url), 'utf8');
const pr = page.evaluate(async (rc) => {
  const A = window.__bs.A, inv = window.__TAURI_INTERNALS__.invoke, B = 991000 + Math.floor(Math.random() * 1000);
  A.setParam('tran', 'stop', '10m'); A.setParam('tran', 'maxStep', '10n'); A.analysisKind.value = 'tran';
  const t0 = performance.now(), rows = []; let other = null, bDone = null;
  const run = A.runCurrentAnalysis();
  // B: the RC example of a second tab, a long run, plotting V(C1) only
  for (let i = 0; i < 300; i++) {
    await new Promise(r => setTimeout(r, 250));
    const pre = document.querySelector('[data-testid="pre-run"] button.pri'); if (pre) pre.click();
    const t = performance.now() - t0;
    const line = (document.querySelector('[data-testid="run-status"] .an-run-txt')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const pa = +((/Simulating · (\d+) %/.exec(line) || [])[1] ?? NaN);
    if (!other && pa >= 20 && rc) {
      await inv('simulate_live', { names: ['V(C1)'], width: 1e-6, id: B });
      other = inv('simulate_packed', { json: rc, analysis: 'tran', params: { stop: '2', maxStep: '1u', runId: B } }).then(() => 'ok', e => 'error ' + JSON.stringify(e).slice(0, 80));
      other.then(() => { bDone = Math.round(performance.now() - t0); });
      rows.push([Math.round(t), 'B STARTED']);
    }
    let bPic = null;
    if (other && bDone === null && i % 4 === 0) { const r = await inv('simulate_live', { id: B }); bPic = r instanceof ArrayBuffer ? r.byteLength : null; }
    const lr = A.liveResult?.value;
    rows.push([Math.round(t), pa, lr ? lr.waves.series.map(s => s.name).join('+') : '-', lr ? +(lr.live.upTo * 1e3).toFixed(3) : null, bPic]);
    if (!A.analysisBusy.value && i > 5 && !pre) break;
  }
  await run; if (other) await other;
  return { rows, bDone };
}, RC);
for (const at of [3000, 6000]) { await sleep(at === 3000 ? 3000 : 3000); await page.screenshot({ path: OUT + `live2-${at}.png` }).catch(() => {}); }
const res = await pr;
fs.writeFileSync(OUT + 'live2.json', JSON.stringify(res));
for (const r of res.rows) console.log(r.join(' | '));
// after B started and while A simulates: A's plot keeps its own signals and its "upTo" grows
const k = res.rows.findIndex(r => r[1] === 'B STARTED');
const during = res.rows.slice(k + 1).filter(r => typeof r[1] === 'number' && r[1] > 0 && r[3] != null);
const own = during.filter(r => r[2] === 'AUDIO+TRI+PWM+LC+OUT');
if (k < 0 || during.length < 3) fails.push(`too few samples while both ran (${during.length})`);
if (own.length !== during.length) fails.push(`the window's plot lost its signals while B ran: ${[...new Set(during.map(r => JSON.stringify(r[2])))].join(', ')}`);
if (!(during.at(-1)?.[3] > during[0]?.[3])) fails.push(`the window's plot did not move on while B ran (${during.map(r => r[3]).join(', ')})`);
if (!res.rows.some(r => typeof r[4] === 'number' && r[4] > 8)) fails.push('B never got a picture of its own run');
console.log(fails.length ? 'FAIL ' + fails.join(' / ') : 'PASS');
console.log('errors', JSON.stringify(log.errors).slice(0, 300));
process.exit(fails.length ? 1 : 0);
