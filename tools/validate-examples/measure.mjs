#!/usr/bin/env node
// Runs `bspice validate` and a transient (the file's sim.simulate stop / maxStep) on example files and prints
// per-probe statistics: min, max, mean and RMS over the last half, and an estimated frequency (zero crossings of the
// last-half mean). Usage: node tools/validate-examples/measure.mjs <file.bsc|dir|slug-substring>...  [--quiet]
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = join(root, 'target/release/bspice.exe');
const args = process.argv.slice(2).filter(a => !a.startsWith('--')); const flags = process.argv.slice(2).filter(a => a.startsWith('--'));
const files = [];
const walk = (p) => { if (statSync(p).isDirectory()) { for (const n of readdirSync(p)) if (n !== '_src') walk(join(p, n)); } else if (p.endsWith('.bsc')) files.push(p); };
for (const a of args) { try { walk(a); } catch { walk(join(root, 'examples')); } }
const sel = args.filter(a => { try { statSync(a); return false; } catch { return true; } });
const list = sel.length ? files.filter(f => sel.some(s => f.includes(s))) : files;
const g = (x) => (Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-2 && x !== 0) ? x.toExponential(2) : x.toFixed(3));
let bad = 0;
for (const f of list) {
  const doc = JSON.parse(readFileSync(f, 'utf8'));
  const v = spawnSync(exe, ['validate', f], { encoding: 'utf8' });
  const diags = v.stdout.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
  const sim = doc.sim?.simulate || {};
  const stop = sim.stop ?? doc.sim?.dt * 2000;
  const a = ['tran', f, '--stop', String(stop)];
  if (sim.maxStep) a.push('--max-step', String(sim.maxStep));
  const t0 = Date.now();
  const r = spawnSync(exe, a, { encoding: 'utf8', maxBuffer: 1 << 30 });
  const ms = Date.now() - t0;
  let out;
  try { out = JSON.parse(r.stdout); } catch { out = null; }
  const errs = [...diags, ...(out?.diags || [])].filter(d => d.severity === 'error');
  const warns = [...diags, ...(out?.diags || [])].filter(d => d.severity !== 'error');
  const flag = !out || errs.length;
  if (flag) bad++;
  console.log(`${flag ? 'BAD' : 'ok '} ${f.replace(root + '\\', '').replace(/\\/g, '/')}  stop=${stop} ${ms}ms${errs.length ? '  ERR: ' + errs.map(e => e.code + ' ' + e.message).slice(0, 3).join(' | ') : ''}${warns.length ? '  WARN: ' + warns.map(e => e.code + ' ' + e.message).slice(0, 2).join(' | ') : ''}`);
  if (!out || flags.includes('--quiet')) continue;
  const x = out.series.find(s => s.name === 'time') || null;
  const t = out.t;
  for (const s of out.series) {
    if (!flags.includes('--all') && (s.name.startsWith('I(') || s.name.includes('N@') || s.name === 'V(VCC)' || s.name === 'V(VEE)')) continue;
    const vals = s.values; const n = vals.length;
    if (!n) continue;
    const tail = vals.slice(Math.floor(n / 2));
    let mn = Infinity, mx = -Infinity, sum = 0, sq = 0;
    for (const y of tail) { mn = Math.min(mn, y); mx = Math.max(mx, y); sum += y; sq += y * y; }
    const mean = sum / tail.length;
    let cross = 0; for (let i = 1; i < tail.length; i++) if ((tail[i - 1] - mean) * (tail[i] - mean) < 0) cross++;
    const T = t ? (t[n - 1] - t[Math.floor(n / 2)]) : 0;
    const fr = T > 0 ? cross / 2 / T : 0;
    console.log(`     ${s.name.padEnd(12)} min ${g(mn).padStart(9)} max ${g(mx).padStart(9)} mean ${g(mean).padStart(9)} rms ${g(Math.sqrt(sq / tail.length)).padStart(9)}${fr ? ' f~' + g(fr) + 'Hz' : ''}`);
  }
}
console.log(`${list.length} files, ${bad} bad`);
process.exit(bad ? 1 : 0);
