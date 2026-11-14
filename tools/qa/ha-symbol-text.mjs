// Hunt HA: every catalog type and variant drawn at all four turns, mirrored and not (export SVG of the same renderer):
// no text is mirrored (matrix determinant < 0) or upside down (read 180 degrees turned), and no symbol throws.
//   node tools/qa/ha-symbol-text.mjs --url http://localhost:5391/
import { start } from './bi-lib.mjs';
const B = await start({ query: '' });
const { ev } = B;
const types = await ev(async () => { const C = await window.__bsState.SE(); return null; }).catch(() => null);
const all = await ev(() => window.__bsEditor && Object.keys(window.__bsState).length ? null : null);
const list = await ev(async () => {
  const m = await import('/src/editor/symbols/catalog.ts');
  return Object.entries(m.CATALOG).flatMap(([t, i]) => (i.variants?.length ? i.variants.map(v => v.id) : [undefined]).map(v => [t, v]));
});
console.log('symbol variants', list.length);
let bad = [], rendered = 0, texts = 0;
const per = 20;
for (let o = 0; o < 8; o++) {
  const r = o & 3, m = o >= 4;
  for (let b = 0; b < list.length; b += per) {
    const res = await ev(async (chunk, r, m) => {
      const { C, exportSvg } = window.__bsState;
      C.openDoc({ bsc: 1, name: 'g', sim: {}, parts: [], wires: [], labels: [], probes: [] });
      const ops = chunk.map(([t, v], i) => ({ op: 'add', part: { id: 'X' + i, type: t, variant: v, at: [(i % 5) * 40 + 20, Math.floor(i / 5) * 40 + 20], rot: r, mirror: m }, splice: false }));
      let err = null;
      try { for (const op of ops) C.applyOps([op]); } catch (e) { err = String(e); }
      const doc = C.doc.peek();
      const svg = exportSvg({ live: false });
      const out = [];
      const re = /<text transform="matrix\(([^)]*)\)" x="([-\d.]+)" y="([-\d.]+)"[^>]*>([^<]*)<\/text>/g;
      let q; let n = 0;
      while ((q = re.exec(svg))) { n++; const [a, bb, c, d] = q[1].split(' ').map(Number); const det = a * d - bb * c; const txt = q[4]; out.push({ det, a, b: bb, c, d, txt, x: +q[2], y: +q[3] }); }
      return { err, n: doc.parts.length, parts: ops.length, texts: out.filter(t => t.det < 0 || (t.a < -0.01 && Math.abs(t.b) < 0.01) || (t.d < -0.01 && Math.abs(t.c) < 0.01)).slice(0, 8), total: n, diags: 0 };
    }, list.slice(b, b + per), r, m);
    rendered += res.n; texts += res.total;
    if (res.err || res.n !== res.parts) bad.push(`o${o} batch ${b}: ${res.err ?? 'parts ' + res.n + '/' + res.parts}`);
    for (const t of res.texts) bad.push(`o${o} r${r}m${m} batch ${b}: text "${t.txt}" matrix ${t.a.toFixed(2)} ${t.b.toFixed(2)} ${t.c.toFixed(2)} ${t.d.toFixed(2)}`);
  }
}
console.log('rendered', rendered, 'texts', texts, 'problems', bad.length);
console.log(bad.slice(0, 60).join('\n'));
await B.browser?.close?.();
process.exit(bad.length ? 1 : 0);
