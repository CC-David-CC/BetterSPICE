// QA (dk): memory over repeated document loads. Opens examples one after another in the same tab (as File > Open
// does) and the 5,000-part stress document, forcing GC between rounds; prints the JS heap per round. A steady climb
// across rounds that open the same documents is a leak.
//   node tools/qa/dk-leak.mjs [--url http://localhost:4390/] [--rounds 6]
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, opt, root } from './lib.mjs';

const ROUNDS = +opt('--rounds', '6');
const files = ['basics/rc-charge.bsc', 'switching-converters/buck-12v-to-5v.bsc', 'audio/active-buzzer-driver.bsc'].map(f => fs.readFileSync(path.join(root, 'examples', f), 'utf8'));
const { browser, page, boot, ev, takeErrors } = await launch();
const cdp = await page.createCDPSession();
await boot();
await sleep(3000);
const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await sleep(200); return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576; };
const rows = [];
rows.push(['start', await heap()]);
for (let r = 0; r < ROUNDS; r++) {
  for (const [i, j] of files.entries()) { await ev((j, i) => window.__bsState.C.openDoc(j, `x${i}.bsc`), j, i); await sleep(400); }
  await ev(() => { const { C, stressDoc } = window.__bsState; C.openDoc(stressDoc(5000), 'stress.bsc'); });
  await sleep(1500);
  await ev(j => window.__bsState.C.openDoc(j, 'x0.bsc'), files[0]);
  await sleep(800);
  rows.push([`round ${r + 1}`, await heap()]);
}
for (const [k, v] of rows) console.log(`${k.padEnd(10)} ${v.toFixed(1)} MB`);
const growth = rows[rows.length - 1][1] - rows[2][1];
console.log(`growth from round 2 to ${ROUNDS}: ${growth.toFixed(1)} MB; page errors: ${JSON.stringify(takeErrors())}`);
await browser.close();
process.exit(growth > 20 ? 1 : 0);
