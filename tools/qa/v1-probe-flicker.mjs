// V1 (owner, 28 Nov): the suggested probes in the empty scope never flicker. For each case the suggestion (which chips,
// their order, every chip's box and the row's box) is sampled on every animation frame for a few seconds while the live
// view runs and nothing relevant changes; any change of the set or of a position is a FAIL. A circuit that settles at DC
// must also keep its values; a circuit that switches may change only the value text, inside a fixed box.
//   web build:  node tools/qa/v1-probe-flicker.mjs --dir <built ui dir> [--secs 3]
//   real exe:   python tools/qa/real-exe.py --exe <exe> --identifier <id> --port <port> --scratch <dir> -- node tools/qa/v1-probe-flicker.mjs
// Exit 1 on any FAIL.
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const SECS = Number(opt('--secs', '3'));
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

let page, ev, close, shotDir;
if (process.env.BS_CDP) {
  const X = await import('./real-exe-lib.mjs');
  const c = await X.connect();
  page = c.page; ev = c.ev; close = async () => c.browser.disconnect(); shotDir = X.SCRATCH;
  await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
  await sleep(1500);
} else {
  const L = await import('./lib.mjs');
  const srv = await L.serveDir(opt('--dir', path.join(L.root, 'ui', 'dist')));
  const b = await L.launch();
  page = b.page; ev = b.ev; close = async () => { await b.browser.close(); srv.close(); }; shotDir = L.OUT;
  await b.boot('', srv.url);
}
shotDir = opt('--shots', shotDir);
const shot = async n => { const p = path.join(shotDir, n + '.png'); await page.screenshot({ path: p }); console.log('shot ' + p); };

/** Every animation frame for `ms`: the chips' names in order with their boxes (set + layout), and their values. */
const sample = ms => ev(ms => new Promise(res => {
  const lay = [], val = []; const t0 = performance.now();
  const r4 = r => [r.x, r.y, r.width, r.height].map(v => Math.round(v * 4) / 4).join(',');
  const tick = () => {
    const el = document.querySelector('.psg');
    if (!el) { lay.push('none'); val.push(''); }
    else {
      const chips = [...el.querySelectorAll('.psg-chip')];
      lay.push(r4(el.getBoundingClientRect()) + ' :: ' + chips.map(b => (b.querySelector('.psg-name')?.textContent ?? '?') + '@' + r4(b.getBoundingClientRect())).join(' | ')
        + ' :: ' + [...el.querySelectorAll('.psg-acts button, .psg-h')].map(b => r4(b.getBoundingClientRect())).join(' | '));
      val.push(chips.map(b => b.querySelector('b')?.textContent ?? '').join(' | '));
    }
    if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res({ lay, val });
  };
  requestAnimationFrame(tick);
}), ms);
const changes = a => { let n = 0; for (let i = 1; i < a.length; i++) if (a[i] !== a[i - 1]) n++; return n; };
const describe = a => [...new Set(a)].slice(0, 4).map(x => x.slice(0, 220)).join('\n      ');

async function setCircuit(name, ops) {
  await ev(() => window.__bs.run('file.new'));
  await sleep(600);
  if (ops.length) await ev(ops => window.__bsState.C.applyOps(ops), ops);
  await ev(() => { window.__bs.run('view.fit'); });
  await ev(() => window.__bsState.S.play());
  await sleep(1500);
}
async function caseRun(name, { values = true, expectChips = true } = {}) {
  const s = await sample(SECS * 1000);
  const n = s.lay.length, shown = s.lay.filter(x => x !== 'none').length;
  if (expectChips !== null) check(expectChips ? shown === n : shown === 0, `${name}: suggestion ${expectChips ? 'shown' : 'not shown'} on every frame`, `${shown}/${n}`);
  const c = changes(s.lay);
  check(c === 0, `${name}: the set and the layout of the suggestions stay put over ${n} frames`, c ? `${c} changes:\n      ${describe(s.lay)}` : '');
  if (values) { const v = changes(s.val); check(v === 0, `${name}: the values stay put (a settled circuit)`, v ? `${v} changes: ${[...new Set(s.val)].slice(0, 6).join(' / ')}` : ''); }
  return s;
}

const GND = (id, at) => ({ op: 'add', part: { id, type: 'gnd', pins: [at] } });
try {
  // 1. an empty circuit, running (Run is off there now, but the live view is still on): nothing to suggest
  await setCircuit('empty', []);
  await caseRun('empty circuit', { values: false, expectChips: false });
  // 2. a divider at DC, no probes: chips with values that do not change
  await setCircuit('divider', [
    { op: 'add', part: { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 12 } } },
    { op: 'add', part: { id: 'R1', type: 'res', pins: [[0, 0], [6, 0]], p: { r: 10000 } } },
    { op: 'add', part: { id: 'R2', type: 'res', pins: [[6, 0], [6, 4]], p: { r: 4700 } } },
    GND('G1', [0, 4]), { op: 'wire', a: [0, 4], b: [6, 4] }]);
  await caseRun('DC divider running');
  await shot('v1-psg-divider');
  // 3. one part with no ground (the engine cannot run it): nothing changes either
  await setCircuit('lone source', [{ op: 'add', part: { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } } }]);
  await caseRun('a lone source (no ground)', { values: true, expectChips: null });
  // 4. a pulse into an RC: values move with the waveform, the chips do not
  await setCircuit('pulse RC', [
    { op: 'add', part: { id: 'V1', type: 'vpulse', pins: [[0, 0], [0, 4]], p: { v1: 0, v2: 5, period: 2e-3, width: 1e-3, rise: 1e-6, fall: 1e-6 } } },
    { op: 'add', part: { id: 'R1', type: 'res', pins: [[0, 0], [6, 0]], p: { r: 1000 } } },
    { op: 'add', part: { id: 'C1', type: 'cap', pins: [[6, 0], [6, 4]], p: { c: 2.2e-7 } } },
    GND('G1', [0, 4]), { op: 'wire', a: [0, 4], b: [6, 4] }]);
  await ev(() => window.__bsState.S.setSpeed(0.01));
  await sleep(500);
  await caseRun('pulse into an RC running', { values: false });
  await shot('v1-psg-pulse');
  // 5. paused, then running again: no change while each lasts
  await ev(() => window.__bsState.S.pause()); await sleep(600);
  await caseRun('pulse into an RC paused', { values: true });
  await ev(() => window.__bsState.S.play()); await sleep(600);
  await caseRun('pulse into an RC running again', { values: false });
  // 6. an edit that does not touch the suggested nets (R1 value): the same chips in the same places after it
  const before = await sample(300);
  await ev(() => window.__bsState.C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 2200 }]));
  await sleep(800);
  const after = await sample(300);
  check(before.lay.at(-1) === after.lay.at(-1), 'a value edit keeps the suggestion as it was', before.lay.at(-1) === after.lay.at(-1) ? '' : `\n      ${before.lay.at(-1)}\n      ${after.lay.at(-1)}`);
} finally { await close(); }
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
process.exit(fails ? 1 : 0);
