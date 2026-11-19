// The short report of a plain browser lists a bypassed part as left out of the simulation and names the circuit
// temperature (0.9.0 hunt HU3). node tools/qa/report-bypass-temp.mjs --url http://localhost:4402/
import { launch, sleep, opt } from './lib.mjs';
const { browser, boot, ev, takeErrors } = await launch({ width: 1500, height: 950 });
let bad = 0;
const ok = (c, w, g = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${w} ${g}`); if (!c) bad++; };
await boot('', opt('--url', 'http://localhost:4402/'));
await ev(async () => { await window.__bs.openExamplePath('basics/voltage-divider.bsc'); }); await sleep(1500);
await ev(() => { window.__blobs = []; const o = URL.createObjectURL; URL.createObjectURL = b => { b.text().then(t => window.__blobs.push(t)); return o.call(URL, b); }; });
await ev(() => { window.__bs.select(['RL']); window.__bs.run('part.bypass'); window.__bsState.C.applyOps({ op: 'set', id: '$doc', key: 'sim.temp', value: 85 }, 'user', {}); });
await sleep(500);
await ev(() => window.__bs.run('file.reportAll')); await sleep(6000);
const t = await ev(() => window.__blobs.find(b => b.includes('BetterSPICE report')) ?? '');
ok(t.length > 1000, 'the report was written', t.length);
ok(/circuit temperature 85 °C/.test(t), 'the header names the circuit temperature');
ok(/<td>RL<\/td>[^]*?Bypassed \(open\): left out of the simulation/.test(t), 'RL is listed as bypassed');
ok(!/<td>R1<\/td>[^]*?<td>R1<\/td>/.test(t) && !/<td>R1<\/td>(?:(?!<\/tr>)[^])*Bypassed/.test(t), 'R1 is not marked');
ok(takeErrors().length === 0, 'no page errors');
await browser.close();
process.exit(bad ? 1 : 0);
