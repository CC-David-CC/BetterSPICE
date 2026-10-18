#!/usr/bin/env node
// Runs `bspice validate` and a short `bspice tran` (the file's sim.simulate stop / maxStep) on examples and prints a
// one-line summary per probe: min / max / final value and the number of mid-level crossings (edges).
// Usage: node tools/validate-examples/behave.mjs <slug|category/slug>... | --cat "Combinational logic" | --all | --from list.txt
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = join(root, 'target/release/bspice.exe');
const index = JSON.parse(readFileSync(join(root, 'examples/index.json'), 'utf8'));
const args = process.argv.slice(2);
const list = [];
const quiet = args.includes('--quiet');
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--quiet') continue;
  if (a === '--all') list.push(...index);
  else if (a === '--cat') { const c = args[++i]; list.push(...index.filter(e => e.category === c)); }
  else if (a === '--from') { const f = readFileSync(args[++i], 'utf8').split(/\s+/).filter(Boolean); for (const s of f) list.push(...index.filter(e => e.slug === s)); }
  else { const e = index.find(e => e.slug === a || e.file === a); if (e) list.push(e); else console.log('unknown', a); }
}
const run = (cmd) => {
  try { return { out: execFileSync(bin, cmd, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }), code: 0 }; } catch (e) { return { out: (e.stdout || '') + (e.stderr || ''), code: e.status || 1 }; }
};
const eng = (v) => { const a = Math.abs(v); return a === 0 ? '0' : a >= 1e3 || a < 1e-2 ? v.toExponential(2) : v.toFixed(3); };
let fails = 0;
for (const e of list) {
  const file = join(root, 'examples', e.file);
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const v = run(['validate', file]);
  const diags = v.out.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return { raw: l }; } });
  const errs = diags.filter(d => d.severity === 'error' || d.raw);
  const warns = diags.filter(d => d.severity === 'warning');
  const sim = doc.sim?.simulate || {};
  const t = run(['tran', file, '--stop', String(sim.stop ?? 1e-3), '--max-step', String(sim.maxStep ?? 1e-6), '--out', 'json']);
  let r = null;
  try { r = JSON.parse(t.out); } catch { /* */ }
  const bad = errs.length || !r || (r.diags || []).some(d => d.severity === 'error');
  if (bad) fails++;
  console.log(`${bad ? 'FAIL' : 'ok  '} ${e.slug}${warns.length ? `  (${warns.length} warn)` : ''}`);
  for (const d of errs) console.log('   validate:', d.code || '', d.message || d.raw);
  if (!quiet) for (const d of warns.slice(0, 4)) console.log('   warn:', d.code || '', (d.message || '').slice(0, 160));
  if (!r) { console.log('   tran failed:', t.out.slice(0, 300)); continue; }
  for (const d of (r.diags || []).filter(d => d.severity === 'error')) console.log('   tran:', d.code, d.message);
  for (const s of (r.series || [])) {
    if (!s.values?.length || s.name === 'time' || /^V\(N@/.test(s.name) || /^I\(.*\./.test(s.name)) continue;
    if (/^I\(/.test(s.name) && !(doc.probes || []).some(p => p.kind === 'i' && s.name === `I(${p.part})`)) continue;
    const x = s.values; let lo = Infinity, hi = -Infinity;
    for (const y of x) { if (y < lo) lo = y; if (y > hi) hi = y; }
    let edges = 0;
    if (hi - lo > 0.3) { const mid = (lo + hi) / 2; let st = x[0] > mid; for (const y of x) { const n = y > mid; if (n !== st) { edges++; st = n; } } }
    console.log(`   ${s.name.padEnd(22)} min ${eng(lo).padStart(9)} max ${eng(hi).padStart(9)} end ${eng(x[x.length - 1]).padStart(9)} edges ${edges}`);
  }
}
console.log(fails ? `${fails} failing` : 'all ok');
process.exit(fails ? 1 : 0);
