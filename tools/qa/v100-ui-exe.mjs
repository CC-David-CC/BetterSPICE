// 1.0.0 overnight UI check in the real exe: the first-run note with the update switch, Help > Report a problem, the
// library's "Datasheet checked" filter and mark, and the Simulate progress line sampled against the run (PB2: the bar only
// moves forward and shows 100 % only when the result is in).
//   python tools/qa/real-exe.py --exe <harness exe> --scratch <dir> --identifier I --port P -- node tools/qa/v100-ui-exe.mjs
// Screenshots go to $BS_SHOTS (default target/qa) as v100-*.png.
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './lib.mjs';
import { open } from './qa-target.mjs';

const SHOTS = process.env.BS_SHOTS || 'target/qa';
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { page, boot, close } = await open({ width: 1600, height: 1000 });
const ev = (fn, ...a) => page.evaluate(fn, ...a);
await boot();
const shot = name => page.screenshot({ path: path.join(SHOTS, `v100-${name}.png`) });
const text = () => ev(() => document.body.innerText);

// 1. start: the welcome note and its update switch (first run on a fresh profile)
await sleep(1500);
await shot('1-start');
const t1 = await text();
check(/update/i.test(t1), 'the start screen mentions the update check', (t1.match(/[^\n]*update[^\n]*/i) || [''])[0].slice(0, 120));

// 2. Help > Report a problem
await ev(() => window.__bs.run('help.report'));
await sleep(1500);
await shot('2-report');
const t2 = (await text()) + ' ' + await ev(() => [...document.querySelectorAll('textarea')].map(x => x.value).join(' '));
check(/Copy the report/i.test(t2) && /\bSend\b/.test(t2), 'Report a problem shows Copy the report and Send');
check(/BetterSPICE\s+\d+\.\d+\.\d+/.test(t2) || /version/i.test(t2), 'the diagnostics text holds the version');
await page.keyboard.press('Escape'); await sleep(500);

// 3. the library: "Datasheet checked" filter and a checked model
const chip = await page.$$('button, [role=button]');
let clicked = false;
for (const c of chip) {
  const s = await c.evaluate(e => e.textContent || '');
  if (/^\s*Datasheet checked\s*$/i.test(s)) { await c.click(); clicked = true; break; }
}
check(clicked, 'the library has a Datasheet checked filter');
await sleep(2500);
await shot('3-library-filter');
const t3 = await text();
check(/datasheet/i.test(t3), 'checked models carry a datasheet mark in the list');

// 4. Simulate progress on a long run: forward only, 100 % only with the result
const pick = 'transistor-amplifiers/class-d-half-bridge-amplifier.bsc';
await ev(async f => { await window.__bs.openExamplePath(f); }, pick);
await sleep(2000);
await ev(() => window.__bs.run('sim.simulate'));
const seen = [];
const t0 = Date.now();
let midShot = false;
for (let i = 0; i < 600; i++) {
  const s = await ev(() => { const b = window.__bs.A?.analysisBusy?.value; const el = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && /\d+\s?%/.test(e.textContent || '') && /simulat|step|wrapping|reading|running/i.test(e.parentElement?.textContent || '')); return { busy: !!b, text: el ? el.parentElement.textContent.trim().slice(0, 140) : '' }; });
  const m = s.text.match(/(\d+)\s?%/);
  if (m) seen.push({ t: Date.now() - t0, pct: +m[1], busy: s.busy, text: s.text });
  if (!midShot && m && +m[1] >= 40) { await shot('4-progress-mid'); midShot = true; }
  if (!s.busy && i > 5) break;
  await sleep(200);
}
await shot('5-after-run');
let back = 0, hundredWhileBusy = 0;
for (let i = 1; i < seen.length; i++) if (seen[i].pct < seen[i - 1].pct && /Step/.test(seen[i].text) === /Step/.test(seen[i - 1].text)) back++;
for (const s of seen) if (s.pct >= 100 && s.busy) hundredWhileBusy++;
check(seen.length > 0, `progress samples on ${pick}`, `${seen.length} samples, last: ${seen.length ? seen[seen.length - 1].text : ''}`);
check(back === 0, 'the percent never went back within one step line', `${back} drops`);
check(hundredWhileBusy === 0, 'no 100 % while the run was still busy', `${hundredWhileBusy} samples`);
fs.writeFileSync(path.join(SHOTS, 'v100-progress.json'), JSON.stringify(seen, null, 1));

await close();
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
process.exit(fails ? 1 : 0);
