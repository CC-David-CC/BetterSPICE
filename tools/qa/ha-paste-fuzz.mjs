// Hunt HA: copy / paste / duplicate of random parts-and-wires selections in real examples never joins a net that was
// separate (the original pins keep their grouping), puts the right number of parts in, and undo restores the document.
//   node tools/qa/ha-paste-fuzz.mjs --url http://localhost:5391/ [--n 40]
import fs from 'node:fs'; import path from 'node:path';
import { start } from './bi-lib.mjs';
import { root as R } from './lib.mjs';
const B = await start({ query: '' });
const { ev } = B;
const ex = path.join(R, 'examples');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (e.name.startsWith('_') ? [] : walk(path.join(d, e.name))) : e.name.endsWith('.bsc') ? [path.join(d, e.name)] : []);
const files = walk(ex).filter((_, i) => i % 11 === 3);
const nArg = process.argv.indexOf('--n'); const N = nArg >= 0 ? +process.argv[nArg + 1] : 40;
let bad = 0, runs = 0, skipped = 0;
for (const f of files.slice(0, N)) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (d.sheets?.length || !d.parts?.length || d.parts.length > 80) { skipped++; continue; }
  const res = await ev((doc, seed) => {
    const { C } = window.__bsState;
    let s = seed; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    C.openDoc(doc);
    const out = [];
    const sig = () => { const t = C.topology.peek(), d = C.doc.peek(); const g = new Map(); d.parts.forEach((p, i) => p.pins.forEach((_, j) => { const n = t.pinNets[i][j]; (g.get(n) ?? g.set(n, []).get(n)).push(p.id + ':' + j); })); return g; };
    const part = (g, ids) => { const keep = new Set(ids); return [...g.values()].map(l => l.filter(x => keep.has(x.split(':')[0])).sort().join('|')).filter(Boolean).sort().join(';'); };
    for (let k = 0; k < 5; k++) {
      const d0 = C.doc.peek(); const orig = d0.parts.map(p => p.id);
      const sig0 = part(sig(), orig); const json0 = JSON.stringify(C.root.peek());
      const nP = 1 + Math.floor(rnd() * Math.min(4, d0.parts.length));
      const ids = []; for (let i = 0; i < nP; i++) ids.push(d0.parts[Math.floor(rnd() * d0.parts.length)].id);
      const sel = new Set(ids);
      const wires = d0.wires.filter(w => { const pts = new Set(d0.parts.filter(p => sel.has(p.id)).flatMap(p => p.pins.map(q => q.join()))); return pts.has(w[0] + ',' + w[1]) && pts.has(w[2] + ',' + w[3]); }).map(C.wireId);
      C.select([...sel, ...wires]);
      const at = [Math.floor(rnd() * 60), Math.floor(rnd() * 40)];
      const mode = k % 2;
      let n;
      if (mode) { C.copySelection(); n = C.paste(at).length; } else n = C.duplicateSelection('user', at).length;
      const d1 = C.doc.peek();
      const added = d1.parts.length - d0.parts.length;
      const sig1 = part(sig(), orig);
      out.push({ k, mode, added, expect: sel.size, joined: sig0 !== sig1 });
      C.undo();
      if (JSON.stringify(C.root.peek()) !== json0) out.push({ k, undoDiffers: true });
    }
    return out;
  }, d, 12345 + files.indexOf(f));
  for (const r of res) { runs++; if (r.joined || r.undoDiffers || (r.added !== undefined && r.added !== r.expect)) { bad++; console.log('FAIL', path.relative(ex, f), JSON.stringify(r)); } }
}
console.log(`runs ${runs}, skipped ${skipped}, bad ${bad}`);
await B.browser?.close?.();
process.exit(bad ? 1 : 0);
