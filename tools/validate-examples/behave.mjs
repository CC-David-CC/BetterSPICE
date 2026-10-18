#!/usr/bin/env node
// Runs `bspice validate` and a short `bspice tran` (the file's sim.simulate stop / maxStep) on examples and prints a
// one-line summary per probe: min / max / final value and the number of mid-level crossings (edges).
// Usage: node tools/validate-examples/behave.mjs <slug|category/slug>... | --cat "Combinational logic" | --all | --checked (every example that has a behaviour check) | --from list.txt
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = join(root, 'target/release/bspice.exe');
// Expected behaviour: generators in examples/_src may export `checks = { slug: R => [failure messages] }`.
const checks = {};
for (const f of readdirSync(join(root, 'examples/_src')).filter(n => n.endsWith('.mjs') && !n.startsWith('_'))) {
  const mod = await import(pathToFileURL(join(root, 'examples/_src', f)).href);
  Object.assign(checks, mod.checks || {});
}
class Run {
  constructor(r, nm = {}) { this.series = new Map(); for (const s of r.series || []) this.series.set(s.name, s.values); this.time = r.t || []; this.nm = nm; }
  get(net) {
    let v = this.series.get(net.startsWith('V(') || net.startsWith('I(') ? net : `V(${net})`);
    if (!v) for (const q of this.nm[net] || []) { v = this.series.get(`V(N@${q[0]},${q[1]})`); if (v) break; } // unlabelled net of a generated layout
    if (!v) throw new Error('no trace ' + net); return v;
  }
  v(net, t) {
    const x = this.get(net), T = this.time; let lo = 0, hi = T.length - 1;
    if (t <= T[0]) return x[0]; if (t >= T[hi]) return x[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    const f = (t - T[lo]) / (T[hi] - T[lo] || 1); return x[lo] + f * (x[hi] - x[lo]);
  }
  b(net, t, thr = 2.5) { return this.v(net, t) > thr ? 1 : 0; }
  /** value of a group of nets as an integer, first net = LSB */
  word(nets, t, thr = 2.5) { return nets.reduce((a, n, k) => a | (this.b(n, t, thr) << k), 0); }
  win(net, t0, t1) { const x = this.get(net), T = this.time; let lo = Infinity, hi = -Infinity, sum = 0, n = 0; for (let i = 0; i < T.length; i++) if (T[i] >= t0 && T[i] <= t1) { const y = x[i]; if (y < lo) lo = y; if (y > hi) hi = y; sum += y; n++; } return { min: lo, max: hi, mean: n ? sum / n : NaN, n }; }
  /** rising crossings of the mid level between t0 and t1 -> frequency estimate (Hz) */
  freq(net, t0 = 0, t1 = Infinity, thr = 2.5) { const x = this.get(net), T = this.time; const c = []; for (let i = 1; i < T.length; i++) if (T[i] >= t0 && T[i] <= t1 && x[i - 1] <= thr && x[i] > thr) c.push(T[i]); return c.length < 2 ? 0 : (c.length - 1) / (c[c.length - 1] - c[0]); }
  /** n consecutive states of length `period`; fn(k) -> {net: expectedBit | [expected word nets...]}; sampled at phase*period */
  states(period, n, fn, { phase = 0.9, t0 = 0, thr = 2.5 } = {}) {
    const bad = [];
    for (let k = 0; k < n; k++) {
      const t = t0 + (k + phase) * period, e = fn(k);
      for (const [net, want] of Object.entries(e)) { if (want === undefined || want === null) continue; const got = this.b(net, t, thr); if (got !== want) bad.push(`state ${k} (t=${(t * 1e3).toFixed(3)} ms): ${net} = ${got}, expected ${want}`); }
    }
    return bad.slice(0, 6);
  }
  /** fn(t, k) -> failure text or undefined, for k = 0..n-1 at (k + phase) * period */
  each(period, n, fn, { phase = 0.9, t0 = 0 } = {}) {
    const bad = [];
    for (let k = 0; k < n; k++) { const t = t0 + (k + phase) * period, m = fn(t, k); if (m) bad.push(`k=${k} t=${(t * 1e3).toFixed(3)} ms: ${m}`); }
    return bad.slice(0, 6);
  }
  /** Truth table check on free-running inputs: reads the input bits at each sample, fn(bits) -> {net: bit}; all input combinations must occur. */
  truth(period, n, ins, fn, { phase = 0.9, t0 = 0, thr = 2.5 } = {}) {
    const bad = [], seen = new Set();
    for (let k = 0; k < n; k++) {
      const t = t0 + (k + phase) * period, bits = ins.map(i => this.b(i, t, thr));
      seen.add(bits.join(''));
      for (const [net, want] of Object.entries(fn(bits, k))) { if (want === undefined || want === null) continue; const got = this.b(net, t, thr); if (got !== want) bad.push(`inputs ${bits.join('')} (t=${(t * 1e3).toFixed(3)} ms): ${net} = ${got}, expected ${want}`); }
    }
    if (n >= 2 ** ins.length && seen.size < 2 ** ins.length) bad.push(`only ${seen.size} of ${2 ** ins.length} input combinations occurred`);
    return bad.slice(0, 6);
  }
  /** time-weighted fraction of [t0, t1] in which `net` is above thr (PWM duty) */
  duty(net, t0, t1, thr = 2.5) {
    const x = this.get(net), T = this.time; let hi = 0, tot = 0;
    for (let i = 1; i < T.length; i++) { const a = Math.max(T[i - 1], t0), b = Math.min(T[i], t1); if (b <= a) continue; const d = b - a; tot += d; if (x[i - 1] > thr && x[i] > thr) hi += d; else if ((x[i - 1] > thr) !== (x[i] > thr)) hi += d / 2; }
    return tot ? hi / tot : 0;
  }
  /** crossing times of `net` through thr (dir 'rise' | 'fall' | 'both') */
  edges(net, dir = 'rise', thr = 2.5) {
    const x = this.get(net), T = this.time, out = [];
    for (let i = 1; i < T.length; i++) {
      const up = x[i - 1] <= thr && x[i] > thr, dn = x[i - 1] > thr && x[i] <= thr;
      if ((up && dir !== 'fall') || (dn && dir !== 'rise')) out.push(T[i - 1] + (thr - x[i - 1]) / (x[i] - x[i - 1] || 1) * (T[i] - T[i - 1]));
    }
    return out;
  }
  /** Synchronous behaviour: at every `dir` edge of clk the nets in `pre` are read just before (as bits, by name), fn(bits, k) returns
   *  the expected bits of other nets `settle` seconds after the edge. fn may return undefined to skip an edge. */
  clocked(clk, pre, fn, { settle = 1e-6, setup = 2e-7, skip = 0, dir = 'rise', thr = 2.5, until = Infinity } = {}) {
    const bad = [], ed = this.edges(clk, dir, thr);
    let n = 0;
    for (let k = skip; k < ed.length; k++) {
      const t = ed[k]; if (t > until) break;
      if (k + 1 < ed.length && ed[k + 1] - t < settle * 1.5) continue;
      if (t + settle > this.time[this.time.length - 1]) break;
      const before = {}; for (const p of pre) before[p] = this.b(p, t - setup, thr);
      const want = fn(before, k); if (!want) continue;
      n++;
      for (const [net, w] of Object.entries(want)) { if (w === undefined || w === null) continue; const g = this.b(net, t + settle, thr); if (g !== w) bad.push(`edge ${k} (t=${(t * 1e3).toFixed(4)} ms) before ${JSON.stringify(before)}: ${net} = ${g}, expected ${w}`); }
    }
    if (!n) bad.push('no clock edges were checked');
    return bad.slice(0, 6);
  }
  /** Level-sensitive latch: while `en` is active q follows d (sampled at 80 % of each active interval); while inactive q must stay constant. */
  latch(en, d, q, { active = 1, thr = 2.5, settle = 5e-7 } = {}) {
    const bad = [], up = this.edges(en, 'rise', thr), dn = this.edges(en, 'fall', thr), T = this.time, tend = T[T.length - 1];
    const ev = [...up.map(t => [t, 1]), ...dn.map(t => [t, 0])].sort((a, b) => a[0] - b[0]);
    for (let i = 0; i + 1 < ev.length; i++) {
      const [t0, lvl] = ev[i], t1 = ev[i + 1][0];
      if (t1 - t0 < 4 * settle) continue;
      if (lvl === active) { const ts = t0 + 0.8 * (t1 - t0); const dd = this.b(d, ts, thr); if (this.b(q, ts, thr) !== dd) bad.push(`transparent at t=${(ts * 1e3).toFixed(4)} ms: q=${this.b(q, ts, thr)} d=${dd}`); }
      else { const w = this.win(q, t0 + settle, t1 - 1e-9); if (w.max - w.min > 1.0) bad.push(`q changed while latched, ${(t0 * 1e3).toFixed(4)}..${(t1 * 1e3).toFixed(4)} ms`); }
    }
    return bad.slice(0, 6);
  }
  near(net, t, want, tol, what = net) { const g = this.v(net, t); return Math.abs(g - want) <= tol ? [] : [`${what} at t=${t.toExponential(2)}: ${g.toFixed(3)}, expected ${want} +- ${tol}`]; }
}

let netmap = {};
try { netmap = JSON.parse(readFileSync(join(root, 'target/netmap.json'), 'utf8')); } catch { /* run build-examples.mjs first */ }
const index = JSON.parse(readFileSync(join(root, 'examples/index.json'), 'utf8'));
const args = process.argv.slice(2);
const list = [];
const quiet = args.includes('--quiet');
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--quiet') continue;
  if (a === '--all') list.push(...index);
  else if (a === '--checked') list.push(...index.filter(e => checks[e.slug]));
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
  if (checks[e.slug]) {
    let bad2 = [];
    try { bad2 = checks[e.slug](new Run(r, netmap[e.slug] || {}), doc) || []; } catch (err) { bad2 = ['check threw: ' + err.message]; }
    if (bad2.length) { fails++; console.log('   CHECK FAILED:'); for (const m of bad2.slice(0, 8)) console.log('     ' + m); } else console.log('   check passed');
  }
  for (const s of (quiet && checks[e.slug] ? [] : (r.series || []))) {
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
