// Canvas note tags clear of probe tags (F1, 1.0.0). In the live view of the motor examples the note "Solver ringing
// damped" (W_TRAP_GEAR on M1) was drawn over the quantity probe's tag "rpm M1", so only the probe's value showed. Every
// note and warning tag of drawDiags must now stay clear of the probe tags (name and value), the operating point values,
// the part bodies, the live duty readouts over IC leads and the other tags; the probe tags keep off the duty readouts.
// Case 1: each of the three motor examples with its "rpm M1" probe, run live until the engine's note shows (or 0.15 s).
// Case 2 (does not depend on the engine ringing): the same probe with a note tag on M1 drawn by drawDiags directly.
// Usage: cd ui && npx vite build --outDir <dist>, then node tools/qa/f1-tag-overlap.mjs --dist <dist> [--shots <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { launch, serveDir, sleep, root, opt } from './lib.mjs';

const DIST = opt('--dist', path.join(root, 'ui', 'dist'));
const SHOTS = opt('--shots', path.join(root, 'target', 'qa', 'f1-tag-overlap'));
fs.mkdirSync(SHOTS, { recursive: true });
const EXAMPLES = ['motors/motor-soft-start-rc-gate.bsc', 'motors/vibration-motor-pulse-driver.bsc', 'motors/h-bridge-speed-direction-ramp.bsc'];

const dist = await serveDir(DIST);
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
// files the static server has not got (the dev-only catalog parts): listed, not counted as page errors
const missing = new Set();
page.on('response', r => { if (r.status() === 404) missing.add(r.url().replace(/^https?:\/\/[^/]+/, '')); });
let pass = 0, fail = 0;
const check = (ok, what, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${extra ? '  | ' + extra : ''}`); };

/** What the last frame drew: note / warning tags, probe tags, op values and part boxes, in world px. */
const layout = () => ev(() => {
  const e = window.__bsEditor, geo = e.ensureGeo();
  return {
    diags: e.diagHits.filter(h => h.r[2] - h.r[0] > 20).map(h => ({ code: h.d.code, parts: h.d.parts, r: h.r })),
    tags: e.probeHits.filter(h => h.tag).map(h => ({ label: h.label, r: h.r })),
    op: (e.opDrawn || []).map(o => ({ text: o.text, r: o.r })),
    parts: geo.parts.map(g => ({ id: g.part.id, r: g.box })),
    duty: e.dutyRects ? e.dutyRects(geo) : [],
  };
});
const ov = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
function clashes(L) {
  const out = [];
  for (const d of L.diags) {
    for (const t of L.tags) if (ov(d.r, t.r) > 0) out.push(`${d.code} over probe tag "${t.label}" (${ov(d.r, t.r).toFixed(0)} px²)`);
    for (const o of L.op) if (ov(d.r, o.r) > 0) out.push(`${d.code} over op value ${o.text}`);
    for (const p of L.parts) if (ov(d.r, p.r) > 0) out.push(`${d.code} over part ${p.id}`);
    for (const q of L.diags) if (q !== d && ov(d.r, q.r) > 0) out.push(`${d.code} over ${q.code}`);
    for (const u of L.duty || []) if (ov(d.r, u) > 0) out.push(`${d.code} over a duty readout`);
  }
  // the probe tags keep off the duty readouts over IC leads too (U2's OUT1 / OUT2 in the H-bridge example)
  for (const t of L.tags) for (const u of L.duty || []) if (ov(t.r, u) > 0) out.push(`probe tag "${t.label}" over a duty readout`);
  return out;
}
const clipAround = (L, id) => ev(id => {
  const e = window.__bsEditor, g = e.ensureGeo().byId.get(id), r = e.canvas.getBoundingClientRect();
  const x = r.left + e.ox + g.box[0] * e.scale, y = r.top + e.oy + g.box[1] * e.scale;
  return { x: Math.max(0, x - 260), y: Math.max(0, y - 160), width: 520, height: 340 };
}, id);

try {
  for (const ex of EXAMPLES) {
    await boot('', dist.url);
    const name = path.basename(ex, '.bsc');
    await ev(async ex => { await window.__bs.openExamplePath(ex); }, ex);
    await sleep(800);
    await ev(() => window.__bsState.C.applyOps({ op: 'probe', probe: { kind: 'q', part: 'M1', q: 'rpm' } }));
    // run live to the note (the engine's W_TRAP_GEAR on M1), at most 0.15 s of circuit time
    const run = await ev(async () => {
      const S = window.__bsState.S;
      S.pause();
      const t0 = performance.now();
      const note = () => S.diags.peek().find(d => d.code === 'W_TRAP_GEAR');
      while (S.time.peek() < 0.15 && !note() && performance.now() - t0 < 25000) await S.step(200);
      // a little further, so the frame and the readouts settle
      for (let k = 0; k < 3; k++) await S.step(50);
      window.__bs.select([]);
      return { t: S.time.peek(), note: note() ? { parts: note().parts, message: note().message.slice(0, 160) } : null };
    });
    await sleep(600);
    const L = await layout();
    const c = clashes(L);
    console.log(`  ${name}: t = ${run.t.toFixed(4)} s, note ${run.note ? JSON.stringify(run.note) : 'none'}; tags ${L.tags.map(t => t.label).join(', ')}; diag tags ${L.diags.map(d => d.code).join(', ') || 'none'}`);
    check(L.tags.some(t => t.label === 'rpm M1'), `${name}: the "rpm M1" tag is drawn`);
    if (name.startsWith('h-bridge')) check(L.duty.length === 2, `${name}: U2 shows its two duty readouts (OUT1, OUT2)`, String(L.duty.length));
    check(c.length === 0, `${name}: live tags clear of probe tags, op values, parts and each other`, c.join('; '));
    const clip = await clipAround(L, 'M1');
    await page.screenshot({ path: path.join(SHOTS, `${name}-live.png`), clip });

    // case 2: a note on M1 drawn by drawDiags itself (whatever the engine said), beside the same probe tag
    const L2 = await ev(() => {
      const e = window.__bsEditor, geo = e.ensureGeo(), S = window.__bsState.S;
      const note = { severity: 'warning', code: 'W_TRAP_GEAR', message: 'Trapezoidal ringing detected (F1 test)', fix: '', parts: ['M1'], at: [], time: null, source: 'engine' };
      const others = S.diags.peek().filter(d => !(d.code === 'W_TRAP_GEAR' && d.parts.includes('M1')));
      const ctx = e.ctx; ctx.save(); e.drawDiags([...others, note], geo, performance.now()); ctx.restore();
      return {
        diags: e.diagHits.filter(h => h.r[2] - h.r[0] > 20).map(h => ({ code: h.d.code, parts: h.d.parts, r: h.r })),
        tags: e.probeHits.filter(h => h.tag).map(h => ({ label: h.label, r: h.r })),
        op: (e.opDrawn || []).map(o => ({ text: o.text, r: o.r })),
        parts: geo.parts.map(g => ({ id: g.part.id, r: g.box })),
        duty: e.dutyRects ? e.dutyRects(geo) : [],
      };
    });
    const c2 = clashes(L2);
    check(L2.diags.some(d => d.code === 'W_TRAP_GEAR'), `${name}: forced note on M1 drawn`);
    check(c2.length === 0, `${name}: forced note on M1 clear of the "rpm M1" tag and the rest`, c2.join('; '));
    const errs = takeErrors().filter(x => !/ERR_CONNECTION_REFUSED|47800|WebSocket|Failed to load resource: the server responded with a status of 404/.test(x));
    check(errs.length === 0, `${name}: no page errors`, errs.join(' | '));
  }
} finally {
  await browser.close();
  dist.close();
}
if (missing.size) console.log(`  404 from the static server: ${[...missing].join(', ')}`);
console.log(`\n${pass} pass, ${fail} fail (screenshots in ${SHOTS})`);
process.exit(fail ? 1 : 0);
