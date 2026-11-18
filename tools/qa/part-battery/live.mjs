// Runs every case of the part battery (cases/*.bsc written by run.py) through the live engine in the page and saves its
// recorded traces to live/<case>.json. Usage (from run.py): node live.mjs --url <ui url> --dir <work dir> [--only regex]
import fs from 'node:fs';
import { launch, opt } from '../lib.mjs';
const dir = opt('--dir', '.'); const only = opt('--only', '') ? new RegExp(opt('--only', '')) : null;
const man = JSON.parse(fs.readFileSync(`${dir}/manifest.json`, 'utf8'));
fs.mkdirSync(`${dir}/live`, { recursive: true });
const B = await launch(); await B.boot();
for (const m of man) {
  if (only && !only.test(m.name)) continue;
  const doc = JSON.parse(fs.readFileSync(`${dir}/cases/${m.name}.bsc`, 'utf8'));
  let r;
  try {
    r = await B.ev(async (d, T) => {
      const { C, S } = window.__bsState; S.pause();
      window.__bs.openDocJson(d, 'case.bsc');
      await new Promise(r => setTimeout(r, 400)); S.pause(); S.reset(); await new Promise(r => setTimeout(r, 500)); S.pause();
      S.setWindow(Math.max(T * 1.05, 1e-4)); const t0 = S.time.peek(); const w0 = performance.now();
      const dtn = Math.max(1, Math.floor(T / (d.sim.dt || 1e-5) / 1500));
      while (S.time.peek() - t0 < T && performance.now() - w0 < 40000 && !S.halted.peek()) await S.step(dtn);
      const sl = S.traceSlice(null, 400000);
      const out = { t: Array.from(sl.x, x => x + sl.tEnd - t0), simT: S.time.peek() - t0, halted: S.halted.peek(), wall: performance.now() - w0,
        diags: S.diags.peek().map(x => x.severity[0] + ':' + x.code + ':' + x.message.slice(0, 100)), engine: S.engineName.peek(), series: {} };
      C.doc.peek().probes.forEach((p, i) => { out.series[(p.label || '').toUpperCase()] = Array.from(sl.v[i]); });
      return out;
    }, doc, m.T);
  } catch (e) { r = { fail: String(e.message || e).slice(0, 300) }; }
  fs.writeFileSync(`${dir}/live/${m.name}.json`, JSON.stringify(r));
  console.log(m.name, r.fail ?? `simT=${r.simT?.toExponential(2)} halted=${r.halted} pts=${r.t?.length} wall=${Math.round(r.wall)}ms`);
}
await B.browser.close();
